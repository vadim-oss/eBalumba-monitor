import type {
  DynamicModule,
  ForwardReference,
  INestApplicationContext,
  LogLevel,
  Type,
} from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { NestFactory } from '@nestjs/core';

/**
 * Modules a CLI context must never contain: `AppModule` and `BootstrapModule`
 * run the startup phases (seeding, official alert provider, ingestion
 * adapters, background workers) when the context initialises.
 */
const FORBIDDEN_CLI_MODULES = new Set(['AppModule', 'BootstrapModule']);

type ModuleImport =
  Type<unknown> | DynamicModule | ForwardReference | Promise<DynamicModule>;

export interface CliAppContextOptions {
  /** Nest logger levels; defaults to errors and warnings only. */
  readonly logger?: LogLevel[] | false;
}

/**
 * Creates a Nest application context for one CLI command from a CLI-specific
 * module, runs `work` with it and always closes it. The module tree is
 * checked first so a command cannot boot the full application by accident.
 */
export async function withCliAppContext<T>(
  module: Type<unknown>,
  work: (app: INestApplicationContext) => Promise<T>,
  options: CliAppContextOptions = {},
): Promise<T> {
  assertCliModuleTree(module);
  const app = await NestFactory.createApplicationContext(module, {
    logger: options.logger ?? ['error', 'warn'],
    // Initialisation errors are thrown to the dispatcher (exit 1) instead of
    // aborting the process.
    abortOnError: false,
  });
  try {
    return await work(app);
  } finally {
    await app.close();
  }
}

/** Throws when `module` imports (transitively) a forbidden module. */
export function assertCliModuleTree(module: Type<unknown>): void {
  const seen = new Set<unknown>();
  const visit = (entry: ModuleImport | undefined, path: string[]): void => {
    const resolved = resolveModuleClass(entry);
    if (!resolved || seen.has(resolved.key)) {
      return;
    }
    seen.add(resolved.key);
    const name = resolved.type?.name ?? '';
    const here = [...path, name];
    if (FORBIDDEN_CLI_MODULES.has(name)) {
      throw new Error(
        `CLI module tree must not contain ${name} (${here.join(' -> ')}): it starts the application bootstrap.`,
      );
    }
    for (const child of resolved.imports) {
      visit(child, here);
    }
  };
  visit(module, []);
}

function resolveModuleClass(entry: ModuleImport | undefined):
  | {
      key: unknown;
      type: Type<unknown> | undefined;
      imports: ModuleImport[];
    }
  | undefined {
  if (!entry || entry instanceof Promise) {
    return undefined;
  }
  if ('forwardRef' in entry) {
    return resolveModuleClass((entry.forwardRef as () => ModuleImport)());
  }
  if ('module' in entry) {
    const staticImports = metadataImports(entry.module);
    return {
      key: entry,
      type: entry.module,
      imports: [...staticImports, ...((entry.imports ?? []) as ModuleImport[])],
    };
  }
  return { key: entry, type: entry, imports: metadataImports(entry) };
}

function metadataImports(type: Type<unknown>): ModuleImport[] {
  return (Reflect.getMetadata(MODULE_METADATA.IMPORTS, type) ??
    []) as ModuleImport[];
}
