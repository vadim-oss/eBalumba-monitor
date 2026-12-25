import { truncateText } from './truncate.util';

const MAX_STACK_CHARS = 4000;
const MAX_QUERY_CHARS = 500;

export interface SerializedError {
  name: string;
  message: string;
  code?: string;
  syscall?: string;
  errno?: number;
  query?: string;
  stack?: string;
  cause?: SerializedError;
}

export function serializeError(error: unknown, depth = 0): SerializedError {
  if (depth > 4) {
    return { name: 'Error', message: 'cause chain truncated' };
  }
  if (!(error instanceof Error)) {
    return { name: 'NonError', message: String(error) };
  }

  const sys = error as NodeJS.ErrnoException;
  const cause = getErrorCause(error);
  const query = getErrorQuery(error);
  return {
    name: error.name,
    message: error.message,
    ...(typeof sys.code === 'string' ? { code: sys.code } : {}),
    ...(typeof sys.syscall === 'string' ? { syscall: sys.syscall } : {}),
    ...(typeof sys.errno === 'number' ? { errno: sys.errno } : {}),
    ...(query ? { query } : {}),
    ...(error.stack
      ? { stack: truncateText(error.stack, MAX_STACK_CHARS) }
      : {}),
    ...(cause !== undefined ? { cause: serializeError(cause, depth + 1) } : {}),
  };
}

export function wrapExternalError(message: string, cause: unknown): Error {
  const wrapped = new Error(message, {
    cause: cause instanceof Error ? cause : undefined,
  });
  Error.captureStackTrace?.(wrapped, wrapExternalError);
  const sys = cause as NodeJS.ErrnoException | undefined;
  if (sys && typeof sys === 'object') {
    const target = wrapped as NodeJS.ErrnoException;
    if (typeof sys.code === 'string') {
      target.code = sys.code;
    }
    if (typeof sys.syscall === 'string') {
      target.syscall = sys.syscall;
    }
    if (typeof sys.errno === 'number') {
      target.errno = sys.errno;
    }
    const query = getErrorQuery(sys);
    if (query) {
      (wrapped as Error & { query?: string }).query = query;
    }
  }
  return wrapped;
}

export async function runExternalOp<T>(
  label: string,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw wrapExternalError(
      `${label}: ${error instanceof Error ? error.message : String(error)}`,
      error,
    );
  }
}

function getErrorCause(error: Error): unknown {
  if (!('cause' in error)) {
    return undefined;
  }
  return (error as Error & { cause?: unknown }).cause;
}

function getErrorQuery(error: object): string | undefined {
  if (!('query' in error) || typeof error.query !== 'string') {
    return undefined;
  }
  return truncateText(error.query, MAX_QUERY_CHARS);
}
