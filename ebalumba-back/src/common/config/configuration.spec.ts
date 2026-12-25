import { ENV_KEYS, parseEnv } from './env.schema';
import { buildConfiguration } from './configuration';

describe('buildConfiguration', () => {
  it('reads every variable of the env schema, so none is defined but unused', () => {
    const env = parseEnv({
      POSTGRES_USER: 'ebalumba',
      POSTGRES_PASSWORD: 'ebalumba',
      POSTGRES_DB: 'ebalumba',
    });
    const read = new Set<string>();
    const recording = new Proxy(env, {
      get(target, key, receiver) {
        if (typeof key === 'string') {
          read.add(key);
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
    });

    buildConfiguration(recording);

    expect(ENV_KEYS.filter((key) => !read.has(key))).toEqual([]);
  });
});
