import {
  applyEnvOverrides,
  e2eDatabaseEnabled,
  postgresIntegrationEnv,
} from './integration-test-env';

describe('integration test environment', () => {
  it('opens the e2e gate only with E2E_DB=true', () => {
    expect(e2eDatabaseEnabled({ E2E_DB: 'true' })).toBe(true);
    expect(e2eDatabaseEnabled({ E2E_DB: 'TRUE ' })).toBe(true);
    expect(e2eDatabaseEnabled({})).toBe(false);
  });

  it('reads the PostgreSQL connection with schema defaults', () => {
    expect(
      postgresIntegrationEnv({ POSTGRES_USER: 'u', POSTGRES_DB: 'db' }),
    ).toEqual({
      enabled: false,
      host: '127.0.0.1',
      port: 5433,
      user: 'u',
      password: undefined,
      database: 'db',
    });
  });

  it('applies overrides and restores set and unset variables', () => {
    const key = 'EBALUMBA_TEST_OVERRIDE';
    const unset = 'EBALUMBA_TEST_OVERRIDE_UNSET';
    const restoreFirst = applyEnvOverrides({ [key]: 'before' });

    const restore = applyEnvOverrides({ [key]: 'after', [unset]: 'set' });
    expect([process.env[key], process.env[unset]]).toEqual(['after', 'set']);

    restore();
    expect([process.env[key], process.env[unset]]).toEqual([
      'before',
      undefined,
    ]);
    restoreFirst();
    expect(process.env[key]).toBeUndefined();
  });
});
