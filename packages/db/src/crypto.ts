// AES-256-GCM for platform_credentials and smartboss_connections (docs/design/11-security.md §2).
// The KEK comes from env (CREDENTIALS_KEK, base64, 32 bytes). Rotation = new key_version + re-encrypt job.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface Sealed {
  ciphertext: Buffer;
  iv: Buffer;
  tag: Buffer;
}

export function loadKek(base64: string): Buffer {
  const key = Buffer.from(base64, 'base64');
  if (key.length !== 32) throw new Error(`CREDENTIALS_KEK must decode to 32 bytes, got ${key.length}`);
  return key;
}

export function seal(plaintext: string, kek: Buffer): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', kek, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { ciphertext, iv, tag: cipher.getAuthTag() };
}

export function open(sealed: Sealed, kek: Buffer): string {
  const decipher = createDecipheriv('aes-256-gcm', kek, sealed.iv);
  decipher.setAuthTag(sealed.tag);
  return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString('utf8');
}

/** Last 4 chars only, for display. Never return the full secret from an API. */
export function maskSecret(value: string): string {
  return value.length <= 4 ? '****' : `****${value.slice(-4)}`;
}
