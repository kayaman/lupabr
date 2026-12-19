import {
  AdminLinkProviderForUserCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
import type { PreSignUpTriggerEvent, PreSignUpTriggerHandler } from 'aws-lambda';
import { hasAccess } from '../lib/admin';
import { Logger } from '../lib/log';
import { isE164 } from '../lib/validate';

/**
 * Cognito PreSignUp trigger.
 *
 * - Access gate: with OPEN_ACCESS=true anyone may register; otherwise only
 *   ADMIN_EMAILS (closed beta). Cognito surfaces the thrown `Error.message`
 *   directly to the hosted UI, so messages here are PT-BR.
 * - Google (PreSignUp_ExternalProvider): if a local email/password user
 *   with the same verified email exists, link the Google identity to it so
 *   the person keeps one account (same sub, conversations, quota).
 * - Email/password (PreSignUp_SignUp): reject when a Google account already
 *   holds the email, instead of silently creating a second account.
 */
const REJECT_MESSAGE =
  'Lupa está em beta privado. Entre na lista de espera em lupabr.com para ser notificado quando abrir.';
const EMAIL_TAKEN_MESSAGE = 'Já existe uma conta com este email. Entre com o Google.';

const cognito = new CognitoIdentityProviderClient({});

// ListUsers filter values are double-quoted; refuse anything that could
// break out of the quotes rather than trying to escape it.
function safeForFilter(email: string): boolean {
  return !/["\\]/.test(email);
}

async function usersWithEmail(userPoolId: string, email: string): Promise<UserType[]> {
  const res = await cognito.send(
    new ListUsersCommand({ UserPoolId: userPoolId, Filter: `email = "${email}"`, Limit: 10 }),
  );
  return res.Users ?? [];
}

function attr(user: UserType, name: string): string | undefined {
  return user.Attributes?.find((a) => a.Name === name)?.Value;
}

/**
 * A local profile is safe to link a Google identity to only if it is a real
 * email/password user (not another federated profile), enabled, confirmed,
 * and its email was verified by Cognito. Without the verified check, anyone
 * could pre-register a victim's email with a password and later receive the
 * victim's Google sign-ins into an account they control.
 */
function isLinkable(user: UserType): boolean {
  return (
    user.Enabled === true &&
    user.UserStatus === 'CONFIRMED' &&
    attr(user, 'email_verified') === 'true'
  );
}

async function linkGoogleToExistingUser(event: PreSignUpTriggerEvent, email: string, log: Logger) {
  // Google's own email_verified claim, mapped by the IdP attribute mapping.
  if (event.request.userAttributes.email_verified !== 'true') {
    log.warn('google sign-up — email not verified by Google, not linking');
    return;
  }
  if (!safeForFilter(email)) return;

  const target = (await usersWithEmail(event.userPoolId, email)).find(isLinkable);
  if (!target?.Username) return;

  // event.userName is "<provider>_<subject>", e.g. "google_1234567890".
  const sep = event.userName.indexOf('_');
  const providerName = event.userName.slice(0, sep);
  const subject = event.userName.slice(sep + 1);
  if (sep < 1 || providerName.toLowerCase() !== 'google' || !subject) {
    log.warn('external sign-up — unexpected username shape, not linking');
    return;
  }

  await cognito.send(
    new AdminLinkProviderForUserCommand({
      UserPoolId: event.userPoolId,
      DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: target.Username },
      SourceUser: {
        ProviderName: 'Google',
        ProviderAttributeName: 'Cognito_Subject',
        ProviderAttributeValue: subject,
      },
    }),
  );
  log.info('google identity linked to existing user');
}

export const handler: PreSignUpTriggerHandler = async (event: PreSignUpTriggerEvent) => {
  const sub = event.request.userAttributes.sub;
  const log = new Logger({ ...(sub ? { requestId: sub } : {}), route: 'PreSignUp' });
  const email = (event.request.userAttributes.email ?? '').trim();
  const phone = event.request.userAttributes.phone_number ?? '';

  if (!email) {
    log.warn('signup rejected — email missing');
    throw new Error('Informe um email válido para se cadastrar.');
  }

  // Access gate runs before any further validation. Otherwise a user without
  // access and a malformed phone would receive the phone-format error,
  // leaking that their email might have been accepted.
  if (!hasAccess(email)) {
    log.warn('signup rejected — no access', { email });
    throw new Error(REJECT_MESSAGE);
  }

  if (event.triggerSource === 'PreSignUp_ExternalProvider') {
    await linkGoogleToExistingUser(event, email, log);
    log.info('external signup approved');
    return event;
  }

  // Phone is optional. If provided, must be E.164.
  if (phone && !isE164(phone)) {
    log.warn('signup rejected — phone not e164');
    throw new Error('Informe o telefone no formato internacional (ex.: +5511999999999).');
  }

  // Email is the username for local users, so a match here can only be a
  // federated (Google) profile.
  if (event.triggerSource === 'PreSignUp_SignUp' && safeForFilter(email)) {
    if ((await usersWithEmail(event.userPoolId, email)).length > 0) {
      log.warn('signup rejected — email already used by a Google account');
      throw new Error(EMAIL_TAKEN_MESSAGE);
    }
  }

  // Approved — let Cognito send the email OTP and create an UNCONFIRMED user.
  event.response.autoConfirmUser = false;
  event.response.autoVerifyEmail = false;
  event.response.autoVerifyPhone = false;
  log.info('signup approved');
  return event;
};
