import { createCipheriv, createDecipheriv, createSecretKey, randomBytes, type KeyObject } from 'node:crypto';

// Self-describing envelope: "v1.<keyId>.<iv>.<tag>.<ct>" (each part base64url, unpadded).
// The "v1." prefix is the "is this already encrypted?" test — it keeps the backfill
// idempotent and lets reads tolerate a table that is any mix of plaintext + ciphertext.
const VERSION = 'v1';
const IV_LEN = 12; // 96-bit GCM nonce (standard, most efficient)
const KEY_LEN = 32; // AES-256

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s: string): Buffer {
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

// Each key is prepared once per env value: given a raw Buffer, Node 24 spends most of a short decrypt re-checking the key.
// Cached by the value itself, so a changed or rotated key is picked up on the next call. Never log the value.
const prepared = new Map<string, KeyObject>();

function decodeKey(b64: string, id: string): KeyObject {
  let ready = prepared.get(b64);
  if (!ready) {
    const key = Buffer.from(b64, 'base64');
    if (key.length !== KEY_LEN) {
      throw new Error(`FIELD_ENCRYPTION key '${id}' must decode to ${KEY_LEN} bytes; got ${key.length}`);
    }
    prepared.set(b64, (ready = createSecretKey(key)));
  }
  return ready;
}

/** Pure check for the setup checklist: FIELD_ENCRYPTION_KEY is base64 that decodes to 32 bytes. Never throws. */
export function isEncryptionKeyValid(env: Record<string, string | undefined> = process.env): boolean {
  const v = env['FIELD_ENCRYPTION_KEY'];
  if (!v || !/^[A-Za-z0-9+/]+={0,2}$/.test(v.trim())) return false;
  try { return Buffer.from(v.trim(), 'base64').length === KEY_LEN; } catch { return false; }
}

function activeKeyId(): string {
  return process.env['FIELD_ENCRYPTION_KEY_ID'] || 'k1';
}

/** Build the id→key map fresh from the environment on each call (cheap; keeps tests trivial). */
function keyMap(): Map<string, KeyObject> {
  const m = new Map<string, KeyObject>();
  const active = process.env['FIELD_ENCRYPTION_KEY'];
  if (active) m.set(activeKeyId(), decodeKey(active, activeKeyId()));
  const prev = process.env['FIELD_ENCRYPTION_KEY_PREV'];
  if (prev) {
    const prevId = process.env['FIELD_ENCRYPTION_KEY_PREV_ID'] || 'k0';
    m.set(prevId, decodeKey(prev, prevId));
  }
  if (m.size === 0) {
    throw new Error('FIELD_ENCRYPTION_KEY is required to encrypt/decrypt sensitive fields');
  }
  return m;
}

export function isEncrypted(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(VERSION + '.');
}

export function encryptField(plaintext: string, aad: string): string {
  const id = activeKeyId();
  const key = keyMap().get(id);
  if (!key) throw new Error(`field-crypto: no active key for id '${id}'`);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, id, b64url(iv), b64url(tag), b64url(ct)].join('.');
}

export function decryptField(envelope: string, aad: string): string {
  const parts = envelope.split('.');
  if (parts.length !== 5 || parts[0] !== VERSION) {
    throw new Error('field-crypto: malformed ciphertext envelope');
  }
  const id = parts[1]!;
  const key = keyMap().get(id);
  if (!key) throw new Error(`field-crypto: no key for id '${id}'`);
  const decipher = createDecipheriv('aes-256-gcm', key, fromB64url(parts[2]!));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(fromB64url(parts[3]!));
  return Buffer.concat([decipher.update(fromB64url(parts[4]!)), decipher.final()]).toString('utf8');
}

/** Encrypt a nullable scalar. null/undefined/'' → null (never stored as ciphertext). */
export function maybeEncrypt(value: string | null | undefined, aad: string): string | null {
  if (value == null || value === '') return null;
  return encryptField(value, aad);
}

/** Decrypt a value that may be ciphertext, legacy plaintext, or null. */
export function maybeDecrypt(value: string | null | undefined, aad: string): string | null {
  if (value == null) return null;
  if (!isEncrypted(value)) return value; // legacy plaintext passthrough (rollout tolerance)
  return decryptField(value, aad);
}
