import { createHash } from 'node:crypto';

/**
 * IV-1: Structured JSON logging with PII redaction.
 *
 * Lambda captures stdout/stderr to CloudWatch automatically. We emit one JSON
 * line per significant event with stable, queryable fields. PII (the user
 * `sub`, IP addresses, question/answer text) is hashed or omitted per LGPD.
 *
 * Use the `Logger` class as a per-request singleton — pass `requestId` once
 * and let every subsequent call pick it up.
 */

type LogLevel = 'info' | 'warn' | 'error';

export type LogContext = {
  requestId?: string;
  /** User principal (Cognito `sub`). Logged as a hash, never raw. */
  sub?: string;
  /** HTTP route (e.g. `POST /ask`). */
  route?: string;
};

function hashSub(sub: string): string {
  return createHash('sha256').update(sub).digest('hex').slice(0, 16);
}

export class Logger {
  private readonly base: Record<string, unknown>;

  constructor(ctx: LogContext = {}) {
    this.base = {
      ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
      ...(ctx.sub ? { user: hashSub(ctx.sub) } : {}),
      ...(ctx.route ? { route: ctx.route } : {}),
    };
  }

  with(extra: LogContext): Logger {
    return new Logger({ ...this.base, ...extra } as LogContext);
  }

  info(event: string, fields?: Record<string, unknown>): void {
    this.emit('info', event, fields);
  }
  warn(event: string, fields?: Record<string, unknown>): void {
    this.emit('warn', event, fields);
  }
  error(event: string, fields?: Record<string, unknown>): void {
    this.emit('error', event, fields);
  }

  private emit(level: LogLevel, event: string, fields?: Record<string, unknown>): void {
    const out = {
      ts: new Date().toISOString(),
      level,
      event,
      ...this.base,
      ...(fields ? redact(fields) : {}),
    };
    // CloudWatch parses JSON lines automatically.
    if (level === 'error') console.error(JSON.stringify(out));
    else if (level === 'warn') console.warn(JSON.stringify(out));
    else console.log(JSON.stringify(out));
  }
}

const PII_KEYS = new Set([
  'question',
  'answer',
  'content',
  'email',
  'name',
  'givenName',
  'familyName',
  'phoneNumber',
  'ip',
  'userAgent',
]);

function redact(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (PII_KEYS.has(k)) {
      out[k] = typeof v === 'string' ? `[redacted ${v.length}ch]` : '[redacted]';
    } else if (k === 'sub' && typeof v === 'string') {
      out.user = hashSub(v);
    } else if (v instanceof Error) {
      out[k] = { name: v.name, message: v.message, stack: v.stack };
    } else {
      out[k] = v;
    }
  }
  return out;
}
