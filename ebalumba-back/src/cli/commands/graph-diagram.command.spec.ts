import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import type { CliIo } from '../cli-command';
import {
  DEFAULT_GRAPH_DIAGRAM_PATH,
  GraphDiagramCommand,
  understandingGraphMarkdown,
} from './graph-diagram.command';

describe('GraphDiagramCommand', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'graph-diagram-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes the Mermaid diagram with the routing edges, without a database', async () => {
    const stdout = jest.fn();
    const io: CliIo = { cwd: dir, stdout, stderr: jest.fn() };

    const code = await new GraphDiagramCommand().run(['--out', 'graph.md'], io);

    expect(code).toBe(0);
    const markdown = await readFile(join(dir, 'graph.md'), 'utf8');
    expect(markdown).toContain('```mermaid');
    for (const edge of [
      'semantics --> loadReplyContext',
      'auditContract -. &nbsp;contractFinalized&nbsp; .-> classify',
      'auditContract -. &nbsp;deterministicFinalized&nbsp; .-> classify',
      'localRag -. &nbsp;localRagAccepted&nbsp; .-> classify',
      'localRag -. &nbsp;needsLlm&nbsp; .-> llmClaimLinking',
      'classify -. &nbsp;ambiguous&nbsp; .-> ambiguityAgent',
    ]) {
      expect(markdown).toContain(edge);
    }
    expect(stdout).toHaveBeenCalledWith(expect.stringContaining('graph.md'));
  });

  it('keeps the committed docs/understanding-graph.md in sync with the graph', async () => {
    const committed = await readFile(DEFAULT_GRAPH_DIAGRAM_PATH, 'utf8');

    expect(committed).toBe(await understandingGraphMarkdown());
  });

  it('keeps the copy of the diagram in the root README identical to docs/understanding-graph.md', async () => {
    const committed = await readFile(DEFAULT_GRAPH_DIAGRAM_PATH, 'utf8');
    const readme = await readFile(
      join(dirname(DEFAULT_GRAPH_DIAGRAM_PATH), '..', 'README.md'),
      'utf8',
    );

    const [graphBlock] = mermaidBlocks(committed);
    expect(graphBlock).toBeDefined();
    expect(mermaidBlocks(readme)).toContain(graphBlock);
  });
});

/** The bodies of the ```mermaid fenced blocks of a Markdown page, LF-normalized. */
function mermaidBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  const pattern = /^```mermaid\n([\s\S]*?)^```$/gm;
  for (const match of markdown.replace(/\r\n/g, '\n').matchAll(pattern)) {
    blocks.push(match[1]);
  }
  return blocks;
}
