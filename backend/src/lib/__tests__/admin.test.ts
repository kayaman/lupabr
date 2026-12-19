import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasAccess, isAdmin } from '../admin';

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

describe('hasAccess', () => {
  afterEach(() => {
    // biome-ignore lint/performance/noDelete: see clearAdminEmails.
    delete process.env.OPEN_ACCESS;
  });

  it('lets any email through when OPEN_ACCESS=true', () => {
    process.env.OPEN_ACCESS = 'true';
    expect(hasAccess('anyone@example.com')).toBe(true);
  });

  it('still requires an email when open', () => {
    process.env.OPEN_ACCESS = 'true';
    expect(hasAccess('')).toBe(false);
    expect(hasAccess(undefined)).toBe(false);
  });

  it('falls back to the admin list when not open', () => {
    process.env.OPEN_ACCESS = 'false';
    expect(hasAccess('m@rco.sh')).toBe(true);
    expect(hasAccess('anyone@example.com')).toBe(false);
  });
});
