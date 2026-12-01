import { useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { Dialog } from '@/components/kit';
import { passwordProblem } from '@/features/admin/validation';

/**
 * First sign-in or recovery: the person enters how they sign in (email, or
 * student number), the one-time code from the school, and chooses a password.
 */
export function ActivateAccountDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activate, mode } = useAuth();
  const live = mode === 'live';
  const [f, setF] = useState({ identifier: '', code: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const close = () => { setF({ identifier: '', code: '', password: '', confirm: '' }); setError(''); setDone(false); onClose(); };
  const submit = async () => {
    const problem = passwordProblem(f.password, f.confirm, live);
    if (problem) { setError(problem); return; }
    setError('');
    setBusy(true);
    const r = await activate(f.identifier, f.code, f.password);
    setBusy(false);
    if (!r.success) setError(r.error ?? 'Activation failed.');
    else if (live) setDone(true);
  };

  if (done) {
    return (
      <Dialog open={open} onClose={close} title="Your account is ready" footer={<button type="button" className="btn-primary" onClick={close}>Sign in</button>}>
        <p className="flex gap-3 text-sm text-navy-700"><CheckCircle2 className="w-5 h-5 shrink-0 text-success-600" /> Your password is set. Sign in with {/@/.test(f.identifier) ? 'your email address' : 'your student number'} and the new password.</p>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onClose={close} title="Activate your account" footer={<>
      <button type="button" className="btn-secondary" onClick={close}>Cancel</button>
      <button type="button" className="btn-primary" disabled={busy || !f.identifier || !f.code || !f.password} onClick={submit}>{busy ? 'Activating…' : live ? 'Set password' : 'Activate and sign in'}</button>
    </>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="flex gap-3 rounded-lg bg-navy-50 p-3 text-sm text-navy-700">
          <KeyRound className="w-5 h-5 shrink-0" />
          {live
            ? 'Use the code the school gave you. Students enter their student number; staff and parents enter their email. You choose your own password — the school never sees it.'
            : 'Use the email address you gave the school and the 6-digit activation code from the school office.'}
        </div>
        <label className="block"><span className="label">{live ? 'Student number or email' : 'Email address'}</span>
          <input className="input" autoComplete="username" value={f.identifier} onChange={(e) => setF({ ...f, identifier: e.target.value })} /></label>
        <label className="block"><span className="label">{live ? 'Code (for example ABCDE-FGHJK)' : 'Activation code'}</span>
          {live
            ? <input className="input tracking-widest uppercase font-mono" maxLength={11} autoComplete="one-time-code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />
            : <input inputMode="numeric" className="input tracking-widest" maxLength={6} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.replace(/\D/g, '') })} />}
        </label>
        <label className="block"><span className="label">Create a password</span>
          <input type="password" className="input" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <span className="block text-xs text-navy-400 mt-1">At least {live ? 10 : 8} characters, with letters and a number.</span></label>
        <label className="block"><span className="label">Confirm password</span>
          <input type="password" className="input" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></label>
        {error && <div role="alert" className="flex items-center gap-2 px-3 py-2.5 bg-error-50 border border-error-200 rounded-lg text-sm text-error-700"><AlertCircle className="w-4 h-4 shrink-0" />{error}</div>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export function ForgotPasswordDialog({ open, onClose, onActivate }: { open: boolean; onClose: () => void; onActivate: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Forgot your password?" footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
      <button type="button" className="btn-primary" onClick={() => { onClose(); onActivate(); }}>I have a code</button>
    </>}>
      <div className="space-y-3 text-sm text-navy-700">
        <p>For your security, passwords are reset by the school, not by email.</p>
        <p><b>Students and parents:</b> ask the Registrar's office for a recovery code.</p>
        <p><b>Staff:</b> ask the school administrator for a recovery code.</p>
        <p>Then choose <b>“Activate your account”</b>, enter the code and create a new password. Any earlier sessions are signed out.</p>
      </div>
    </Dialog>
  );
}
