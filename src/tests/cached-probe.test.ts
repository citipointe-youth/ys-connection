import { describe, it, expect } from 'vitest';
import { cachedProbe } from '../utils/cached-probe';

describe('cachedProbe', () => {
  it('calls the probe at most once per 30 s', async () => {
    let calls = 0; let t = 0;
    const p = cachedProbe(async () => { calls++; return 'ok' as const; }, 30_000, () => t);
    await p(); await p(); t = 29_999; await p();
    expect(calls).toBe(1);
    t = 30_001; await p();
    expect(calls).toBe(2);
  });
  it('shares one in-flight call', async () => {
    let calls = 0;
    const p = cachedProbe(async () => { calls++; await new Promise((r) => setTimeout(r, 5)); return 1; }, 30_000);
    await Promise.all([p(), p(), p()]);
    expect(calls).toBe(1);
  });
  it('W0-2-04: a refused value is cached for its own short ttl (5 s), not 30 s and not 0', async () => {
    let calls = 0; let t = 0;
    const vals = [{ db: 'down' }, { db: 'ok' }];
    const p = cachedProbe(async () => vals[calls++]!, 30_000, () => t, (v) => (v.db === 'ok' ? 30_000 : 5_000));
    expect((await p()).db).toBe('down');
    t = 4_999; expect((await p()).db).toBe('down');
    expect(calls).toBe(1);
    t = 5_000; expect((await p()).db).toBe('ok');
    expect(calls).toBe(2);
  });
});
