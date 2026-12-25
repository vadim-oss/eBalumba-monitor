import {
  serializeError,
  wrapExternalError,
  runExternalOp,
} from './error-serialize';

/** Asymmetric matchers typed as `unknown` for use inside expected objects. */
function objectContaining(expected: Record<string, unknown>): unknown {
  return expect.objectContaining(expected);
}

function stringContaining(expected: string): unknown {
  return expect.stringContaining(expected);
}

describe('serializeError', () => {
  it('captures Node syscall fields from ECONNRESET', () => {
    const error = Object.assign(new Error('read ECONNRESET'), {
      code: 'ECONNRESET',
      syscall: 'read',
      errno: -4077,
    });

    expect(serializeError(error)).toEqual(
      expect.objectContaining({
        name: 'Error',
        message: 'read ECONNRESET',
        code: 'ECONNRESET',
        syscall: 'read',
        errno: -4077,
      }),
    );
    expect(serializeError(error).stack).toContain('Error: read ECONNRESET');
  });

  it('includes the cause chain of a wrapped error', () => {
    const root = Object.assign(new Error('read ECONNRESET'), {
      code: 'ECONNRESET',
      syscall: 'read',
    });
    const wrapped = new Error(
      'Gemini generateContent failed: read ECONNRESET',
      {
        cause: root,
      },
    );

    expect(serializeError(wrapped)).toEqual(
      expect.objectContaining({
        message: 'Gemini generateContent failed: read ECONNRESET',
        cause: objectContaining({
          message: 'read ECONNRESET',
          code: 'ECONNRESET',
          syscall: 'read',
        }),
      }),
    );
  });

  it('keeps syscall fields and a caller stack on the wrapped error', () => {
    const root = Object.assign(new Error('read ECONNRESET'), {
      code: 'ECONNRESET',
      syscall: 'read',
      errno: -4077,
    });
    const wrapped = wrapExternalError(
      'Gemini generateContent failed (model=gemini-3.1-flash-lite): read ECONNRESET',
      root,
    );

    expect(wrapped).toMatchObject({
      message:
        'Gemini generateContent failed (model=gemini-3.1-flash-lite): read ECONNRESET',
      code: 'ECONNRESET',
      syscall: 'read',
      errno: -4077,
      cause: root,
    });
    expect(wrapped.stack).toContain('error-serialize.spec');
    expect(wrapped.stack).not.toContain('stream_base_commons');
  });

  it('keeps TypeORM SQL on QueryFailedError-shaped errors', () => {
    const error = Object.assign(new Error('read ECONNRESET'), {
      name: 'QueryFailedError',
      query: 'SELECT * FROM threat_events WHERE status = $1',
      code: 'ECONNRESET',
    });

    expect(serializeError(error).query).toBe(
      'SELECT * FROM threat_events WHERE status = $1',
    );
  });

  it('labels the failing client in runExternalOp', async () => {
    const root = Object.assign(new Error('read ECONNRESET'), {
      code: 'ECONNRESET',
      syscall: 'read',
    });

    await expect(
      runExternalOp('Postgres ThreatService.findCurrent', async () => {
        throw root;
      }),
    ).rejects.toMatchObject({
      message: 'Postgres ThreatService.findCurrent: read ECONNRESET',
      code: 'ECONNRESET',
      syscall: 'read',
      cause: root,
      stack: stringContaining('runExternalOp'),
    });
  });
});
