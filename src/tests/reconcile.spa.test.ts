import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadFns } from './helpers/extract-fn';
const html = readFileSync('public/index.html', 'utf8');
describe('Who? sheet', () => {
  it('defines elWho, reads the admin endpoint and escapes every name', () => {
    const fn = html.slice(html.indexOf('async function elWho('), html.indexOf('// end elWho'));
    expect(fn.length).toBeGreaterThan(50);
    expect(fn).toContain("'/admin/reconcile/latest'");
    expect(fn).not.toMatch(/\$\{(?:x\.)?(name|group|m)\}/); // every name goes through esc()
  });
  it('_elRowHtml shows Who? only on reconcile rows with a section', () => {
    const row = html.slice(html.indexOf('function _elRowHtml('), html.indexOf('function _elBodyHtml('));
    expect(row).toContain("r.category === 'reconcile' && r.code !== 'recon-failed'");
    expect(row).toContain('elWho(');
  });
});
describe('r21 L6b (T9) Who? > Send again', () => {
  const who = html.slice(html.indexOf('async function elWho('), html.indexOf('// end elWho'));
  it('check-in, report and member rows get a Send again button; the other sections do not', () => {
    expect((who.match(/_elRsBtn\(/g) || []).length).toBe(3);
    expect(who).toContain("kind: 'checkin', personId: x.personId, date: x.date");
    expect(who).toContain("kind: 'lifegroup', groupId: x.groupId, date: x.date");
    expect(who).toContain("kind: 'member', groupId: x.groupId, personId: x.personId, op: x.op");
  });
  it('elResend asks first (two taps), then posts one row to the resend endpoint', () => {
    const fn = html.slice(html.indexOf('async function elResend('), html.indexOf('// end elResend'));
    expect(fn).toContain("dataset.armed !== '1'");
    expect(fn).toContain("API.post('/admin/reconcile/resend', _elRs[i])");
  });
});
describe('elWho runs', () => {
  it('elWho escapes a hostile name', async () => {
    let shown = '';
    const { elWho } = loadFns(['elWho', 'esc'], `
      var _elRs = []; function _linkAdminOn() { return true; }
      function _elRsBtn() { return ''; }
      function fmtDay() { return ''; }
      function toast() {}
      function modal(h) { globalThis.__shown = h; }
      const API = { fresh: async () => ({ checkins: [{ name: '<img src=x onerror=1>', date: '2026-01-01' }], unmatched: [], lifegroups: [], members: [], noId: [] }) };
    `);
    await elWho('recon-checkins');
    shown = (globalThis as any).__shown;
    expect(shown).toContain('&lt;img');
    expect(shown).not.toContain('<img');
  });
});

describe('T10 Who? > Match on unmatched roster students', () => {
  it('each unmatched name gets a Match button and one help line sits under the list; Match opens the Unmatched filter', async () => {
    const env: any = { calls: [] as string[] };
    (globalThis as any).__t10 = env;
    const { elWho, elMatch } = loadFns(['elWho', 'elMatch', '_lkGoMatch', 'esc'], `
      var _elRs = []; var LINK = {}; var __e = globalThis.__t10; function _linkAdminOn() { return true; }
      function _elRsBtn() { return ''; } function fmtDay() { return ''; } function toast() {}
      function _lkAdmFresh() { return { mf: 'manual' }; }
      function closeModal() { __e.calls.push('close'); } function go(p) { __e.calls.push('go:' + p + ':' + LINK.adm.mf); }
      function modal(h) { __e.shown = h; }
      const API = { fresh: async () => ({ checkins: [], unmatched: [{ name: 'Sample <b>Dummyton</b>', grade: 9 }, { name: 'Codeman', grade: null }], lifegroups: [], members: [], noId: [] }) };
    `, ['elWho', 'elMatch']);
    await elWho('recon-unmatched');
    expect((env.shown.match(/>Match<\/button>/g) || []).length).toBe(2);
    expect(env.shown).toContain('btn btn-secondary btn-sm');
    expect(env.shown).toContain('Match pairs them with a YS student, or creates one.');
    expect(env.shown).not.toContain('<b>Dummyton');
    elMatch();
    expect(env.calls).toEqual(['close', 'go:link-admin:none']);
    await elWho('recon-checkins');
    expect(env.shown).not.toContain('Match pairs them');
  });
});

describe('C5 Who? > lifegroups left out of the Friday file', () => {
  const open = async (latest: object) => {
    const env: any = { latest: { checkins: [], unmatched: [], lifegroups: [], members: [], noId: [], ...latest } };
    (globalThis as any).__c5 = env;
    const { elWho } = loadFns(['elWho', 'esc'], `
      var __e = globalThis.__c5; var _elRs = []; function _linkAdminOn() { return true; }
      function fmtDay() { return ''; } function toast() {} function modal(h) { __e.shown = h; }
      const API = { fresh: async () => __e.latest };
    `);
    await elWho('recon-lifegroup-absent');
    return env.shown as string;
  };
  it('names each group, escaped', async () => {
    const h = await open({ absent: ['Grade 9 Boys <b>'] });
    expect(h).toContain('<h3>Lifegroups not in the Friday file</h3>');
    expect(h).toContain('<li>Grade 9 Boys &lt;b&gt;</li>');
  });
  it('an older server reply with no absent list reads Nobody now', async () => {
    expect(await open({})).toContain('Nobody now.');
  });
});
