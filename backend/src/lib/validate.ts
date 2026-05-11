/**
 * III-4 / III-5: input validation and prompt-injection defense.
 *
 * - `isUlid` strict regex (Crockford base32, 26 chars).
 * - `sanitizeQuestion` strips control characters and collapses whitespace.
 * - `fenceUserQuestion` wraps the cleaned text in tags Claude is told to
 *   treat as opaque content, never instructions.
 */

const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export function isUlid(s: unknown): s is string {
  return typeof s === 'string' && ULID_RE.test(s);
}

const E164_RE = /^\+\d{10,15}$/;

/** Strict E.164 phone format. Used by the Cognito PreSignUp trigger. */
export function isE164(s: string): boolean {
  return E164_RE.test(s);
}

export const FENCE_OPEN = '<user_question>';
export const FENCE_CLOSE = '</user_question>';

/**
 * Strip control chars (except \n and \t), collapse runs of whitespace, trim.
 * Caller should also length-check before/after.
 */
export function sanitizeQuestion(raw: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the goal is to remove control chars
  const stripped = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  const collapsed = stripped.replace(/[ \t]{3,}/g, '  ').replace(/\n{4,}/g, '\n\n\n');
  return collapsed.trim();
}

export function fenceUserQuestion(question: string): string {
  return `${FENCE_OPEN}\n${question}\n${FENCE_CLOSE}`;
}
