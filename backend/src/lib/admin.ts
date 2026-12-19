/**
 * Admin gate. Only emails listed in ADMIN_EMAILS (comma-separated, case-insensitive)
 * may sign up via Cognito or call /ask. Default: m@rco.sh.
 */
export function isAdmin(email: string | undefined | null): boolean {
  if (!email) return false;
  const list = (process.env.ADMIN_EMAILS ?? 'm@rco.sh')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(email.trim().toLowerCase());
}

/**
 * Access gate for sign-up, /ask and /conversations. With OPEN_ACCESS=true
 * (public launch) every signed-in user with an email gets in; the daily
 * quota is then the cost guard. Otherwise it falls back to the admin-only
 * closed beta, so closing access again is an env flip, not a deploy of code.
 */
export function hasAccess(email: string | undefined | null): boolean {
  if (!email) return false;
  if (process.env.OPEN_ACCESS === 'true') return true;
  return isAdmin(email);
}
