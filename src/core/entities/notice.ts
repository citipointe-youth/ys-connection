import { randomUUID } from 'node:crypto';
import type { ID, ISODateString } from '../types/common';

// The four quad logins a notice can be addressed to (users.quad values).
export const NOTICE_QUADS = ['b79', 'g79', 'b1012', 'g1012'] as const;
export type NoticeQuad = (typeof NOTICE_QUADS)[number];

// L1 (F-02, 0063): the in-app feed rides on notices. 'notice' = an admin notice; the rest are system rows.
export const FEED_KINDS = ['dnc', 'dnc_lift', 'newp', 'newp_assign', 'newp_nudge', 'newp_unfinished'] as const; // L5 T2: + newp_unfinished (0065)
export type FeedKind = (typeof FEED_KINDS)[number];
export type NoticeKind = 'notice' | FeedKind;
export const SYSTEM_SENDER = 'system';
/** A ref may list at most this many ids (the bulk cap); a longer list makes a text-only row (ref null). */
export const FEED_REF_MAX_IDS = 50;

export interface Notice {
  id: ID;
  title: string;
  body: string;
  recipients: NoticeQuad[];
  senderId: ID;
  senderName: string;
  createdAt: ISODateString;
  kind: NoticeKind;
  /** At most one of toLeaderId / toUserId; one row per target. */
  toLeaderId: ID | null;
  toUserId: ID | null;
  /** Dedupe: unique with kind + recipient where set. */
  key: string | null;
  /** The student/request id(s) the row is about, comma-joined. */
  ref: string | null;
}

/** A new system feed row. Ids only in `ref`; the title/body are the only words. */
export function feedNotice(p: { kind: FeedKind; toLeaderId?: string; toUserId?: string; key?: string; ref?: string | string[];
  title: string; body: string; recipients?: NoticeQuad[] }, now: Date): Notice {
  if (p.toLeaderId && p.toUserId) throw new Error('feedNotice: one recipient per row');
  const ids = p.ref == null ? null : Array.isArray(p.ref) ? p.ref : [p.ref];
  return {
    id: randomUUID(), title: p.title, body: p.body, recipients: p.recipients ?? [], senderId: SYSTEM_SENDER, senderName: '',
    createdAt: now.toISOString(), kind: p.kind, toLeaderId: p.toLeaderId ?? null, toUserId: p.toUserId ?? null, key: p.key ?? null,
    // review N3: also text-only when the joined ids would not fit the 2000-char column check
    ref: ids && ids.length > 0 && ids.length <= FEED_REF_MAX_IDS && ids.join(',').length <= 2000 ? ids.join(',') : null,
  };
}

/** One device's web-push registration (migration 0029). `id` = hash of the endpoint, so a re-subscribe upserts. */
export interface NoticePushSub {
  id: ID;
  userId: ID;
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: ISODateString;
  /** The device's "I am" leader (null = none picked); migration 0056. */
  leaderId: ID | null;
  /** Per-phone alert prefs (default on). */
  bdayOn: boolean;
  lgremOn: boolean;
  /** The remembered phone it was made on (0080): removing that phone removes this row. */
  phoneId?: ID | null;
}
