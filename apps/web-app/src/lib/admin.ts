/**
 * Client-side admin check. Used purely for UX — the backend is the source
 * of truth and rejects non-admin tokens at /ask and /conversations.
 *
 * Reads VITE_ADMIN_EMAILS at build time so the SPA stays consistent with the
 * backend's ADMIN_EMAILS env (same comma-separated, case-insensitive shape).
 * Defaults to m@rco.sh when the var isn't injected, matching the backend default.
 */
const ADMINS = new Set(
  (import.meta.env.VITE_ADMIN_EMAILS ?? 'm@rco.sh')
    .split(',')
    .map((s: string) => s.trim().toLowerCase())
    .filter(Boolean),
);

export function isAdmin(email: string | null | undefined): boolean {
  if (!email) return false;
  return ADMINS.has(email.trim().toLowerCase());
}
