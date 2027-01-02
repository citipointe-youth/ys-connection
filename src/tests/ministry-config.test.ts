import { describe, it, expect } from 'vitest';
import {
  MinistryConfigSchema,
  MINISTRY_CONFIG_DEFAULTS,
  PRESET_CONFIGS,
  mergeMinistryConfig,
  Hhmm15,
} from '../core/ministry-config';
import { parseMinistryConfig } from '../repositories/supabase/supabase.settings';
import { makeSettingsService } from '../services/settings.service';
import { InMemorySettingsRepository, InMemoryAuditRepository, InMemoryUserRepository } from '../repositories/in-memory';

describe('MinistryConfigSchema', () => {
  it('parses {} into MINISTRY_CONFIG_DEFAULTS, matching current YS Brisbane behaviour', () => {
    expect(MinistryConfigSchema.parse({})).toEqual(MINISTRY_CONFIG_DEFAULTS);
  });

  it('defaults every branding field to the current hardcoded values', () => {
    expect(MINISTRY_CONFIG_DEFAULTS.branding.ministryName).toBe('Youth Society Brisbane');
    expect(MINISTRY_CONFIG_DEFAULTS.branding.appName).toBe('YS Connection');
    expect(MINISTRY_CONFIG_DEFAULTS.branding.accent).toBe('#1a1af2');
    expect(MINISTRY_CONFIG_DEFAULTS.branding.logoImage).toBe(null);
    expect(MINISTRY_CONFIG_DEFAULTS.modules.connectionAudit).toBe(false); // module tree: Connection Audit needs New person form, off by default
    expect(MINISTRY_CONFIG_DEFAULTS.structure.cohortModel).toBe('grades-quads');
    expect(MINISTRY_CONFIG_DEFAULTS.roles.enabled).toEqual({ oversight: true, quad: true, leader: false });
  });

  it('rejects an invalid hex colour', () => {
    expect(() => MinistryConfigSchema.parse({ branding: { accent: 'blue' } })).toThrow();
  });

  it('the large-graded-au preset is a no-op (acceptance criterion #1)', () => {
    const merged = mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, PRESET_CONFIGS['large-graded-au']);
    expect(merged).toEqual(MINISTRY_CONFIG_DEFAULTS);
  });
});

describe('mergeMinistryConfig', () => {
  it('deep-merges a partial patch, leaving every other field at its default', () => {
    const merged = mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { branding: { accent: '#ff0000' } });
    expect(merged.branding.accent).toBe('#ff0000');
    expect(merged.branding.ministryName).toBe(MINISTRY_CONFIG_DEFAULTS.branding.ministryName);
    expect(merged.labels).toEqual(MINISTRY_CONFIG_DEFAULTS.labels);
    expect(merged.structure).toEqual(MINISTRY_CONFIG_DEFAULTS.structure);
  });

  it("a stored preset:'simple' row still parses (B1: the preset itself is gone, the key stays)", () => {
    expect(MinistryConfigSchema.parse({ preset: 'simple' }).preset).toBe('simple');
    expect(PRESET_CONFIGS['simple']).toBeUndefined();
  });

  it('throws when the merged result is invalid', () => {
    expect(() => mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { branding: { accent: 'not-a-colour' } })).toThrow();
  });
});

describe('branding.logoSvg (removed 2026-07-12)', () => {
  it('a logoSvg key in a patch is silently dropped, not stored', () => {
    const merged = mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, {
      branding: { logoSvg: '<svg onload=alert(1)>' },
    });
    expect((merged.branding as Record<string, unknown>)['logoSvg']).toBeUndefined();
  });
});

describe('modules.newYouthForms (off / admin / on)', () => {
  const parseMode = (v: unknown) => MinistryConfigSchema.parse({ modules: { newYouthForms: v } }).modules.newYouthForms;
  it('defaults to off', () => {
    expect(MINISTRY_CONFIG_DEFAULTS.modules.newYouthForms).toBe('off');
    expect(MinistryConfigSchema.parse({}).modules.newYouthForms).toBe('off');
  });
  it('accepts the three contract states; admin reads as on (L6 AD-?2 A)', () => {
    expect(parseMode('off')).toBe('off');
    expect(parseMode('admin')).toBe('on');
    expect(parseMode('on')).toBe('on');
    const again = MinistryConfigSchema.parse(MinistryConfigSchema.parse({ modules: { newYouthForms: 'admin' } }));
    expect(again.modules.newYouthForms).toBe('on');
  });
  it('D9: reads the legacy shadow as on (L6 AD-?2 A; was admin)', () => {
    expect(parseMode('shadow')).toBe('on');
    const m = MinistryConfigSchema.parse({ modules: { newYouthForms: 'shadow', checkin: 'shadow', lifegroupReport: 'shadow', flows: 'shadow' } }).modules;
    expect([m.newYouthForms, m.checkin, m.lifegroupReport, m.flows]).toEqual(['on', 'on', 'on', 'on']);
    expect(MinistryConfigSchema.parse({ modules: { newYouthForms: 'shadow' } }).modules.flows).toBe('on'); // inherited
    expect(mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { modules: { checkin: 'shadow' } } as any).modules.checkin).toBe('on');
  });
  it('still reads the old boolean: true -> on, false -> off', () => {
    expect(parseMode(true)).toBe('on');
    expect(parseMode(false)).toBe('off');
  });
  it('rejects junk, like any other bad enum value', () => {
    expect(() => parseMode('admin only')).toThrow();
    expect(() => parseMode(1)).toThrow();
  });
  it('a PATCH carrying the old boolean merges to the new state', () => {
    expect(mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { modules: { newYouthForms: true } } as any).modules.newYouthForms).toBe('on');
    expect(mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { modules: { newYouthForms: 'admin' } }).modules.newYouthForms).toBe('on'); // L6 AD-?2 A
  });
});

describe('T10 link modules checkin / lifegroupReport / flows (off / admin / on)', () => {
  const KEYS = ['checkin', 'lifegroupReport', 'flows'] as const;
  it('a stored config without them inherits newYouthForms (nothing changes on deploy)', () => {
    const m = MinistryConfigSchema.parse({ modules: { newYouthForms: 'admin' } }).modules;
    for (const k of KEYS) expect(m[k], k).toBe('on'); // L6 AD-?2 A
    const legacy = MinistryConfigSchema.parse({ modules: { newYouthForms: true } }).modules;
    for (const k of KEYS) expect(legacy[k], k).toBe('on');
    for (const k of KEYS) expect(MINISTRY_CONFIG_DEFAULTS.modules[k], k).toBe('off');
  });
  it('each key is independent once set, and survives a re-parse and a merge', () => {
    const m = MinistryConfigSchema.parse({ modules: { newYouthForms: 'off', checkin: 'on', lifegroupReport: 'admin' } }).modules;
    expect([m.checkin, m.lifegroupReport, m.flows]).toEqual(['on', 'on', 'off']); // L6 AD-?2 A
    const again = MinistryConfigSchema.parse(MinistryConfigSchema.parse({ modules: m }));
    expect(again.modules.lifegroupReport).toBe('on');
    const merged = mergeMinistryConfig(again, { modules: { newYouthForms: 'on' } });
    expect([merged.modules.newYouthForms, merged.modules.checkin, merged.modules.flows]).toEqual(['on', 'on', 'off']);
    expect(() => MinistryConfigSchema.parse({ modules: { flows: true } })).toThrow();
  });
});

describe('logins and modules.prayers (October rework)', () => {
  it('parses {} with Simple logins off and Prayers on', () => {
    const cfg = MinistryConfigSchema.parse({});
    expect(cfg.logins).toEqual({ simple: false });
    expect(cfg.modules.prayers).toBe(true);
  });

  it('parses a pre-rework stored config with no logins key and no modules.prayers', () => {
    const old = {
      version: 1,
      preset: 'large-graded-au',
      roles: { enabled: { oversight: true, grade: true, quad: true, leader: false } },
      modules: { connectionAudit: true, lifegroups: true, exportGuides: 'elvanto', busMinistry: true, newYouthForms: 'shadow' },
      busMinistry: { churchAddress: '1 Church St', coordinatorLeaderIds: ['l1'] },
    };
    const cfg = MinistryConfigSchema.parse(old);
    expect(cfg.logins).toEqual({ simple: false });
    expect(cfg.modules.prayers).toBe(true);
    expect(cfg.modules.busMinistry).toBe(true);
    expect(cfg.modules.newYouthForms).toBe('on') // D9 + L6 AD-?2 A: legacy shadow reads as on;
  });

  it('mergeMinistryConfig strips the old retiredGradeIds/gradeRoleWasOn and roles.enabled.grade (L1 decision 9)', () => {
    const merged = mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, {
      logins: { simple: true, retiredGradeIds: ['u1', 'u2'], gradeRoleWasOn: false }, roles: { enabled: { grade: true } },
    });
    expect(merged.logins).toEqual({ simple: true });
    expect('grade' in merged.roles.enabled).toBe(false);
  });

  it('MINISTRY_CONFIG_DEFAULTS has logins.simple false and modules.prayers true', () => {
    expect(MINISTRY_CONFIG_DEFAULTS.logins.simple).toBe(false);
    expect(MINISTRY_CONFIG_DEFAULTS.modules.prayers).toBe(true);
  });
});

describe('ministryConfig.autoRun (auto-run Task 3)', () => {
  const ADMIN = { id: 'a-test', role: 'admin', displayName: 'T', grade: null, quad: null } as never;
  async function svc() {
    const repo = new InMemorySettingsRepository();
    const audit = new InMemoryAuditRepository();
    const users = new InMemoryUserRepository();
    await Promise.all([repo.init(), audit.init(), users.init()]);
    return { repo, service: makeSettingsService(repo, audit, users) };
  }
  const save = (s: Awaited<ReturnType<typeof svc>>, autoRun: unknown) => s.service.update(ADMIN, { ministryConfig: { autoRun } });

  it('defaults to Off with no stamps', () => {
    expect(MINISTRY_CONFIG_DEFAULTS.autoRun).toEqual({ save: { at: null, text: false, setAt: null }, record: { at: null, setAt: null } });
  });

  it('a junk autoRun reads Off and keeps the rest of the config', () => {
    const c = parseMinistryConfig({ branding: { appName: 'Codeman' }, autoRun: 'junk' });
    expect(c.autoRun.save.at).toBeNull();
    expect(c.autoRun.record.at).toBeNull();
    expect(c.branding.appName).toBe('Codeman');
  });

  it('only 15-minute steps are kept; anything else reads Off', () => {
    expect(parseMinistryConfig({ autoRun: { save: { at: '19:40' } } }).autoRun.save.at).toBeNull();
    expect(parseMinistryConfig({ autoRun: { save: { at: '19:45' } } }).autoRun.save.at).toBe('19:45');
    expect(parseMinistryConfig({ autoRun: { record: { at: '07:30', setAt: 5 } } }).autoRun.record).toEqual({ at: '07:30', setAt: null });
    expect(Hhmm15.test('24:00')).toBe(false);
  });

  it('settings.update stamps setAt only for the kind whose time changed', async () => {
    const s = await svc();
    const r = await save(s, { save: { at: '19:45' } });
    const a = r.ministryConfig.autoRun;
    expect(a.save.at).toBe('19:45');
    expect(Number.isNaN(Date.parse(a.save.setAt!))).toBe(false);
    expect(a.record.setAt).toBeNull();
  });

  it('the same time keeps the first setAt; a Text flip keeps it; a client-sent setAt is ignored', async () => {
    const s = await svc();
    const first = (await save(s, { save: { at: '19:45' } })).ministryConfig.autoRun.save.setAt;
    await new Promise((r) => setTimeout(r, 5));
    expect((await save(s, { save: { at: '19:45' } })).ministryConfig.autoRun.save.setAt).toBe(first);
    const flip = (await save(s, { save: { text: true } })).ministryConfig.autoRun.save;
    expect(flip.text).toBe(true);
    expect(flip.setAt).toBe(first);
    const echo = (await save(s, { save: { at: '19:45', setAt: '2020-01-01T00:00:00.000Z' }, record: { setAt: '2020-01-01T00:00:00.000Z' } })).ministryConfig.autoRun;
    expect(echo.save.setAt).toBe(first);
    expect(echo.record.setAt).toBeNull();
  });

  it('a new time restamps; turning Off clears the stamp', async () => {
    const s = await svc();
    const first = (await save(s, { save: { at: '19:45' } })).ministryConfig.autoRun.save.setAt;
    await new Promise((r) => setTimeout(r, 5));
    const moved = (await save(s, { save: { at: '20:00' } })).ministryConfig.autoRun.save.setAt;
    expect(moved).not.toBe(first);
    const off = (await save(s, { save: { at: null } })).ministryConfig.autoRun.save;
    expect(off).toEqual({ at: null, text: false, setAt: null });
  });
});

describe('lifegroupReminders.pauseUntil (Y23)', () => {
  it('a stored config without the key loads blank', () => {
    expect(MinistryConfigSchema.parse({}).lifegroupReminders).toEqual({ pauseUntil: '' });
    expect(MinistryConfigSchema.parse({ lifegroupReminders: {} }).lifegroupReminders).toEqual({ pauseUntil: '' });
  });
  it('takes a real date and refuses a bad one', () => {
    expect(MinistryConfigSchema.parse({ lifegroupReminders: { pauseUntil: '2027-01-27' } }).lifegroupReminders.pauseUntil).toBe('2027-01-27');
    for (const v of ['2027-13-01', '2027-02-30', '27/01/2027']) expect(MinistryConfigSchema.safeParse({ lifegroupReminders: { pauseUntil: v } }).success, v).toBe(false);
  });
});
