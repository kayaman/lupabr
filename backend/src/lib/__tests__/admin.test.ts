import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isAdmin } from '../admin';

const ORIGINAL = process.env.ADMIN_EMAILS;

function clearAdminEmails() {
  // biome-ignore lint/performance/noDelete: process.env entries coerce to "undefined" if assigned, must use delete.
  delete process.env.ADMIN_EMAILS;
}

beforeEach(() => {
  clearAdminEmails();
});

afterEach(() => {
  if (ORIGINAL === undefined) clearAdminEmails();
  else process.env.ADMIN_EMAILS = ORIGINAL;
});

describe('isAdmin', () => {
  it('defaults to m@rco.sh when ADMIN_EMAILS is unset', () => {
    expect(isAdmin('m@rco.sh')).toBe(true);
    expect(isAdmin('M@Rco.SH')).toBe(true);
    expect(isAdmin('someone@example.com')).toBe(false);
  });

  it('honors a comma-separated env var, case-insensitive', () => {
    process.env.ADMIN_EMAILS = 'a@b.co, M@rco.SH ,c@d.io';
    expect(isAdmin('A@B.CO')).toBe(true);
    expect(isAdmin('m@rco.sh')).toBe(true);
    expect(isAdmin('c@d.io')).toBe(true);
    expect(isAdmin('intruder@example.com')).toBe(false);
  });

  it('rejects empty / nullish input', () => {
    expect(isAdmin(undefined)).toBe(false);
    expect(isAdmin(null)).toBe(false);
    expect(isAdmin('')).toBe(false);
  });
});
