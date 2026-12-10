// Leaders Discipleship A3: gift picks in the stored answer and the write schema (spec 4.8, 4.9). Memory repos, fictional names.
import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  InMemoryLeaderRepository, InMemoryUserRepository, InMemoryConnectionRepository, InMemoryStudentRepository,
  InMemorySettingsRepository, InMemoryLifegroupRepository, InMemoryLifegroupWeekRepository, InMemoryServiceSessionRepository,
  InMemoryLifegroupLeaderAttendanceRepository,
} from '../repositories/in-memory/in-memory.repositories';
import { InMemoryIdCheckRepository } from '../repositories/in-memory/id-checks.repository';
import { makeIdCheckService, type IdCheckService } from '../services/id-check.service';
import { MinistryConfigSchema } from '../core/ministry-config';
import { GIFTS } from '../core/spiritual-gifts';
import type { Actor, User } from '../core/entities/user';
import type { Leader } from '../core/entities/leader';
import { errorResponse } from '../api/middleware/error.middleware';

const NOW = new Date('2026-10-30T02:00:00Z');
const T = '2026-01-01T00:00:00.000Z';
const [G1, G2, G3] = GIFTS.map((g) => g.key) as [string, string, string];

let leaders: InMemoryLeaderRepository, users: InMemoryUserRepository, settings: InMemorySettingsRepository;
let repo: InMemoryIdCheckRepository, svc: IdCheckService;
let admin: Actor, ov: Actor, other: Actor, lead: Leader;

const actorOf = (u: User): Actor => ({ id: u.id, role: u.role, displayName: u.displayName, grade: null, quad: u.quad ?? null });
const addUser = (name: string, role: User['role']) => users.save({ id: randomUUID(), displayName: name, email: name.toLowerCase().replace(/ /g, ''), role,
  status: 'active', quad: null, createdAt: T, updatedAt: T } as User);
const ans = (picks?: string[], note = '') => ({ asked: true, note, ...(picks ? { picks } : {}) });
const body = (answers: Record<string, unknown>) => ({ leaderId: lead.id, kind: 'check', heldOn: '2026-10-20', finished: false, content: { answers, nextTime: '' } });
const code = (p: Promise<unknown>) => p.then(() => 'OK', (e) => errorResponse(e).body.code);
async function refusal(answers: Record<string, unknown>) {
  try { await svc.upsert(ov, randomUUID(), body(answers)); return null; } catch (e) { return JSON.stringify(errorResponse(e).body) + String((e as Error).message); }
}

beforeEach(async () => {
  leaders = new InMemoryLeaderRepository(); users = new InMemoryUserRepository(); settings = new InMemorySettingsRepository();
  repo = new InMemoryIdCheckRepository(async (id) => !!(await leaders.findById(id)));
  svc = makeIdCheckService({ repo, leaders, users, connections: new InMemoryConnectionRepository(), students: new InMemoryStudentRepository(), settings, now: () => NOW,
    lifegroupLeaderAttendance: new InMemoryLifegroupLeaderAttendanceRepository(), lifegroups: new InMemoryLifegroupRepository(),
    lifegroupWeeks: new InMemoryLifegroupWeekRepository(), sessions: new InMemoryServiceSessionRepository() });
  admin = actorOf(await addUser('Admin Sample', 'admin'));
  ov = actorOf(await addUser('Ovie Codeman', 'oversight'));
  other = actorOf(await addUser('Ree Dummyton', 'oversight'));
  lead = await leaders.save({ id: randomUUID(), fullName: 'Gina Sample', gender: 'female', grades: [9], active: true, createdByGrade: null, smsTemplate: null, createdAt: T, updatedAt: T } as Leader);
  await settings.updateSettings({ ministryConfig: MinistryConfigSchema.parse({ modules: { idChecks: 'on' } }) });
  await svc.setAccess(admin, { userId: ov.id, leaderIds: [lead.id], on: true });
});

describe('picks in check answers', () => {
  it('accepted on gifts01|02|03 and round-trips; an answer without picks still passes', async () => {
    const id = randomUUID();
    await svc.upsert(ov, id, body({ gifts01: ans([G1]), gifts02: ans([G2]), gifts03: ans([G1, G3]), faith01: ans(undefined, 'x') }));
    const e = (await svc.leader(ov, lead.id)).entries[0]!;
    expect((e.content as { answers: Record<string, { picks?: string[] }> }).answers.gifts03!.picks).toEqual([G1, G3]);
    expect((e.content as { answers: Record<string, { picks?: string[] }> }).answers.faith01!.picks).toBeUndefined();
  });
  it('picks on any other question are refused', async () => {
    expect(await refusal({ faith01: ans([G1]) })).not.toBeNull();
  });
  it('an unknown gift key, a duplicate in one list and a non-string are refused', async () => {
    expect(await refusal({ gifts01: ans(['nonsense']) })).not.toBeNull();
    expect(await refusal({ gifts01: ans([G1, G1]) })).not.toBeNull();
    expect(await refusal({ gifts01: ans([1 as unknown as string]) })).not.toBeNull();
  });
  it('a gift in both primary and secondary is refused with the fixed message and no gift key in the body', async () => {
    const out = await refusal({ gifts01: ans([G1, G2]), gifts02: ans([G2]) });
    expect(out).not.toBeNull();
    expect(out).toContain('Invalid');
    expect(out).not.toContain(G2);
  });
  it('seeking may overlap primary or secondary', async () => {
    expect(await code(svc.upsert(ov, randomUUID(), body({ gifts01: ans([G1]), gifts02: ans([G2]), gifts03: ans([G1, G2]) })))).toBe('OK');
  });
  it('the cap follows the gift list: every gift accepted, one more refused', async () => {
    const all = GIFTS.map((g) => g.key);
    expect(await code(svc.upsert(ov, randomUUID(), body({ gifts03: ans(all) })))).toBe('OK');
    expect(await refusal({ gifts03: ans([...all, G1]) })).not.toBeNull();
  });
  it('a save with picks by a login that is not ticked is 404 like any other', async () => {
    expect(await code(svc.upsert(other, randomUUID(), body({ gifts01: ans([G1]) })))).toBe('NOT_FOUND');
  });
});

// 10 Dec (Thomas): a gift update between checks = a note with gift picks; a check gets a comment per section.
describe('gift update notes and section comments (10 Dec)', () => {
  const note = (content: Record<string, unknown>, heldOn = '2026-10-25') => ({ leaderId: lead.id, kind: 'note', heldOn, finished: false, content });
  it('a note may carry gift picks on the three gift keys only, and the Gifts tab reads the newest check or note', async () => {
    await svc.upsert(ov, randomUUID(), body({ gifts01: ans([G1]) })); // check 2026-10-20
    expect(await code(svc.upsert(ov, randomUUID(), note({ text: 'Moved on', answers: { gifts01: ans([G2]), gifts03: ans([G3]) } })))).toBe('OK');
    const p = (await svc.gifts(ov)).leaders.find((x) => x.leaderId === lead.id)!;
    expect(p).toMatchObject({ primary: [G2], seeking: [G3], checkedOn: '2026-10-25' });
    expect(await code(svc.upsert(ov, randomUUID(), note({ text: '', answers: { faith01: ans(undefined, 'x') } })))).not.toBe('OK');
    expect(await code(svc.upsert(ov, randomUUID(), note({ text: '', answers: { gifts01: ans([G1]), gifts02: ans([G1]) } })))).not.toBe('OK');
    expect(await code(svc.upsert(ov, randomUUID(), note({ text: 'plain' })))).toBe('OK'); // a plain note still passes
  });
  it('a note without picks never hides the check picks', async () => {
    await svc.upsert(ov, randomUUID(), body({ gifts01: ans([G1]) }));
    await svc.upsert(ov, randomUUID(), note({ text: 'just a note' }, '2026-10-28'));
    expect((await svc.gifts(ov)).leaders.find((x) => x.leaderId === lead.id)).toMatchObject({ primary: [G1], checkedOn: '2026-10-20' });
  });
  it('a check takes one comment per known section; an unknown section or an over-long comment is refused', async () => {
    const withSec = (sections: unknown) => ({ ...body({ faith01: ans(undefined, 'x') }), content: { answers: {}, nextTime: '', sections } });
    expect(await code(svc.upsert(ov, randomUUID(), withSec({ faith: 'General word', gifts: 'More' })))).toBe('OK');
    expect(await code(svc.upsert(ov, randomUUID(), withSec({ nope: 'x' })))).not.toBe('OK');
    expect(await code(svc.upsert(ov, randomUUID(), withSec({ faith: 'x'.repeat(4001) })))).not.toBe('OK');
  });
});
