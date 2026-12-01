import { useState } from 'react';
import { Copy, KeyRound } from 'lucide-react';
import { Dialog, Notice } from '@/components/kit';
import { fmtDateTime } from '@/lib/format';

export interface IssuedCode { who: string; identifier: string; code: string; expiresAt: string; purpose: 'activation' | 'recovery' }

/**
 * Shows a one-time activation / recovery code. The database stores only a
 * hash, so this is the only time anyone can read it.
 */
export function CodeReveal({ issued, onClose }: { issued: IssuedCode | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  if (!issued) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(issued.code); setCopied(true); } catch { setCopied(false); }
  };
  return (
    <Dialog open onClose={() => { setCopied(false); onClose(); }} title={issued.purpose === 'recovery' ? 'Recovery code' : 'Activation code'}
      footer={<button type="button" className="btn-primary" onClick={() => { setCopied(false); onClose(); }}>I have given the code to {issued.who}</button>}>
      <div className="space-y-4">
        <p className="text-sm text-navy-700">Give this code to <b>{issued.who}</b> in person or to their verified guardian. They open the sign-in page, choose <b>Activate your account</b>, and enter:</p>
        <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-navy-500">Sign-in</dt><dd className="font-medium text-navy-900 break-all">{issued.identifier}</dd>
          <dt className="text-navy-500">Code</dt>
          <dd className="flex items-center gap-2">
            <span className="font-mono text-xl tracking-widest text-navy-900" data-testid="issued-code"><KeyRound className="inline w-4 h-4 mr-1" />{issued.code}</span>
            <button type="button" className="btn-ghost text-xs" onClick={copy}><Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy'}</button>
          </dd>
          <dt className="text-navy-500">Expires</dt><dd className="text-navy-800">{fmtDateTime(issued.expiresAt)}</dd>
        </dl>
        <Notice tone="warning">This code is shown only once and works only once. If it is lost, issue a new one; any earlier code stops working.</Notice>
      </div>
    </Dialog>
  );
}
