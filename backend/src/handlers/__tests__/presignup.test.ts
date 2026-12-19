import type { PreSignUpTriggerEvent } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.fn();
vi.mock('@aws-sdk/client-cognito-identity-provider', () => ({
  CognitoIdentityProviderClient: vi.fn(() => ({ send })),
  ListUsersCommand: vi.fn((input) => ({ kind: 'ListUsers', input })),
  AdminLinkProviderForUserCommand: vi.fn((input) => ({ kind: 'Link', input })),
}));

const { handler } = await import('../presignup');

function makeEvent(
  triggerSource: PreSignUpTriggerEvent['triggerSource'],
  attrs: Record<string, string>,
  userName = 'm@rco.sh',
): PreSignUpTriggerEvent {
  return {
    version: '1',
    region: 'us-east-1',
    userPoolId: 'us-east-1_TEST',
    userName,
    triggerSource,
    callerContext: { awsSdkVersion: '3', clientId: 'client' },
    request: { userAttributes: attrs },
    response: { autoConfirmUser: false, autoVerifyEmail: false, autoVerifyPhone: false },
  } as PreSignUpTriggerEvent;
}

const run = (e: PreSignUpTriggerEvent) =>
  (handler as unknown as (ev: PreSignUpTriggerEvent) => Promise<PreSignUpTriggerEvent>)(e);

const localUser = {
  Username: '44b83498-local',
  Enabled: true,
  UserStatus: 'CONFIRMED',
  Attributes: [
    { Name: 'email', Value: 'person@example.com' },
    { Name: 'email_verified', Value: 'true' },
  ],
};

beforeEach(() => {
  send.mockReset();
  process.env.OPEN_ACCESS = 'true';
});

afterEach(() => {
  // biome-ignore lint/performance/noDelete: env entries must be deleted, not assigned.
  delete process.env.OPEN_ACCESS;
});

describe('presignup access gate', () => {
  it('rejects non-admins when access is closed', async () => {
    process.env.OPEN_ACCESS = 'false';
    await expect(
      run(makeEvent('PreSignUp_SignUp', { email: 'someone@example.com' })),
    ).rejects.toThrow(/beta privado/);
  });

  it('accepts anyone when access is open', async () => {
    send.mockResolvedValueOnce({ Users: [] });
    const out = await run(makeEvent('PreSignUp_SignUp', { email: 'someone@example.com' }));
    expect(out.response.autoConfirmUser).toBe(false);
  });
});

describe('presignup email/password sign-up', () => {
  it('rejects an email already held by a Google account', async () => {
    send.mockResolvedValueOnce({ Users: [{ Username: 'google_123', Enabled: true }] });
    await expect(
      run(makeEvent('PreSignUp_SignUp', { email: 'person@example.com' })),
    ).rejects.toThrow(/Entre com o Google/);
  });
});

describe('presignup Google sign-in linking', () => {
  const google = (attrs: Record<string, string> = {}) =>
    makeEvent(
      'PreSignUp_ExternalProvider',
      { email: 'person@example.com', email_verified: 'true', ...attrs },
      'google_1234567890',
    );

  it('links to a confirmed local user with a verified email', async () => {
    send.mockResolvedValueOnce({ Users: [localUser] }).mockResolvedValueOnce({});
    await run(google());
    const link = send.mock.calls[1]?.[0];
    expect(link.kind).toBe('Link');
    expect(link.input).toEqual({
      UserPoolId: 'us-east-1_TEST',
      DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: '44b83498-local' },
      SourceUser: {
        ProviderName: 'Google',
        ProviderAttributeName: 'Cognito_Subject',
        ProviderAttributeValue: '1234567890',
      },
    });
  });

  it('does not link when the local email is unverified', async () => {
    const unverified = {
      ...localUser,
      Attributes: [{ Name: 'email_verified', Value: 'false' }],
    };
    send.mockResolvedValueOnce({ Users: [unverified] });
    await run(google());
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not link when Google has not verified the email', async () => {
    await run(google({ email_verified: 'false' }));
    expect(send).not.toHaveBeenCalled();
  });

  it('creates a fresh account when no local user exists', async () => {
    send.mockResolvedValueOnce({ Users: [] });
    const out = await run(google());
    expect(out.userName).toBe('google_1234567890');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('refuses emails that could break the ListUsers filter', async () => {
    await run(google({ email: 'a"b@example.com' }));
    expect(send).not.toHaveBeenCalled();
  });
});
