// POST /functions/v1/bulk-import   (requires the caller's session)
//
// Planned: validate an uploaded student/staff spreadsheet row by row, report
// errors, then create records in one transaction through RPCs (so RLS,
// validation and auditing apply). The existing frontend import screen
// (src/portals/registrarImport.tsx) will call this once the student-records
// adapter is connected.
//
// Not implemented yet: returns 501 so nothing silently pretends to import.
import { callerAccess, userClient } from '../_shared/clients.ts';
import { fail, handler } from '../_shared/http.ts';

Deno.serve(handler(async (req) => {
  const caller = userClient(req);
  const access = caller ? await callerAccess(caller) : null;
  if (!access || access.profile.status !== 'active') return fail(req, 401, 'not_authenticated', 'Sign in required');
  if (!access.permissions.includes('student.register') && !access.permissions.includes('staff.manage')) {
    return fail(req, 403, 'forbidden', 'You do not have permission to import records');
  }
  return fail(req, 501, 'not_implemented', 'Bulk import is not available yet.');
}));
