import {
  CliExitCode,
  CliUsageError,
  type CliCommand,
  type CliIo,
} from './cli-command';
import { commandList, failureMessage, runCli } from './cli-dispatcher';

function io(): CliIo & { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    cwd: '/work',
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  };
}

function command(
  run: CliCommand['run'] = jest.fn(async () => CliExitCode.SUCCESS),
): CliCommand & { runMock: jest.Mock } {
  const runMock = jest.fn(run);
  return {
    describe: () => 'Does the thing.',
    usage: () => '<input>',
    run: runMock,
    runMock,
  };
}

describe('runCli', () => {
  it('passes the remaining arguments and io to the command', async () => {
    const thing = command();
    const output = io();

    await expect(
      runCli(['do:thing', 'a', '--b'], { 'do:thing': thing }, output),
    ).resolves.toBe(0);
    expect(thing.runMock).toHaveBeenCalledWith(['a', '--b'], output);
  });

  it('returns the exit code chosen by the command', async () => {
    const thing = command(async () => CliExitCode.FAILURE);
    await expect(
      runCli(['do:thing'], { 'do:thing': thing }, io()),
    ).resolves.toBe(1);
  });

  it('prints the command list and exits 2 without a command', async () => {
    const output = io();
    await expect(runCli([], { 'do:thing': command() }, output)).resolves.toBe(
      2,
    );
    expect(output.err.join('\n')).toContain('do:thing');
  });

  it('prints the command list and exits 2 for an unknown command', async () => {
    const output = io();
    await expect(
      runCli(['nope'], { 'do:thing': command() }, output),
    ).resolves.toBe(2);
    expect(output.err[0]).toBe('Unknown command: nope');
    expect(output.err[1]).toContain('do:thing  Does the thing.');
  });

  it('does not treat inherited object keys as commands', async () => {
    await expect(runCli(['toString'], {}, io())).resolves.toBe(2);
  });

  it('lists every command with its description on help', async () => {
    const output = io();
    const commands = { 'b:cmd': command(), 'a:cmd': command() };

    await expect(runCli(['help'], commands, output)).resolves.toBe(0);

    expect(output.out).toEqual([commandList(commands)]);
    const text = output.out[0];
    expect(text).toMatch(/^Usage: npm run cli -- <command> \[args\]/);
    expect(text.indexOf('a:cmd')).toBeLessThan(text.indexOf('b:cmd'));
    expect(text).toContain('help ');
  });

  it.each([
    [['help', 'do:thing']],
    [['do:thing', '--help']],
    [['do:thing', 'x', '-h']],
  ])('prints one command usage for %j without running it', async (argv) => {
    const thing = command();
    const output = io();

    await expect(runCli(argv, { 'do:thing': thing }, output)).resolves.toBe(0);
    expect(output.out[0]).toBe(
      'Does the thing.\n\nUsage: npm run cli -- do:thing <input>',
    );
    expect(thing.runMock).not.toHaveBeenCalled();
  });

  it.each([[['help', 'nope']], [['help', 'do:thing', 'extra']]])(
    'exits 2 for %j',
    async (argv) => {
      await expect(runCli(argv, { 'do:thing': command() }, io())).resolves.toBe(
        2,
      );
    },
  );

  it('maps a usage error to its message, the usage line and exit 2', async () => {
    const thing = command(async () => {
      throw new CliUsageError('--limit must be an integer.');
    });
    const output = io();

    await expect(
      runCli(['do:thing'], { 'do:thing': thing }, output),
    ).resolves.toBe(2);
    expect(output.err).toEqual([
      '--limit must be an integer.',
      'Usage: npm run cli -- do:thing <input>',
    ]);
  });

  it('maps any other error to "<command> failed" and exit 1', async () => {
    const thing = command(async () => {
      throw new Error('connection refused');
    });
    const output = io();

    await expect(
      runCli(['do:thing'], { 'do:thing': thing }, output),
    ).resolves.toBe(1);
    expect(output.err).toEqual(['do:thing failed: connection refused']);
  });

  it('omits an empty usage synopsis', async () => {
    const bare: CliCommand = { ...command(), usage: () => '' };
    const output = io();

    await runCli(['bare', '--help'], { bare }, output);
    expect(output.out[0]).toMatch(/Usage: npm run cli -- bare$/);
  });
});

describe('failureMessage', () => {
  it('uses the message, inner messages of an empty AggregateError, or the code', () => {
    expect(failureMessage(new Error('boom'))).toBe('boom');
    expect(failureMessage('plain')).toBe('plain');
    expect(
      failureMessage(
        new AggregateError([
          new Error('connect ECONNREFUSED ::1:5433'),
          new Error('connect ECONNREFUSED 127.0.0.1:5433'),
        ]),
      ),
    ).toBe(
      'connect ECONNREFUSED ::1:5433; connect ECONNREFUSED 127.0.0.1:5433',
    );
    expect(
      failureMessage(Object.assign(new Error(''), { code: 'ECONNREFUSED' })),
    ).toBe('ECONNREFUSED');
    expect(failureMessage(new TypeError(''))).toBe('TypeError');
  });
});
