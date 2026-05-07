import type { PreSignUpTriggerEvent, PreSignUpTriggerHandler } from 'aws-lambda';
import { isE164, isOnAllowlist } from '../lib/allowlist';
import { Logger } from '../lib/log';

/**
 * Cognito PreSignUp trigger. Rejects any sign-up whose email OR phone is not
 * on the allowlist; also rejects malformed phone numbers (must be E.164).
 *
 * Cognito surfaces the thrown `Error.message` directly to the hosted UI, so
 * every message here is PT-BR and intentionally non-revealing — never tell
 * an attacker which of the two missed the list.
 */
const REJECT_MESSAGE =
  'Este email ou telefone não está na lista de acesso autorizado. Entre em contato para solicitar acesso.';

export const handler: PreSignUpTriggerHandler = async (event: PreSignUpTriggerEvent) => {
  const sub = event.request.userAttributes.sub;
  const log = new Logger({ ...(sub ? { requestId: sub } : {}), route: 'PreSignUp' });
  const email = event.request.userAttributes.email ?? '';
  const phone = event.request.userAttributes.phone_number ?? '';

  // Phone is required at sign-up. If Cognito didn't collect it, the user
  // can't satisfy the "both verified" rule downstream.
  if (!phone) {
    log.warn('signup rejected — phone missing');
    throw new Error('Informe um número de telefone válido para se cadastrar.');
  }
  if (!isE164(phone)) {
    log.warn('signup rejected — phone not e164');
    throw new Error('Informe o telefone no formato internacional (ex.: +5511999999999).');
  }
  if (!email) {
    log.warn('signup rejected — email missing');
    throw new Error('Informe um email válido para se cadastrar.');
  }

  const [emailOk, phoneOk] = await Promise.all([
    isOnAllowlist('email', email),
    isOnAllowlist('phone', phone),
  ]);

  if (!emailOk || !phoneOk) {
    log.warn('signup rejected — not on allowlist', {
      // Don't log raw values; the Logger redacts `email` / `phone` keys.
      email,
      phone,
      emailOk,
      phoneOk,
    });
    throw new Error(REJECT_MESSAGE);
  }

  // Approved — let Cognito send the email OTP and create an UNCONFIRMED user.
  // Phone gets verified post-sign-in via the PhoneVerifyGate.
  event.response.autoConfirmUser = false;
  event.response.autoVerifyEmail = false;
  event.response.autoVerifyPhone = false;
  log.info('signup approved');
  return event;
};
