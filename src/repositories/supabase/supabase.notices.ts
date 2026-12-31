import type { OnceKind } from '../../services/alert-run.service';
import type { SqlClient } from './client';
import { toIso } from './client';
import type { INoticeRepository, INoticePushRepository, IAlertSendRepository } from '../interfaces/entity-repositories';
import type { Notice, NoticePushSub, NoticeQuad, NoticeKind } from '../../core/entities/notice';

function toNotice(row: Record<string, unknown>): Notice {
  return {
    id: row['id'] as string,
    title: row['title'] as string,
    body: row['body'] as string,
    recipients: (row['recipients'] as NoticeQuad[]) ?? [],
    senderId: row['sender_id'] as string,
    senderName: (row['sender_name'] as string | null) ?? '',
    createdAt: toIso(row['created_at']),
    kind: ((row['kind'] as NoticeKind | null) ?? 'notice'),
    toLeaderId: (row['to_leader_id'] as string | null) ?? null,
    toUserId: (row['to_user_id'] as string | null) ?? null,
    key: (row['key'] as string | null) ?? null,
    ref: (row['ref'] as string | null) ?? null,
  };
}

export class SupabaseNoticeRepository implements INoticeRepository {
  constructor(private sql: SqlClient) {}
  async init(): Promise<void> { /* table created by migration 0028 */ }

  async findAll(): Promise<Notice[]> {
    return (await this.sql`select * from notices order by created_at desc`).map(toNotice);
  }
  async findSince(iso: string): Promise<Notice[]> {
    return (await this.sql`select * from notices where created_at >= ${iso} order by created_at desc`).map(toNotice);
  }
  async findById(id: string): Promise<Notice | null> {
    const rows = await this.sql`select * from notices where id = ${id}`;
    return rows[0] ? toNotice(rows[0]) : null;
  }
  async save(n: Notice): Promise<Notice> {
    const rows = await this.sql`
      insert into notices (id, title, body, recipients, sender_id, sender_name, created_at, kind, to_leader_id, to_user_id, key, ref)
      values (${n.id}, ${n.title}, ${n.body}, ${n.recipients as unknown as string[]}, ${n.senderId}, ${n.senderName}, ${n.createdAt},
        ${n.kind ?? 'notice'}, ${n.toLeaderId ?? null}, ${n.toUserId ?? null}, ${n.key ?? null}, ${n.ref ?? null})
      on conflict (id) do update set title = excluded.title, body = excluded.body, recipients = excluded.recipients
      returning *`;
    return toNotice(rows[0]!);
  }
  async add(n: Notice): Promise<boolean> {
    const rows = await this.sql`
      insert into notices (id, title, body, recipients, sender_id, sender_name, created_at, kind, to_leader_id, to_user_id, key, ref)
      values (${n.id}, ${n.title}, ${n.body}, ${n.recipients as unknown as string[]}, ${n.senderId}, ${n.senderName}, ${n.createdAt},
        ${n.kind}, ${n.toLeaderId}, ${n.toUserId}, ${n.key}, ${n.ref})
      on conflict do nothing
      returning id`;
    return rows.length > 0;
  }
  async updateByRef(ref: string, kinds: NoticeKind[], patch: { title: string; body: string; recipients?: NoticeQuad[] }): Promise<number> {
    const rows = await this.sql`update notices set title = ${patch.title}, body = ${patch.body},
        recipients = coalesce(${(patch.recipients ?? null) as unknown as string[]}::text[], recipients)
      where ref = ${ref} and kind = any(${kinds as unknown as string[]}) returning id`;
    return rows.length;
  }
  async deleteByRef(ref: string, kinds: NoticeKind[]): Promise<number> {
    return (await this.sql`delete from notices where ref = ${ref} and kind = any(${kinds as unknown as string[]}) returning id`).length;
  }
  async deleteBefore(iso: string): Promise<number> {
    return (await this.sql`delete from notices where created_at < ${iso} returning id`).length;
  }
  async deleteForUser(userId: string): Promise<number> {
    return (await this.sql`delete from notices where to_user_id = ${userId} returning id`).length;
  }
  async delete(id: string): Promise<boolean> {
    return (await this.sql`delete from notices where id = ${id} returning id`).length > 0;
  }
}

function toSub(row: Record<string, unknown>): NoticePushSub {
  return {
    id: row['id'] as string,
    userId: row['user_id'] as string,
    endpoint: row['endpoint'] as string,
    p256dh: row['p256dh'] as string,
    auth: row['auth'] as string,
    createdAt: toIso(row['created_at']),
    leaderId: (row['leader_id'] as string | null) ?? null,
    bdayOn: row['bday_on'] as boolean,
    lgremOn: row['lgrem_on'] as boolean,
    phoneId: (row['phone_id'] as string | null) ?? null,
  };
}

export class SupabaseNoticePushRepository implements INoticePushRepository {
  constructor(private sql: SqlClient) {}
  async init(): Promise<void> { /* table created by migration 0029 */ }

  async findAll(): Promise<NoticePushSub[]> {
    return (await this.sql`select * from notice_push_subscriptions`).map(toSub);
  }
  async findById(id: string): Promise<NoticePushSub | null> {
    const rows = await this.sql`select * from notice_push_subscriptions where id = ${id}`;
    return rows[0] ? toSub(rows[0]) : null;
  }
  async save(s: NoticePushSub): Promise<NoticePushSub> {
    const rows = await this.sql`
      insert into notice_push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at, leader_id, bday_on, lgrem_on, phone_id)
      values (${s.id}, ${s.userId}, ${s.endpoint}, ${s.p256dh}, ${s.auth}, ${s.createdAt}, ${s.leaderId}, ${s.bdayOn}, ${s.lgremOn}, ${s.phoneId ?? null})
      on conflict (id) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
        leader_id = excluded.leader_id, bday_on = excluded.bday_on, lgrem_on = excluded.lgrem_on, phone_id = excluded.phone_id
      returning *`;
    return toSub(rows[0]!);
  }
  async delete(id: string): Promise<boolean> {
    return (await this.sql`delete from notice_push_subscriptions where id = ${id} returning id`).length > 0;
  }
  async deleteForUser(userId: string): Promise<void> { await this.sql`delete from notice_push_subscriptions where user_id = ${userId}`; }
  /** A null phone_id is never <> anything, so unlinked rows stay. */
  async deleteForOtherPhones(userId: string, phoneId: string): Promise<void> {
    await this.sql`delete from notice_push_subscriptions where user_id = ${userId} and phone_id <> ${phoneId}`;
  }
}

/** Alert ledger (migration 0056). claim = insert before sending; true only for the caller that inserted the row. */
export class SupabaseAlertSendRepository implements IAlertSendRepository {
  constructor(private sql: SqlClient) {}
  async claim(kind: 'bday' | 'lgrem' | 'dnc' | 'newp_assign', key: string, leaderId: string): Promise<boolean> {
    const rows = await this.sql`
      insert into alert_sends (kind, key, leader_id) values (${kind}, ${key}, ${leaderId})
      on conflict do nothing returning leader_id`;
    return rows.length > 0;
  }
  async claimOnce(kind: OnceKind, key: string): Promise<boolean> {
    const rows = await this.sql`
      insert into prompt_sends (kind, key) values (${kind}, ${key})
      on conflict do nothing returning key`;
    return rows.length > 0;
  }
  async releaseOnce(kind: OnceKind, key: string): Promise<void> {
    await this.sql`delete from prompt_sends where kind = ${kind} and key = ${key}`;
  }
  async prune(before: Date): Promise<void> {
    await this.sql`delete from alert_sends where sent_at < ${before.toISOString()}`;
    await this.sql`delete from prompt_sends where sent_at < ${before.toISOString()}`;
  }
}
