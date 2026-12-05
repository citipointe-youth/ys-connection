// L1 T1 (BK-X3, BK-B6): one text schema strips hidden characters and refuses blank names; link names are cleaned, never refused.
import { describe, it, expect, vi } from 'vitest';
import { typedName, stripHidden } from '../core/validation';
import { makeStudentService } from '../services/student.service';
import { makeLeaderService } from '../services/leader.service';
import { makeSyncService } from '../services/sync.service';
import { InMemoryLeaderRepository, InMemorySettingsRepository, InMemoryStudentRepository, InMemoryUserRepository } from '../repositories/in-memory';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { LINK_CONTRACT_VERSION, PUSH_SCHEMAS } from '../core/link-contract';
import type { Actor } from '../core/entities/user';

const ADMIN = { id: 'a-test', role: 'admin', displayName: 'T', grade: null, quad: null, gender: null } as unknown as Actor;

describe('typedName', () => {
  it('strips hidden characters and trims', () => {
    expect(typedName(60).parse('  Sa‮mple  ')).toBe('Sample');
    expect(stripHidden('​Code⁦man ')).toBe('Codeman');
  });
  it('refuses a name that strips to blank', () => {
    const r = typedName(60).safeParse('​  ⁦');
    expect(r.success).toBe(false);
    expect(!r.success && r.error.issues[0]!.message).toBe('Enter a name.');
  });
  it('refuses over-length', () => {
    expect(typedName(5).safeParse('Codeman').success).toBe(false);
  });
});

describe('services use typedName', () => {
  it('student.create refuses a blank first name (ZodError = 400 at the middleware) and saves a cleaned one', async () => {
    const repo = new InMemoryStudentRepository(); await repo.init();
    const svc = makeStudentService(repo);
    await expect(svc.create(ADMIN, { firstName: '   ', lastName: 'Sample', gender: 'male', grade: 8 })).rejects.toThrow('Enter a name.');
    const s = await svc.create(ADMIN, { firstName: 'Dummy‮ton', lastName: 'Sample', gender: 'male', grade: 8 });
    expect(s.firstName).toBe('Dummyton');
  });
  it('leader.create refuses a blank fullName and saves a cleaned one', async () => {
    const repo = new InMemoryLeaderRepository(); await repo.init();
    const svc = makeLeaderService(repo);
    await expect(svc.create(ADMIN, { fullName: '​ ' })).rejects.toThrow('Enter a name.');
    const l = await svc.create(ADMIN, { fullName: 'Dummy‮ton Sample' });
    expect(l.fullName).toBe('Dummyton Sample');
  });
});

describe('link names are cleaned, never refused', () => {
  const CONSOLE = 'c0000000-0000-4000-8000-000000000001';
  const P = 'a0000000-0000-4000-8000-000000000001';
  const row = { personId: P, firstName: 'Sam⁧ple', lastName: 'Dummy​ton', gender: 'female', grade: 9, kind: 'student', consent: 'ok' };
  it('a RosterRow name parses clean', () => {
    const body = { contractVersion: LINK_CONTRACT_VERSION, consoleId: CONSOLE, takenAt: new Date().toISOString(), rows: [row] };
    const parsed = PUSH_SCHEMAS.roster.parse(body) as { rows: Array<{ firstName: string; lastName: string }> };
    expect(parsed.rows[0]!.firstName).toBe('Sample');
    expect(parsed.rows[0]!.lastName).toBe('Dummyton');
  });
  it('a roster push stores the cleaned name', async () => {
    const NOW = new Date('2026-11-04T00:00:00.000Z');
    const link = new InMemoryLinkRepository();
    const settings = new InMemorySettingsRepository(); await settings.init();
    const svc = makeSyncService({ link, settings, students: new InMemoryStudentRepository(), users: new InMemoryUserRepository(),
      errorLog: { record: vi.fn(async () => {}) } as never, now: () => NOW });
    await link.claim({ console: { consoleId: CONSOLE, label: 'x', contractVersion: LINK_CONTRACT_VERSION, consoleVersion: 'x', inWindow: false, pollSeconds: 10, capabilities: {}, linkRev: 21 },
      max: 0, leaseSeconds: 60, cutoffDays: 3, leaseLostMs: 1000 } as never);
    await svc.push('roster', { contractVersion: LINK_CONTRACT_VERSION, consoleId: CONSOLE, takenAt: new Date(NOW.getTime() - 60_000).toISOString(), rows: [row] });
    const r = await link.roster();
    expect(r[0]!.firstName).toBe('Sample');
  });
});
