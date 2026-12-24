export { FormatError } from './encoding.js';
export class UnsupportedSuiteError extends Error { constructor(m: string) { super(m); this.name = 'UnsupportedSuiteError'; } }
export class SignatureError extends Error { constructor(m: string) { super(m); this.name = 'SignatureError'; } }
export class SenderKeyMismatchError extends Error { constructor(m: string) { super(m); this.name = 'SenderKeyMismatchError'; } }
export class NotARecipientError extends Error { constructor(m: string) { super(m); this.name = 'NotARecipientError'; } }
export class PrekeyUnavailableError extends Error { constructor(m: string) { super(m); this.name = 'PrekeyUnavailableError'; } }
export class DecryptionError extends Error { constructor(m: string) { super(m); this.name = 'DecryptionError'; } }
export class KeyChangedError extends Error {
  constructor(public email: string, public pinnedFingerprint: string, public newFingerprint: string) {
    super(`Key for ${email} changed from ${pinnedFingerprint} to ${newFingerprint}; verify the safety number before trusting it`);
    this.name = 'KeyChangedError';
  }
}
export class ReplayError extends Error { constructor(m: string) { super(m); this.name = 'ReplayError'; } }
export class BadPassphraseError extends Error { constructor(m = 'wrong passphrase or corrupted key file') { super(m); this.name = 'BadPassphraseError'; } }
