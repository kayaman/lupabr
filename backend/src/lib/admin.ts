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
