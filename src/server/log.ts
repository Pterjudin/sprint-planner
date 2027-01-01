import 'server-only';

/** Only these fields can be logged, so goal text, chat and secrets have nowhere to go. */
export type LogFields = {
  requestId?: string;
  action?: string;
  outcome?: string;
  errorName?: string;
  errorCode?: string;
  constraint?: string;
  path?: string;
  durationMs?: number;
};

const ALLOWED = [
  'requestId',
  'action',
  'outcome',
  'errorName',
  'errorCode',
  'constraint',
  'path',
  'durationMs',
] as const satisfies readonly (keyof LogFields)[];

export function log(level: 'info' | 'warn' | 'error', event: string, fields: LogFields = {}) {
  const safe = Object.fromEntries(
    ALLOWED.filter((name) => fields[name] !== undefined).map((name) => [name, fields[name]]),
  );
  console[level](JSON.stringify({ time: new Date().toISOString(), level, event, ...safe }));
}

/** Error messages can hold row values and query parameters, so they are never read here. */
export function describeError(
  error: unknown,
): Pick<LogFields, 'errorName' | 'errorCode' | 'constraint'> {
  let current = error;
  while (current instanceof Error && current.cause instanceof Error) current = current.cause;
  if (!(current instanceof Error)) return { errorName: 'Unknown' };
  const { code, constraint } = current as { code?: unknown; constraint?: unknown };
  return {
    errorName: current.name,
    ...(typeof code === 'string' && { errorCode: code }),
    ...(typeof constraint === 'string' && { constraint }),
  };
}
