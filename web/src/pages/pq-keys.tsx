import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import { Shield, KeyRound, Lock, Unlock, RefreshCw, CheckCircle, AlertTriangle } from 'lucide-react';
import {
  hasIdentity, isUnlocked, createIdentity, unlock, lock, mySafetyNumber, fetchAndPin, markVerified, pins, safetyNumber,
} from '@/lib/pqmail/client';

/** Set up, unlock and verify post-quantum end-to-end keys. Private keys never leave this browser. */
export default function PqKeys() {
  const { data: session } = useSession();
  const email = session?.user?.email || '';
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [contact, setContact] = useState('');
  const [, force] = useState(0);
  const refresh = () => force((n) => n + 1);
  useEffect(() => { refresh(); }, [email]);

  const run = async (f: () => Promise<string | void>) => {
    setBusy(true); setMsg(null);
    try { const t = await f(); if (t) setMsg({ ok: true, text: t }); } catch (e: any) { setMsg({ ok: false, text: e?.response?.data?.error || e.message }); }
    finally { setBusy(false); refresh(); }
  };

  if (!email) return <div className="p-8 text-white">Sign in first. <Link className="underline" href="/login">Go to login</Link></div>;
  const have = hasIdentity(email), open = isUnlocked(email);

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100 p-6">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold flex items-center gap-2"><Shield className="w-6 h-6 text-purple-400" /> Post-Quantum Keys</h1>
          <Link href="/dashboard" className="text-sm underline text-gray-300">Back to mail</Link>
        </div>
        <p className="text-sm text-gray-400">
          Hybrid X-Wing (ML-KEM-768 + X25519) for encryption and ML-DSA-65 for signatures. Your private keys are created and
          kept in this browser, sealed with your passphrase. The server only stores your public keys.
        </p>

        <section className="rounded-xl border border-gray-800 p-4 space-y-3">
          <h2 className="font-semibold flex items-center gap-2"><KeyRound className="w-4 h-4" /> Your identity ({email})</h2>
          {have && <p className="text-sm">Safety number: <code className="text-purple-300">{mySafetyNumber(email)}</code></p>}
          {!open && (
            <div className="space-y-2">
              <input type="password" className="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2" placeholder="Passphrase (8+ characters)"
                value={pass} onChange={(e) => setPass(e.target.value)} />
              {!have && <input type="password" className="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2" placeholder="Repeat passphrase"
                value={pass2} onChange={(e) => setPass2(e.target.value)} />}
              <button disabled={busy} className="bg-purple-600 hover:bg-purple-500 disabled:opacity-50 px-4 py-2 rounded flex items-center gap-2"
                onClick={() => run(async () => {
                  if (!have) {
                    if (pass !== pass2) throw new Error('Passphrases do not match');
                    const sn = await createIdentity(email, pass); setPass(''); setPass2('');
                    return `Keys created and published. Your safety number is ${sn}`;
                  }
                  await unlock(email, pass); setPass('');
                  return 'Unlocked for this tab. Prekeys were rotated if they were older than 3 days.';
                })}>
                {have ? <Unlock className="w-4 h-4" /> : <KeyRound className="w-4 h-4" />}{have ? 'Unlock' : 'Create keys'}
              </button>
              <p className="text-xs text-gray-500">There is no recovery: if you forget the passphrase, create new keys and your contacts will see a key-change warning.</p>
            </div>
          )}
          {open && (
            <button className="border border-gray-700 px-4 py-2 rounded flex items-center gap-2" onClick={() => { lock(); refresh(); }}>
              <Lock className="w-4 h-4" /> Lock
            </button>
          )}
        </section>

        <section className="rounded-xl border border-gray-800 p-4 space-y-3">
          <h2 className="font-semibold flex items-center gap-2"><RefreshCw className="w-4 h-4" /> Contacts</h2>
          <div className="flex gap-2">
            <input className="flex-1 bg-gray-900 border border-gray-700 rounded px-3 py-2" placeholder="contact@example.com" value={contact} onChange={(e) => setContact(e.target.value)} />
            <button disabled={busy || !contact} className="bg-gray-800 px-4 py-2 rounded" onClick={() => run(async () => {
              const r = await fetchAndPin(email, contact); setContact('');
              return `Pinned ${r.bundle.email}. Compare this safety number with them in person or by phone: ${safetyNumber(r.fingerprint)}`;
            })}>Look up</button>
          </div>
          <ul className="divide-y divide-gray-800">
            {pins(email).map((p) => (
              <li key={p.bundle.email} className="py-2 text-sm flex items-center justify-between gap-2">
                <div>
                  <div>{p.bundle.email}</div>
                  <code className="text-xs text-gray-400">{safetyNumber(p.fingerprint)}</code>
                </div>
                {p.verified
                  ? <span className="text-green-400 flex items-center gap-1"><CheckCircle className="w-4 h-4" />Verified</span>
                  : <button className="text-xs border border-gray-700 rounded px-2 py-1" onClick={() => run(async () => { await markVerified(email, p.bundle.email, p.fingerprint); return 'Marked as verified'; })}>Mark verified</button>}
              </li>
            ))}
          </ul>
        </section>

        {msg && (
          <div className={`rounded p-3 text-sm flex gap-2 ${msg.ok ? 'bg-green-900/40 text-green-200' : 'bg-red-900/40 text-red-200'}`}>
            {!msg.ok && <AlertTriangle className="w-4 h-4 flex-shrink-0" />}{msg.text}
          </div>
        )}
      </div>
    </div>
  );
}
