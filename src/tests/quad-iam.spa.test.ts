import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadIndexHtml, extractFn, loadFns } from './helpers/extract-fn';
import { QUADS, QUAD_USERNAMES, quadLabelFor } from '../core/types/enums';

const html = loadIndexHtml();

describe('T4 "Who are you?" on quad login', () => {
  it('the prompt follows the Home paint, not doLogin (L4 T13, FL-?3 A; l4-iam.spa)', () => {
    expect(extractFn(html, 'doLogin')).not.toContain('setTimeout(_quadIamPrompt');
    expect(extractFn(html, '_homeReady')).toContain('setTimeout(_quadIamPrompt, 400)');
  });
  it('the setup-admin path does not call it (admin is never a quad)', () => {
    expect(extractFn(html, 'submitCreateAdmin')).not.toContain('_quadIamPrompt');
  });
  it('doLogout keeps the "I am" pick (yap_leader_id persists across logout)', () => {
    expect(extractFn(html, 'doLogout')).not.toMatch(/removeItem\('yap_leader_id'\)|setMyLeaderId\(/);
  });
});

describe('migration 0025 (quad rename keyed on users.quad)', () => {
  const sql = readFileSync(join(__dirname, '..', '..', 'supabase', 'migrations', '0025_rename_quad_accounts_by_quad.sql'), 'utf8');
  it('maps every quad to its new login and display name, keyed on users.quad not the old username', () => {
    for (const q of QUADS) expect(sql).toContain(`('${q}','${QUAD_USERNAMES[q]}','${quadLabelFor(q)}')`);
    expect(sql).toMatch(/u\.quad\s*=\s*m\.quad/);
    expect(sql).not.toMatch(/lower\(u\.email\)\s*=\s*m\.old/);
    expect(sql).not.toMatch(/password_hash/);
  });
});

// L4 T3 (HC-X3): the Home grade buttons are the shared grade control (_gsBar('home'), l4-grades.spa).
// L4 T11 (HC-X2): the control sits inside the hero; the pick filters Home's numbers (l4-home.spa), no fake grade user.
describe('Junior/Senior Home grade control', () => {
  it('Home puts the grade control inside the hero, before the bus tile', () => {
    const body = extractFn(html, '_renderHomeInner');
    expect(body).not.toContain('_homeViewUser');
    expect(body.indexOf("_gsBar('home')")).toBeLessThan(body.indexOf('_busHomeTile()'));
  });
});

describe('R5 leader switch / login snaps the grade filter to the leader\'s own grades', () => {
  const mk = (stale: any, local: any = {}) => {
    const calls: string[] = ((globalThis as any).__calls = []);
    const f = loadFns(['getMyLeaderId', '_vgActive', 'setMyLeaderId', '_vgSnap', '_gsServer', '_vgLeader', '_vgGrades', '_vgSave'], `
      const store = { yap_leader_id: 'old' };
      const localStorage = { getItem(k) { return store[k] ?? null; }, setItem(k, v) { store[k] = v; }, removeItem(k) { delete store[k]; } };
      const S = { user: { role: 'quad', quad: 'g79' } };
      const _previewStash = null;
      const _vgBusy = {}; let _vgLocal = ${JSON.stringify(local)};
      const Cache = { getStale() { return ${JSON.stringify(stale)}; } };
      const calls = globalThis.__calls; const API = { patch(u, b) { calls.push(u + JSON.stringify(b)); return Promise.resolve(); }, get() { calls.push('GET'); return Promise.resolve([]); } };
      function _linkOn() { return false; } function _vgRepaint() {} function toast() {}
      function quadGrades() { return [7, 8, 9]; }`, ['setMyLeaderId', '_vgGrades', '_vgSnap']);
    return { f, calls };
  };
  it('switching "I am" clears a remembered viewGrades and uses the leader\'s grades', () => {
    const { f, calls } = mk([{ id: 'y8', grades: [8], viewGrades: [7, 8, 9] }]);
    f.setMyLeaderId('y8');
    expect(f._vgGrades()).toEqual([8]);
    expect(calls.some((c) => c.startsWith('/leaders/y8/view-grades'))).toBe(true);
  });
  it('cold /leaders cache: no filter and a fetch, not a silent full-bracket fallback', () => {
    const { f, calls } = mk(null, { y8: null });
    expect(f._vgGrades()).toBe(null);
    expect(calls).toContain('GET');
  });
  it('doLogin snaps after S.user is set', () => {
    const body = extractFn(html, 'doLogin');
    expect(body.indexOf('S.user = res.user')).toBeLessThan(body.indexOf('_vgSnap()'));
  });
});
