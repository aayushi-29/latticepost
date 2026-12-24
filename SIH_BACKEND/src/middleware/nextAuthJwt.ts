import crypto from 'crypto';
import { jwtDecrypt } from 'jose';

/**
 * Decode a NextAuth v4 session token (an encrypted JWT, "dir" + A256GCM) with the shared
 * NEXTAUTH_SECRET, the same way next-auth/jwt `decode` does. The original middleware tried
 * jwt.verify() on it, which always fails for an encrypted token, and then fell back to asking
 * the frontend's public /api/auth/session, which forced the Google refresh token to be exposed
 * to browser JavaScript.
 */
export async function decodeNextAuthToken(token: string, secret = process.env.NEXTAUTH_SECRET): Promise<Record<string, any> | null> {
  if (!token || !secret || token.split('.').length !== 5) return null;
  const key = new Uint8Array(crypto.hkdfSync('sha256', secret, '', 'NextAuth.js Generated Encryption Key', 32));
  try {
    const { payload } = await jwtDecrypt(token, key, { clockTolerance: 15 });
    return payload as Record<string, any>;
  } catch {
    return null;
  }
}
