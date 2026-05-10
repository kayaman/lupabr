/**
 * Client-side admin check. Used purely for UX — the backend is the source
 * of truth and rejects non-admin tokens at /ask and /conversations. Hardcoded
 * here because we don't expose the admin list at SPA build time.
 */
const ADMINS = new Set(['m@rco.sh']);

export function isAdmin(email: string | null | undefined): boolean {
  if (!email) return false;
  return ADMINS.has(email.trim().toLowerCase());
}
