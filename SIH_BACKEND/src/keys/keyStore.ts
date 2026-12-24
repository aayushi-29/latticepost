import mongoose, { Schema } from 'mongoose';

/** Public-key directory storage. Only public bundles are stored; private keys never reach the server. */
export interface StoredBundle { email: string; fingerprint: string; bundle: unknown; updatedAt: Date }
export interface KeyStore {
  get(email: string): Promise<StoredBundle | null>;
  put(rec: StoredBundle): Promise<void>;
}

export class MemoryKeyStore implements KeyStore {
  private m = new Map<string, StoredBundle>();
  async get(email: string) { return this.m.get(email) ?? null; }
  async put(rec: StoredBundle) { this.m.set(rec.email, rec); }
}

const PublicKeySchema = new Schema<StoredBundle>({
  email: { type: String, required: true, unique: true, index: true },
  fingerprint: { type: String, required: true },
  bundle: { type: Schema.Types.Mixed, required: true },
  updatedAt: { type: Date, required: true },
});
const PublicKeyModel = mongoose.models.PublicKeyBundle || mongoose.model<StoredBundle>('PublicKeyBundle', PublicKeySchema);

export class MongoKeyStore implements KeyStore {
  async get(email: string) {
    const d: any = await PublicKeyModel.findOne({ email }).lean();
    return d ? { email: d.email, fingerprint: d.fingerprint, bundle: d.bundle, updatedAt: d.updatedAt } : null;
  }
  async put(rec: StoredBundle) {
    await PublicKeyModel.updateOne({ email: rec.email }, { $set: rec }, { upsert: true });
  }
}
