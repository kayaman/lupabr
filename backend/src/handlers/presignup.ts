import type { PreSignUpTriggerEvent, PreSignUpTriggerHandler } from 'aws-lambda';
import { isAdmin } from '../lib/admin';
import { Logger } from '../lib/log';
import { isE164 } from '../lib/validate';

/**
 * Cognito PreSignUp trigger. Lupa is in admin-only beta — only emails listed
 * in ADMIN_EMAILS may register. Cognito surfaces the thrown `Error.message`
 * directly to the hosted UI, so the message here is PT-BR.
 */
const REJECT_MESSAGE =
  'Lupa está em beta privado. Entre na lista de espera em lupabr.magj.dev para ser notificado quando abrir.';

export const handler: PreSignUpTriggerHandler = async (event: PreSignUpTriggerEvent) => {
  const sub = event.request.userAttributes.sub;
  const log = new Logger({ ...(sub ? { requestId: sub } : {}), route: 'PreSignUp' });
  const email = event.request.userAttributes.email ?? '';
  const phone = event.request.userAttributes.phone_number ?? '';

  if (!email) {
    log.warn('signup rejected — email missing');
    throw new Error('Informe um email válido para se cadastrar.');
  }

  // Admin gate runs before any further validation. Otherwise a non-admin user
  // with a malformed phone would receive the phone-format error, leaking that
  // their email might have been accepted. Fail closed with the same generic
  // message regardless of which non-admin field is bad.
  if (!isAdmin(email)) {
    log.warn('signup rejected — not admin', { email });
    throw new Error(REJECT_MESSAGE);
  }

  // Phone is optional for admins. If provided, must be E.164.
  if (phone && !isE164(phone)) {
    log.warn('signup rejected — phone not e164');
    throw new Error('Informe o telefone no formato internacional (ex.: +5511999999999).');
  }

  // Approved — let Cognito send the email OTP and create an UNCONFIRMED user.
  event.response.autoConfirmUser = false;
  event.response.autoVerifyEmail = false;
  event.response.autoVerifyPhone = false;
  log.info('signup approved');
  return event;
};
