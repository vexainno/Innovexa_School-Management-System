// POST /functions/v1/payment-initiate   (requires the caller's session)
//
// Planned: start an online fee payment with the school's configured payment
// provider for an invoice the caller (guardian, or finance staff) may pay.
// The amount always comes from the database invoice, never from the browser.
//
// Real payment processing stays OFF until the provider, its credentials and
// the school's requirements are confirmed. Returns 503 "not configured".
import { callerAccess, userClient } from '../_shared/clients.ts';
import { fail, handler } from '../_shared/http.ts';
import { paymentProvider } from '../_shared/providers.ts';

Deno.serve(handler(async (req) => {
  const caller = userClient(req);
  const access = caller ? await callerAccess(caller) : null;
  if (!access || access.profile.status !== 'active') return fail(req, 401, 'not_authenticated', 'Sign in required');
  if (!paymentProvider()) {
    return fail(req, 503, 'not_configured', 'Online payments are not enabled for this school.');
  }
  return fail(req, 501, 'not_implemented', 'Online payments are not available yet.');
}));
