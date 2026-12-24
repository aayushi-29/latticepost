import { fingerprint, verifyBundle, type PublicBundle } from './identity.js';
import { KeyChangedError } from './errors.js';
import { normEmail } from './encoding.js';

export interface PinRecord { fingerprint: string; bundle: PublicBundle; firstSeen: number; verified: boolean }
export interface PinStorage {
  get(email: string): PinRecord | undefined | Promise<PinRecord | undefined>;
  set(email: string, rec: PinRecord): void | Promise<void>;
}

export class MemoryPinStorage implements PinStorage {
  private m = new Map<string, PinRecord>();
  get(e: string) { return this.m.get(e); }
  set(e: string, r: PinRecord) { this.m.set(e, r); }
}

/**
 * Trust-on-first-use key pinning. The first key seen for an address is pinned; a
 * different identity key later raises KeyChangedError instead of being used silently
 * (which is how a malicious or compromised key server would mount a MITM).
 * New prekeys signed by the *same* identity are accepted automatically.
 */
export class TofuDirectory {
  constructor(private store: PinStorage = new MemoryPinStorage()) {}

  async pin(untrusted: unknown, opts: { acceptChange?: boolean; now?: number } = {}): Promise<PinRecord> {
    const bundle = verifyBundle(untrusted);
    const email = normEmail(bundle.email);
    const fp = fingerprint(bundle);
    const prev = await this.store.get(email);
    if (prev && prev.fingerprint !== fp && !opts.acceptChange) throw new KeyChangedError(email, prev.fingerprint, fp);
    const rec: PinRecord = prev && prev.fingerprint === fp
      ? { ...prev, bundle }
      : { fingerprint: fp, bundle, firstSeen: opts.now ?? Date.now(), verified: false };
    await this.store.set(email, rec);
    return rec;
  }

  async get(email: string) { return this.store.get(normEmail(email)); }

  /** Call after the user compared safety numbers out-of-band. */
  async markVerified(email: string, fp: string) {
    const rec = await this.store.get(normEmail(email));
    if (!rec || rec.fingerprint !== fp) throw new KeyChangedError(normEmail(email), rec?.fingerprint ?? 'none', fp);
    await this.store.set(normEmail(email), { ...rec, verified: true });
  }
}
