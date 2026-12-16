// CI-7: the door login's /link/checkin and /link/actions carry no sensitive data and only tonight. CI-9 below.
import { describe, it, expect } from 'vitest';
import { door, actor, linkWorld, checkInItem, oneItem, ID, LAST_WEEK, TODAY, u, nid, NOW } from './helpers/checkin-link';

const NOW_ISO = NOW.toISOString();

const SECRET = ['0400000001', '0400000002', 'SECRET-NOTE', 'Sample Group', 'Cody', 'Codeman', 'Parent Pat', 'health-peanut'];

/** The world plus every kind of sensitive value the door login must never see. */
async function seeded() {
  const w = await linkWorld();
  const meta = { takenAt: '2026-10-16T08:00:00.000Z', consoleId: u(601) };
  await w.link.replaceMirror('groups', [{ groupId: u(701), name: 'Sample Group', grade: 9, gender: 'female', meets: 'Tue', members: [{ personId: ID.pAmy, name: 'Amy Sample', leader: false },
    { personId: ID.pCody, name: 'Cody Codeman', leader: true }], thisWeek: 'none', lastReport: null, history: [] }] as never, meta);
  await w.link.replaceMirror('flows', [{ rowId: u(711), flowId: u(712), flowName: 'health-peanut', stepId: u(713), stepName: 'Parent Pat call', stepOrder: 1, personId: ID.pAmy,
    name: 'Amy Sample', due: null, assignedTo: 'Admin' }] as never, meta);
  // another login's lifegroup action with a private note, tonight
  await w.link.insertAction({ id: nid(), type: 'submitReport', payload: { groupId: u(701) }, note: 'SECRET-NOTE', dedupeKey: 'k-note', serviceDate: TODAY,
    studentId: null, personId: null, createdBy: ID.leader, leaderId: ID.lCody, leaderName: 'Cody Codeman' } as never);
  // last week's door check-in by this very login, and one tonight by it
  await w.link.insertAction({ id: nid(), type: 'checkIn', payload: { serviceTimeId: ID.stLast, serviceId: ID.svLast, personId: ID.pBen }, note: null, dedupeKey: 'k-old',
    serviceDate: LAST_WEEK, studentId: null, personId: ID.pBen, createdBy: ID.door, leaderId: null, leaderName: 'Old Door Name' } as never);
  return w;
}
const json = (x: unknown) => JSON.stringify(x);

describe('CI-7 /link/checkin for the checkin role', () => {
  it('leaders[] carry name and in-or-not only, no leader people, students carry name, grade, gender and checked-in status only', async () => {
    const w = await seeded();
    const { leaders, ...v } = await w.svc.checkin(door(), ID.stTonight); // Student leader round (2026-12): the door sees leader names, nothing else of them
    expect(leaders).toEqual([{ leaderId: ID.lCody, name: 'Cody Codeman', personId: ID.pCody, checkedIn: false, action: null, mine: false }]);
    expect(v.people!.every((p) => p.leader === false)).toBe(true);
    expect(v.people!.map((p) => p.name).sort()).toEqual(['Amy Sample', 'Ben Dummyton', 'Dummyton K']);
    for (const p of v.people!) expect(Object.keys(p).sort()).toEqual(['action', 'checkedIn', 'gender', 'grade', 'leader', 'mine', 'name', 'personId']);
    for (const s of SECRET) expect(json(v), s).not.toContain(s);
    // the control: a leader login does get the leader rows
    const l = await w.svc.checkin(actor(ID.leader, 'leader', { leaderId: ID.lCody }), ID.stTonight);
    expect(l.leaders!.length).toBeGreaterThan(0);
  });
  it('a checked-in leader pushed by name alone (no roster row) is left out too', async () => {
    const w = await seeded();
    const meta = { takenAt: '2026-10-16T08:30:00.000Z', consoleId: u(601) };
    await w.link.replaceMirror('services', [
      { serviceTimeId: ID.stTonight, serviceId: ID.svTonight, name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z', ymd: TODAY, rooms: [{ id: ID.room, name: 'Leaders Room' }],
        checkedIn: [{ personId: u(999), roomId: ID.room, firstName: 'Lena', lastName: 'Leaderton' }] }] as never, meta);
    const v = await w.svc.checkin(door(), ID.stTonight);
    expect(json(v)).not.toContain('Leaderton');
  });
  it('a checked-in adult (a roster "other", pushed by name) is left out for the door login, kept for a leader login', async () => {
    const w = await seeded();
    const meta = { takenAt: '2026-10-16T08:30:00.000Z', consoleId: u(601) };
    const pAdult = u(998);
    await w.link.replaceMirror('roster', [{ personId: pAdult, firstName: 'Pat', lastName: 'Parentson', gender: null, grade: null, kind: 'other' }] as never, meta);
    await w.link.replaceMirror('services', [
      { serviceTimeId: ID.stTonight, serviceId: ID.svTonight, name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z', ymd: TODAY, rooms: [{ id: ID.room, name: 'Youth Program' }],
        checkedIn: [{ personId: pAdult, roomId: ID.room, firstName: 'Pat', lastName: 'Parentson' }] }] as never, meta);
    expect(json(await w.svc.checkin(door(), ID.stTonight))).not.toContain('Parentson');
    expect(json(await w.svc.checkin(actor(ID.leader, 'leader', { leaderId: ID.lCody }), ID.stTonight))).toContain('Parentson');
  });
  it("services are tonight's only; last week's id is 403 and its check-in never appears; an unknown id is 403 too", async () => {
    const w = await seeded();
    const v = await w.svc.checkin(door());
    expect(v.services.map((s) => s.ymd)).toEqual([TODAY]);
    expect(v.defaultServiceTimeId).toBe(ID.stTonight);
    await expect(w.svc.checkin(door(), ID.stLast)).rejects.toMatchObject({ statusCode: 403 });
    await expect(w.svc.checkin(door(), u(12345))).rejects.toMatchObject({ statusCode: 403 });
    // a leader login still sees the past week (unchanged)
    expect((await w.svc.checkin(actor(ID.leader, 'leader', { leaderId: ID.lCody }))).services.map((s) => s.ymd).sort()).toEqual([LAST_WEEK, TODAY]);
  });
  it("a door check-in for last week's service is refused too (writes are tonight only)", async () => {
    const w = await seeded();
    const item = checkInItem(ID.pAmy, ID.stLast, ID.svLast);
    expect(await oneItem(w.svc, door(), item)).toMatchObject({ outcome: 'refused' });
    expect(await w.link.listActions({ ids: [item.id] })).toEqual([]);
    expect(await oneItem(w.svc, actor(ID.leader, 'leader', { leaderId: ID.lCody }), checkInItem(ID.pAmy, ID.stLast, ID.svLast))).toMatchObject({ outcome: 'saved' });
  });
  it("the door search returns through /link/checkin: a search for a leader's name surfaces nothing sensitive", async () => {
    const w = await seeded();
    const r = await oneItem(w.svc, door(), { kind: 'action', id: nid(), type: 'doorSearch', payload: {}, note: 'Codeman', leaderId: null });
    expect(r.code).not.toBe('FORBIDDEN');
    const { leaders: _names, ...v } = await w.svc.checkin(door(), ID.stTonight); // the leaders list names are the accepted exception
    for (const s of SECRET) expect(json(v), s).not.toContain(s);
  });
});

describe('CI-7 /link/actions for the checkin role', () => {
  it("carries no leaderName, no login, and nothing from other nights or other kinds of row's names", async () => {
    const w = await seeded();
    const item = checkInItem(ID.pAmy);
    await oneItem(w.svc, door('Sample T (check-in login)'), item);
    const rows = await w.svc.listActions(door(), { serviceDate: TODAY });
    expect(rows.map((r) => r.id)).toEqual([item.id]);
    for (const r of rows) { expect(r).not.toHaveProperty('leaderName'); expect(r).not.toHaveProperty('login'); }
    for (const s of [...SECRET, 'Sample T', 'Old Door Name']) expect(json(rows), s).not.toContain(s);
    // last week's row, asked for by date or by id, never comes back
    expect(await w.svc.listActions(door(), { serviceDate: LAST_WEEK })).toEqual([]);
    const old = (await w.link.listActions({ serviceDateFrom: LAST_WEEK, serviceDateTo: LAST_WEEK }))[0]!;
    expect(await w.svc.listActions(door(), { ids: old.id })).toEqual([]);
    expect(await w.svc.listActions(door(), { type: 'checkIn' })).toHaveLength(1);
  });
  it('another role keeps leaderName and login', async () => {
    const w = await seeded();
    await oneItem(w.svc, door(), checkInItem(ID.pAmy));
    const rows = await w.svc.listActions(actor(ID.admin, 'admin'), { serviceDate: TODAY });
    expect(rows.every((r) => typeof r.leaderName === 'string' && typeof r.login === 'string')).toBe(true);
  });
});

describe('CI-9 (reversed 2026-12: the door may check a leader in or out); CI-R5 ActionView.at', () => {
  it('checkIn and checkOut for a roster leader id by checkin are accepted, as for a leader login', async () => {
    const w = await seeded();
    const inn = checkInItem(ID.pCody);
    const out = { kind: 'action', id: nid(), type: 'checkOut', payload: { serviceTimeId: ID.stTonight, personId: ID.pCody }, note: null, leaderId: null };
    expect(await oneItem(w.svc, door(), inn)).toMatchObject({ outcome: 'saved' });
    expect(await oneItem(w.svc, door(), out)).toMatchObject({ outcome: 'cancelled' }); // undoes the waiting check-in, as for any login
    expect(await w.link.listActions({ ids: [inn.id] })).toHaveLength(1);
    expect(await oneItem(w.svc, actor(ID.leader, 'leader', { leaderId: ID.lCody }), checkInItem(ID.pCody))).toMatchObject({ outcome: 'saved' });
  });
  it('a leader pushed by name alone from a leaders room can be checked out by the door login, and stays out of people[]', async () => {
    const w = await seeded();
    await w.link.replaceMirror('services', [{ serviceTimeId: ID.stTonight, serviceId: ID.svTonight, name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z', ymd: TODAY,
      rooms: [{ id: ID.room, name: 'Leaders Room' }], checkedIn: [{ personId: u(999), roomId: ID.room, firstName: 'Lena', lastName: 'Leaderton' }] }] as never,
    { takenAt: '2026-10-16T08:30:00.000Z', consoleId: u(601) });
    const out = { kind: 'action', id: nid(), type: 'checkOut', payload: { serviceTimeId: ID.stTonight, personId: u(999) }, note: null, leaderId: null };
    expect(await oneItem(w.svc, door(), out)).toMatchObject({ outcome: 'saved' });
    expect(json((await w.svc.checkin(door(), ID.stTonight)).people)).not.toContain('Leaderton');
  });
  it('firstTimerCheckIn carries no person id (strict payload): a leader id sent with it is refused, nothing stored', async () => {
    const w = await seeded();
    const ft = { kind: 'action', id: nid(), type: 'firstTimerCheckIn', note: null, leaderId: null,
      payload: { serviceTimeId: ID.stTonight, serviceId: ID.svTonight, firstName: 'Dummyton', lastName: 'W', grade: 8, gender: 'male', personId: ID.pCody } };
    expect(await oneItem(w.svc, door(), ft)).toMatchObject({ outcome: 'refused' });
    expect(await w.link.listActions({ ids: [ft.id] })).toEqual([]);
  });
  it('ActionView.at: a new door check-in carries a time; a row without one has no at key', async () => {
    const w = await seeded();
    await oneItem(w.svc, door(), checkInItem(ID.pAmy));
    const v = await w.svc.checkin(door(), ID.stTonight);
    const amy = v.people!.find((p) => p.name === 'Amy Sample')!;
    expect(amy.action!.at).toBe(NOW_ISO);
    expect(v.people!.find((p) => p.name === 'Dummyton K')!.action).toBeNull(); // nothing to time
  });
});
