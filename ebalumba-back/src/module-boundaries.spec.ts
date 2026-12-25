import 'reflect-metadata';
import type { DynamicModule, Provider, Type } from '@nestjs/common';
import { AppModule } from './app.module';
import { RagShadowReplayCliModule } from './cli/commands/rag-shadow-replay-cli.module';
import { RagCorpusCliModule } from './cli/commands/rag-corpus-cli.module';
import { RagModule } from './rag/rag.module';

type ModuleEntry = Type<unknown> | DynamicModule;

interface ModuleNode {
  type: Type<unknown>;
  global: boolean;
  imports: ModuleEntry[];
  providers: Provider[];
  forwardRef: boolean;
}

/** Infrastructure that every module needs and no feature module owns. */
const ALLOWED_GLOBAL_MODULES = new Set(['CommonModule', 'CacheModule']);
/**
 * Library modules (configuration, TypeORM) manage their own scope; their
 * `forFeature` repositories are checked by `repositoryRegistrations`.
 */
const LIBRARY_MODULE = /^(Config|TypeOrm)/;

/**
 * Repositories registered by more than one module, each with the modules
 * that register it. Every other entity has exactly one registering module.
 * These are the reference data and message records that several modules
 * read in their own queries (regions, aliases, sources, raw messages, run
 * records), the catalogues `SeedModule` writes for their owners, and the
 * read-only projections of `InsightsModule` and the RAG corpus. A new
 * sharing must be added here deliberately; otherwise the owner exports a
 * service instead.
 */
const SHARED_REPOSITORIES: Record<string, string[]> = {
  LocationAliasRepository: [
    'AiModule',
    'GeoModule',
    'ProcessingModule',
    'SeedModule',
  ],
  MessageStructureContractRepository: ['ProcessingModule', 'SeedModule'],
  MessageUnderstandingRunRepository: [
    'InsightsModule',
    'ProcessingModule',
    'RagCorpusModule',
    'RagModule',
  ],
  RagExperienceRepository: ['RagCorpusModule', 'RagModule'],
  RawMessageRepository: [
    'AiModule',
    'IngestionModule',
    'InsightsModule',
    'ProcessingModule',
    'RagCorpusModule',
    'RagModule',
  ],
  RegionRepository: [
    'AiModule',
    'GeoModule',
    'InsightsModule',
    'InstallationModule',
    'OfficialAlertModule',
    'ProcessingModule',
    'SeedModule',
    'ThreatModule',
  ],
  SignalRepository: ['InsightsModule', 'ThreatModule'],
  SourceMessageStructureContractRepository: ['ProcessingModule', 'SeedModule'],
  SourceRepository: [
    'InsightsModule',
    'RagCorpusModule',
    'SeedModule',
    'SourceModule',
  ],
  ThreatDetectionRuleRepository: ['SeedModule', 'ThreatModule'],
  ThreatEventEvidenceRepository: ['InsightsModule', 'ThreatModule'],
  ThreatEventRepository: ['InsightsModule', 'ThreatModule'],
  ThreatTypeConfigRepository: ['SeedModule', 'ThreatModule'],
};

function nodeOf(entry: ModuleEntry): ModuleNode {
  const type = 'module' in entry ? entry.module : entry;
  const meta = (key: string): unknown[] =>
    (Reflect.getMetadata(key, type) as unknown[] | undefined) ?? [];
  const dynamic = 'module' in entry ? entry : undefined;
  const imports = [...meta('imports'), ...(dynamic?.imports ?? [])];
  return {
    type,
    global: Reflect.getMetadata('__module:global__', type) === true,
    imports: imports.filter(
      (item): item is ModuleEntry =>
        typeof item === 'function' ||
        (typeof item === 'object' && item !== null && 'module' in item),
    ),
    providers: [
      ...(meta('providers') as Provider[]),
      ...(dynamic?.providers ?? []),
    ],
    forwardRef: imports.some(
      (item) =>
        typeof item === 'object' && item !== null && 'forwardRef' in item,
    ),
  };
}

/** Every module class reachable from `root` through imports. */
function moduleTree(root: ModuleEntry): ModuleNode[] {
  const seen = new Map<Type<unknown>, ModuleNode>();
  const visit = (entry: ModuleEntry): void => {
    const node = nodeOf(entry);
    if (seen.has(node.type)) {
      return;
    }
    seen.set(node.type, node);
    node.imports.forEach(visit);
  };
  visit(root);
  return [...seen.values()];
}

function ownModules(root: ModuleEntry): ModuleNode[] {
  return moduleTree(root).filter(
    (node) => !LIBRARY_MODULE.test(node.type.name),
  );
}

/**
 * Repository tokens each own module registers through
 * `TypeOrmModule.forFeature`. The forFeature modules all share the
 * `TypeOrmModule` class, so they are read from the importing module's own
 * imports rather than from the deduplicated module tree.
 */
function repositoryRegistrations(root: ModuleEntry): Map<string, string[]> {
  const owners = new Map<string, string[]>();
  for (const node of ownModules(root)) {
    for (const entry of node.imports) {
      if (!('module' in entry) || !LIBRARY_MODULE.test(entry.module.name)) {
        continue;
      }
      for (const provider of entry.providers ?? []) {
        const token = String(providerKey(provider));
        if (!token.endsWith('Repository')) {
          continue;
        }
        owners.set(token, [...(owners.get(token) ?? []), node.type.name]);
      }
    }
  }
  return owners;
}

function providerKey(provider: Provider): unknown {
  return typeof provider === 'function' ? provider : provider.provide;
}

describe('module boundaries', () => {
  it.each([
    ['AppModule', AppModule],
    ['RagShadowReplayCliModule', RagShadowReplayCliModule],
    ['RagCorpusCliModule', RagCorpusCliModule],
  ])('%s: only infrastructure modules are global', (_name, root) => {
    const globals = ownModules(root)
      .filter((node) => node.global)
      .map((node) => node.type.name);
    expect(globals).toContain('CommonModule');
    expect(globals.filter((name) => !ALLOWED_GLOBAL_MODULES.has(name))).toEqual(
      [],
    );
  });

  it.each([
    ['AppModule', AppModule],
    ['RagShadowReplayCliModule', RagShadowReplayCliModule],
    ['RagCorpusCliModule', RagCorpusCliModule],
  ])('%s: every provider is declared by exactly one module', (_name, root) => {
    const owners = new Map<unknown, string[]>();
    for (const node of ownModules(root)) {
      for (const provider of node.providers) {
        const key = providerKey(provider);
        owners.set(key, [...(owners.get(key) ?? []), node.type.name]);
      }
    }
    const duplicates = [...owners.entries()]
      .filter(([, modules]) => modules.length > 1)
      .map(
        ([key, modules]) =>
          `${String((key as Type).name ?? key)}: ${modules.join(', ')}`,
      );
    expect(duplicates).toEqual([]);
  });

  it('AppModule: every repository is registered by exactly one module, shared ones as listed', () => {
    const registrations = [...repositoryRegistrations(AppModule).entries()];
    expect(registrations.length).toBeGreaterThan(0);
    const shared = Object.fromEntries(
      registrations
        .filter(([, modules]) => modules.length > 1)
        .map(([token, modules]) => [token, [...modules].sort()]),
    );
    expect(shared).toEqual(SHARED_REPOSITORIES);
  });

  it('module imports need no forwardRef (there are no import cycles)', () => {
    expect(
      ownModules(AppModule)
        .filter((node) => node.forwardRef)
        .map((node) => node.type.name),
    ).toEqual([]);
  });

  it('RagModule does not depend on the processing module', () => {
    const reachable = ownModules(RagModule).map((node) => node.type.name);
    expect(reachable).toContain('RagModule');
    expect(reachable).not.toContain('ProcessingModule');
  });

  it('the labeled corpus never reaches the processing or AI modules (no LLM)', () => {
    const reachable = ownModules(RagCorpusCliModule).map(
      (node) => node.type.name,
    );
    expect(reachable).toContain('RagCorpusModule');
    expect(reachable).not.toContain('ProcessingModule');
    expect(reachable).not.toContain('AiModule');
  });
});
