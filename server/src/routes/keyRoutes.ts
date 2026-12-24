import { Router, RequestHandler } from 'express';
import { normEmail, verifyBundle, fingerprint } from 'pqmail-core';
import type { AuthRequest } from '../middleware/AuthRequest';
import type { KeyStore } from '../keys/keyStore';

/**
 * Public-key directory for post-quantum end-to-end mail.
 *  PUT  /api/keys/me       publish or update your own bundle (prekey rotation)
 *  GET  /api/keys/:email   fetch someone's bundle
 * The server checks signatures so it can't be used to host garbage, but clients must not
 * trust it: they pin keys (TOFU) and compare safety numbers, so a compromised server
 * that swaps a key is detected rather than obeyed.
 */
export function keyRoutes(store: KeyStore, protect: RequestHandler) {
  const r = Router();

  r.put('/me', protect, async (req: AuthRequest, res) => {
    try {
      const me = normEmail(req.user?.email || '');
      if (!me) return res.status(401).json({ error: 'Not authenticated' });
      let bundle;
      try { bundle = verifyBundle(req.body?.bundle); } catch (e: any) { return res.status(400).json({ error: `Invalid key bundle: ${e.message}` }); }
      if (bundle.email !== me) return res.status(403).json({ error: 'You can only publish keys for your own address' });
      const fp = fingerprint(bundle);
      const prev = await store.get(me);
      if (prev && prev.fingerprint !== fp && req.body?.replaceIdentity !== true) {
        return res.status(409).json({ error: 'A different identity key is already published for this address. Send replaceIdentity: true to replace it; your contacts will see a key-change warning.', fingerprint: prev.fingerprint });
      }
      await store.put({ email: me, fingerprint: fp, bundle, updatedAt: new Date() });
      return res.json({ success: true, email: me, fingerprint: fp, prekeys: bundle.prekeys.length });
    } catch (e: any) {
      return res.status(500).json({ error: 'Could not store key bundle' });
    }
  });

  r.get('/:email', protect, async (req, res) => {
    const email = normEmail(String(req.params.email || ''));
    const rec = await store.get(email);
    if (!rec) return res.status(404).json({ error: `No post-quantum key published for ${email}` });
    return res.json({ email, fingerprint: rec.fingerprint, bundle: rec.bundle, updatedAt: rec.updatedAt });
  });

  return r;
}
