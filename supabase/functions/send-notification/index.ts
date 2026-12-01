// POST /functions/v1/send-notification   (requires the caller's session)
//
// Planned: deliver an announcement or notification over email/SMS through
// the provider configured for this school (EMAIL_PROVIDER / SMS_PROVIDER).
// In-app notifications will be stored in the database and need no provider.
//
// Until a provider is configured this returns 503 "not configured".
import { callerAccess, userClient } from '../_shared/clients.ts';
import { fail, handler } from '../_shared/http.ts';
import { messageProvider } from '../_shared/providers.ts';

Deno.serve(handler(async (req) => {
  const caller = userClient(req);
  const access = caller ? await callerAccess(caller) : null;
  if (!access || access.profile.status !== 'active') return fail(req, 401, 'not_authenticated', 'Sign in required');
  if (!access.permissions.includes('communication.send')) {
    return fail(req, 403, 'forbidden', 'You do not have permission to send notifications');
  }
  if (!messageProvider('email') && !messageProvider('sms')) {
    return fail(req, 503, 'not_configured', 'No email or SMS provider is configured for this school.');
  }
  return fail(req, 501, 'not_implemented', 'Sending notifications is not available yet.');
}));
