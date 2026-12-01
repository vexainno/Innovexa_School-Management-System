// POST /functions/v1/payment-webhook   (called by the payment provider)
//
// Planned: verify the provider's signature, then record the payment in the
// finance ledger idempotently (keyed by provider reference) through a
// service-role RPC. JWT verification is off for this function (see
// config.toml) because providers do not send Supabase tokens; the provider
// signature is the authentication.
//
// Until a provider is configured every request is rejected.
import { fail, handler } from '../_shared/http.ts';
import { paymentProvider } from '../_shared/providers.ts';

Deno.serve(handler(async (req) => {
  const provider = paymentProvider();
  if (!provider) return fail(req, 503, 'not_configured', 'Payments are not configured.');

  const raw = await req.text();
  const event = await provider.verifyWebhook(req, raw);
  if (!event) return fail(req, 401, 'invalid_signature', 'Invalid signature');

  return fail(req, 501, 'not_implemented', 'Payment recording is not available yet.');
}));
