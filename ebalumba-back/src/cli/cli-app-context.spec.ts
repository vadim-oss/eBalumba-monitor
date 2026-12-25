import { Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { assertCliModuleTree, withCliAppContext } from './cli-app-context';
import { RagShadowReplayCliModule } from './commands/rag-shadow-replay-cli.module';

const destroyed: string[] = [];

@Injectable()
class Probe implements OnModuleDestroy {
  readonly value = 'probe';
  onModuleDestroy(): void {
    destroyed.push('probe');
  }
}

@Module({ providers: [Probe] })
class ProbeModule {}

@Module({})
class BootstrapModule {}

@Module({ imports: [BootstrapModule] })
class FeatureModule {}

@Module({
  imports: [{ module: FeatureModule, imports: [] }],
})
class CliModuleReachingBootstrap {}

describe('assertCliModuleTree', () => {
  it('accepts the CLI modules of the existing commands', () => {
    expect(() => assertCliModuleTree(RagShadowReplayCliModule)).not.toThrow();
  });

  it('rejects a module that reaches BootstrapModule, naming the path', () => {
    expect(() => assertCliModuleTree(CliModuleReachingBootstrap)).toThrow(
      'CLI module tree must not contain BootstrapModule (CliModuleReachingBootstrap -> FeatureModule -> BootstrapModule)',
    );
  });
});

describe('withCliAppContext', () => {
  beforeEach(() => {
    destroyed.length = 0;
  });

  it('runs the work with the context and closes it afterwards', async () => {
    const value = await withCliAppContext(
      ProbeModule,
      async (app) => app.get(Probe).value,
      { logger: false },
    );

    expect(value).toBe('probe');
    expect(destroyed).toEqual(['probe']);
  });

  it('closes the context when the work fails', async () => {
    await expect(
      withCliAppContext(
        ProbeModule,
        async () => {
          throw new Error('work failed');
        },
        { logger: false },
      ),
    ).rejects.toThrow('work failed');
    expect(destroyed).toEqual(['probe']);
  });

  it('refuses a forbidden module tree before creating a context', async () => {
    const work = jest.fn();
    await expect(
      withCliAppContext(CliModuleReachingBootstrap, work, { logger: false }),
    ).rejects.toThrow(/BootstrapModule/);
    expect(work).not.toHaveBeenCalled();
  });
});
