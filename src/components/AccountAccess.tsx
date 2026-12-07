import { useState } from 'react';
import { AlertCircle, KeyRound } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { Dialog } from '@/components/kit';

/** First sign-in: the person enters the email the school registered and chooses their own password. */
export function ActivateAccountDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activate } = useAuth();
  const [f, setF] = useState({ email: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError('');
    if (f.password !== f.confirm) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    const r = await activate(f.email, f.password);
    setBusy(false);
    if (!r.success) setError(r.error ?? 'Could not create your password.');
  };
  return (
    <Dialog open={open} onClose={onClose} title="Create your password" footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={busy || !f.email || !f.password} onClick={submit}>{busy ? 'Saving…' : 'Create password and sign in'}</button>
    </>}>
      <div className="space-y-4">
        <div className="flex gap-3 rounded-lg bg-navy-50 p-3 text-sm text-navy-700"><KeyRound className="w-5 h-5 shrink-0" /> Enter the email address you gave the school, then choose your own password. Only you will know it — the school never sees it.</div>
        <label className="block"><span className="label">Email address</span><input type="email" className="input" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className="block"><span className="label">Create a password</span><input type="password" className="input" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /><span className="block text-xs text-navy-400 mt-1">At least 8 characters, with letters and a number.</span></label>
        <label className="block"><span className="label">Confirm password</span><input type="password" className="input" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></label>
        {error && <div className="flex items-center gap-2 px-3 py-2.5 bg-error-50 border border-error-200 rounded-lg text-sm text-error-700"><AlertCircle className="w-4 h-4 shrink-0" />{error}</div>}
      </div>
    </Dialog>
  );
}

export function ForgotPasswordDialog({ open, onClose, onActivate }: { open: boolean; onClose: () => void; onActivate: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Forgot your password?" footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
      <button type="button" className="btn-primary" onClick={() => { onClose(); onActivate(); }}>My password was reset</button>
    </>}>
      <div className="space-y-3 text-sm text-navy-700">
        <p><b>Students and parents:</b> ask the Registrar's office to reset your password.</p>
        <p><b>Staff:</b> ask your school's platform administrator.</p>
        <p>Then choose <b>“First time here? Create your password”</b>, enter your email and choose a new password. Nobody at the school sees it.</p>
      </div>
    </Dialog>
  );
}
