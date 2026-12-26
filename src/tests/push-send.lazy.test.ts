// Perf round item 3: web-push is loaded by the first send, not by every cold start.
import { describe, it, expect, vi } from 'vitest';

const h = vi.hoisted(() => ({ loaded: 0, sent: [] as unknown[][] }));
vi.mock('web-push', () => { h.loaded++; return { default: { sendNotification: async (...a: unknown[]) => { h.sent.push(a); } } }; });

import { webPushSender } from '../services/push-send';

describe('webPushSender', () => {
  it('loads web-push only when a push is sent, with the same options', async () => {
    expect(h.loaded).toBe(0);
    const sub = { endpoint: 'https://push.example.com/1', keys: { p256dh: 'p', auth: 'a' } };
    const vapid = { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:x@example.com' };
    await webPushSender(sub, '{}', vapid);
    await webPushSender(sub, '{}', vapid);
    expect(h.loaded).toBe(1);
    expect(h.sent).toEqual([[sub, '{}', { vapidDetails: vapid, TTL: 3600, timeout: 5000 }], [sub, '{}', { vapidDetails: vapid, TTL: 3600, timeout: 5000 }]]);
  });
});
