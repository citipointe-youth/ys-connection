// B3 (11 Dec 2026): parent texts are held 21:30 to 07:00 site time at the claim: left queued, leased from 07:00, never dropped.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSyncService } from '../services/sync.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemorySettingsRepository, InMemoryStudentRepository, InMemoryUserRepository } from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { dedupeKey } from '../services/link-rules';

const CLAIM = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'elvanto-link', 'claim-request.json'), 'utf8'));
const CAPS = { ...CLAIM.capabilities, intakeSave: 'live', intakeText: 'live' };
const ROW = '5b000000-0000-4000-8000-000000000001', DATE = '2026-12-11';
const BRISBANE = (hhmm: string, ymd = DATE) => new Date(`${ymd}T${hhmm}:00+10:00`);

async function setup(start: Date) {
  const clock = { now: start };
  const link = new InMemoryLinkRepository({ now: () => clock.now });
  const settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository(), users = new InMemoryUserRepository();
  for (const r of [settings, students, users]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, intakeAdmin: 'on' } } } as never);
  const sync = makeSyncService({ link, settings, students, users, now: () => clock.now, errorLog: { record: vi.fn(async () => {}) } });
  const queue = async (type: 'intakeSave' | 'intakeText') => {
    const payload = type === 'intakeSave' ? { date: DATE, row: ROW, confirmed: ['a'], one: false } : { date: DATE, row: ROW, key: 'complete:parent:1' };
    return (await link.insertAction({ id: crypto.randomUUID(), type, payload, note: null, dedupeKey: dedupeKey(type, payload), serviceDate: DATE,
      studentId: null, personId: null, createdBy: 'u', leaderId: null, leaderName: null } as never)).id;
  };
  const claim = async (o: Record<string, unknown> = {}) => (await sync.claim({ ...CLAIM, linkRev: 28, capabilities: CAPS, max: 6, ...o })).rows.map((r: any) => r.type as string);
  return { clock, link, queue, claim };
}

describe('B3: claim holds intakeText in quiet hours', () => {
  it('21:40: the save is leased, the text is not; the capabilities row still says live and a new text is accepted into the queue', async () => {
    const h = await setup(BRISBANE('21:40'));
    const s = await h.queue('intakeSave'), t = await h.queue('intakeText');
    expect(await h.claim()).toEqual(['intakeSave']);
    expect((await h.link.getAction(t))!.status).toBe('pending');
    expect((await h.link.getAction(s))!.status).toBe('claimed');
    expect((await h.link.listConsoles())[0]!.capabilities.intakeText).toBe('live'); // not turned off: a night-time tap queues
    h.clock.now = BRISBANE('21:45');
    const t2 = await h.link.insertAction({ id: crypto.randomUUID(), type: 'intakeText', payload: { date: DATE, row: 'x', key: 'complete:parent:2' }, note: null,
      dedupeKey: 'it:late', serviceDate: DATE, studentId: null, personId: null, createdBy: 'u', leaderId: null, leaderName: null } as never);
    expect((await h.link.getAction(t2.id))!.status).toBe('pending');
  });
  it('06:59 still held; 07:00 leases it (never dropped)', async () => {
    const h = await setup(BRISBANE('23:00', '2026-12-10'));
    const t = await h.queue('intakeText');
    expect(await h.claim()).toEqual([]);
    h.clock.now = BRISBANE('06:59');
    expect(await h.claim()).toEqual([]);
    expect((await h.link.getAction(t))!.status).toBe('pending');
    h.clock.now = BRISBANE('07:00');
    expect(await h.claim()).toEqual(['intakeText']);
  });
  it('an own claimed text is not re-handed during the hold, and is after it', async () => {
    const h = await setup(BRISBANE('21:00'));
    await h.queue('intakeText');
    expect(await h.claim()).toEqual(['intakeText']);
    h.clock.now = BRISBANE('22:00');
    expect(await h.claim()).toEqual([]);
    h.clock.now = BRISBANE('07:30', '2026-12-12');
    expect(await h.claim()).toEqual(['intakeText']);
  });
});
