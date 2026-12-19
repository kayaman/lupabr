import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: { from: () => ({ send }) },
  UpdateCommand: class {
    constructor(public input: unknown) {}
  },
}));
vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDBClient: class {} }));

import { chargeQuota, isQuotaExempt, refundUserQuota } from '../quota';

const OWNER = '44b83498-10f1-70be-9b91-b7b7f61986c5';

beforeEach(() => {
  send.mockReset().mockResolvedValue({ Attributes: { count: 1 } });
  process.env.QUOTA_EXEMPT_SUBS = ` ${OWNER} , other-sub`;
});
afterEach(() => {
  process.env.QUOTA_EXEMPT_SUBS = undefined;
});

describe('quota exemption', () => {
  it('matches exempt subs exactly (trimmed), nothing else', () => {
    expect(isQuotaExempt(OWNER)).toBe(true);
    expect(isQuotaExempt('other-sub')).toBe(true);
    expect(isQuotaExempt('44b83498')).toBe(false);
    expect(isQuotaExempt('')).toBe(false);
  });

  it('never touches the counter for an exempt user', async () => {
    await chargeQuota(OWNER);
    await refundUserQuota(OWNER);
    expect(send).not.toHaveBeenCalled();
  });

  it('still charges everyone else', async () => {
    await chargeQuota('regular-user');
    expect(send).toHaveBeenCalledOnce();
  });

  it('with no exempt list configured, nobody is exempt', () => {
    process.env.QUOTA_EXEMPT_SUBS = '';
    expect(isQuotaExempt(OWNER)).toBe(false);
  });
});
