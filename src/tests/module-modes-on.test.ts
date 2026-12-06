// L6 T4 (AD-?2 A): plain On/Off modules. A stored 'admin' (or the older 'shadow') reads as 'on' everywhere.
import { describe, expect, it } from 'vitest';
import { MinistryConfigSchema } from '../core/ministry-config';
import { canUseNewYouth } from '../services/access-control';
import { makeSettingsService } from '../services/settings.service';
import { InMemoryAuditRepository, InMemorySettingsRepository, InMemoryUserRepository } from '../repositories/in-memory';
import type { Actor } from '../core/entities/user';

const actor = (role: string): Actor => ({ id: 'a-' + role, role: role as any, displayName: 'T', grade: null as any, quad: null as any });

describe('stored admin module mode reads as On', () => {
  it('parse maps admin and shadow to on', () => {
    const m = MinistryConfigSchema.parse({ modules: { newYouthForms: 'admin', checkin: 'admin', flows: 'shadow', lifegroupReport: 'admin' } }).modules;
    expect([m.newYouthForms, m.checkin, m.flows, m.lifegroupReport]).toEqual(['on', 'on', 'on', 'on']);
  });
  it('a leader can use New person from a stored admin mode', () => {
    const m = MinistryConfigSchema.parse({ modules: { newYouthForms: 'admin' } }).modules;
    expect(canUseNewYouth(actor('leader'), m.newYouthForms)).toBe(true);
  });
  it('a save of checkin admin stores on', async () => {
    const repo = new InMemorySettingsRepository(), audit = new InMemoryAuditRepository(), users = new InMemoryUserRepository();
    await Promise.all([repo.init(), audit.init(), users.init()]);
    const svc = makeSettingsService(repo, audit, users);
    const out = await svc.update(actor('admin'), { ministryConfig: { modules: { checkin: 'admin' } } });
    expect(out.ministryConfig.modules.checkin).toBe('on');
  });
});
