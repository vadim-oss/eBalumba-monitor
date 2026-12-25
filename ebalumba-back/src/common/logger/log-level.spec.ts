import { effectiveLogLevel, isLogLevelEnabled } from './log-level';

describe('isLogLevelEnabled', () => {
  it('writes levels up to the threshold only', () => {
    expect(isLogLevelEnabled('log', 'error')).toBe(true);
    expect(isLogLevelEnabled('log', 'warn')).toBe(true);
    expect(isLogLevelEnabled('log', 'log')).toBe(true);
    expect(isLogLevelEnabled('log', 'debug')).toBe(false);
    expect(isLogLevelEnabled('warn', 'log')).toBe(false);
    expect(isLogLevelEnabled('verbose', 'debug')).toBe(true);
  });
});

describe('effectiveLogLevel', () => {
  it('demotes Nest startup chatter to verbose', () => {
    expect(effectiveLogLevel('log', 'RouterExplorer')).toBe('verbose');
    expect(effectiveLogLevel('log', 'InstanceLoader')).toBe('verbose');
    expect(effectiveLogLevel('log', 'NestApplication')).toBe('verbose');
  });

  it('keeps framework warnings and application lines unchanged', () => {
    expect(effectiveLogLevel('warn', 'RouterExplorer')).toBe('warn');
    expect(effectiveLogLevel('log', 'SeedRunner')).toBe('log');
    expect(effectiveLogLevel('log')).toBe('log');
  });
});
