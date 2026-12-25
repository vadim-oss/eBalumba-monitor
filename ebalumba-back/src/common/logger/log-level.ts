import type { LogLevelName } from '../config/env.schema';

export type AppLogLevel = LogLevelName;

const SEVERITY: Record<AppLogLevel, number> = {
  error: 0,
  warn: 1,
  log: 2,
  debug: 3,
  verbose: 4,
};

export function isLogLevelEnabled(
  threshold: AppLogLevel,
  level: AppLogLevel,
): boolean {
  return SEVERITY[level] <= SEVERITY[threshold];
}

/**
 * Nest's own startup chatter (module initialisation, every mapped route,
 * "application started"). Its `log` lines are demoted to `verbose`: the
 * application reports startup itself in a few summary lines, and the route
 * list is in Swagger. Warnings and errors from these contexts are kept.
 */
const FRAMEWORK_CONTEXTS = new Set([
  'NestFactory',
  'InstanceLoader',
  'RoutesResolver',
  'RouterExplorer',
  'NestApplication',
]);

export function effectiveLogLevel<Level extends AppLogLevel>(
  level: Level,
  context?: string,
): Level | 'verbose' {
  if (level === 'log' && context && FRAMEWORK_CONTEXTS.has(context)) {
    return 'verbose';
  }
  return level;
}
