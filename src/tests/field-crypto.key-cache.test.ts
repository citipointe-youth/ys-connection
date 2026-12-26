// Perf round item 1: the key is prepared once per env value (Node checks a raw Buffer key on every call, ~75 us each).
import { describe, it, expect, vi, afterEach } from 'vitest';

const h = vi.hoisted(() => ({ prepared: 0, keyTypes: [] as string[] }));
vi.mock('node:crypto', async (orig) => {
  const real = await orig<typeof import('node:crypto')>();
  const spy = (fn: (...a: any[]) => any) => (...a: any[]) => { h.keyTypes.push(a[1]?.type ?? 'raw'); return fn(...a); };
  return { ...real,
    createSecretKey: (k: Buffer) => { h.prepared++; return real.createSecretKey(k); },
    createCipheriv: spy(real.createCipheriv), createDecipheriv: spy(real.createDecipheriv) };
});

// vi.mock is hoisted above this import
import { encryptField, decryptField } from '../utils/field-crypto';

const env = process.env;
const set = (key: string, id: string, prev?: string, prevId?: string) => {
  env['FIELD_ENCRYPTION_KEY'] = key; env['FIELD_ENCRYPTION_KEY_ID'] = id;
  if (prev) { env['FIELD_ENCRYPTION_KEY_PREV'] = prev; env['FIELD_ENCRYPTION_KEY_PREV_ID'] = prevId!; }
  else { delete env['FIELD_ENCRYPTION_KEY_PREV']; delete env['FIELD_ENCRYPTION_KEY_PREV_ID']; }
};
const b64 = (n: number) => Buffer.alloc(32, n).toString('base64');

afterEach(() => { set(b64(1), 'k1'); });

describe('field-crypto key cache', () => {
  it('prepares each env value once and hands the cipher the prepared key', () => {
    set(b64(11), 'k1');
    for (let i = 0; i < 5; i++) expect(decryptField(encryptField('x', 'a'), 'a')).toBe('x');
    expect(h.prepared).toBe(1);
    expect(new Set(h.keyTypes)).toEqual(new Set(['secret']));
  });

  it('follows a rotation and a changed value under the same key id', () => {
    set(b64(12), 'k1');
    const old = encryptField('x', 'a');
    set(b64(13), 'k2', b64(12), 'k1');
    expect(decryptField(old, 'a')).toBe('x');
    expect(encryptField('y', 'a').startsWith('v1.k2.')).toBe(true);
    set(b64(14), 'k1'); // same id, different value: the cached key of the old value must not be used
    expect(() => decryptField(old, 'a')).toThrow();
  });

  it('still rejects a key of the wrong length', () => {
    set(Buffer.alloc(16).toString('base64'), 'k1');
    expect(() => encryptField('x', 'a')).toThrow(/must decode to 32 bytes/);
    expect(() => encryptField('x', 'a')).toThrow(/must decode to 32 bytes/);
  });
});
