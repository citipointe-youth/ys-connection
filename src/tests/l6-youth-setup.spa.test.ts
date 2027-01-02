// L6 T12 (AD-X3, AD-Q7, AD-Q8, AD-B6, AD-?2 A, AD-?4 A): Youth Setup trimmed to Modules, Service, Advanced, Danger zone.
import { describe, expect, it } from 'vitest';
import { MinistryConfigSchema } from '../core/ministry-config';
import { MODULE_TREE } from '../core/module-tree';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const constOf = (name: string) => { const i = HTML.indexOf('\nconst ' + name + ' = ') + name.length + 10; return new Function('return ' + HTML.slice(i, HTML.indexOf('];', i) + 1))(); };
const objOf = (name: string) => { const m = HTML.match(new RegExp('^const ' + name + ' = (\\{[^\\n]*\\});', 'm')); return new Function('return ' + m![1])(); };

function body(draft: any, open?: Record<string, boolean>) {
  const fns = ['_youthSetupBody', '_setupCard', '_setupElvantoModulesHtml', '_setupFlowHiddenHtml', '_setupIntakeHtml', '_setupModuleMode', '_nyModeOf', '_loginStyleOf', '_setupNoticesHtml', '_setupSw', '_setupNeed'];
  const defaults = new Function(HTML.match(/^const MINISTRY_CONFIG_DEFAULTS_CLIENT = \{[\s\S]*?^\};/m)![0] + '\nreturn MINISTRY_CONFIG_DEFAULTS_CLIENT;')();
  const env: Record<string, any> = {
    S: { user: { role: 'admin' }, settings: {} }, _setupDraft: draft, _ensureSetupDraft: () => {}, _setupOpen: open ?? objOf('_SETUP_OPEN_DEFAULT'), _setupFlowSteps: [],
    MINISTRY_CONFIG_DEFAULTS_CLIENT: defaults, _SETUP_ELVANTO: constOf('_SETUP_ELVANTO'), _SETUP_NEEDS: objOf('_SETUP_NEEDS'),
    _DAY_NAMES: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], _logoModeOverride: null, _setupElv: null, esc: (s: any) => String(s),
    helpTip: () => '', userGrades: () => [], _serviceDayName: () => 'Friday', _setupDirty: () => false,
  };
  const stub: any = () => '';
  const scope = new Proxy(env, { has: (_t, k) => typeof k === 'string' && !k.startsWith('__') && !(k in globalThis), get: (t, k) => (k === Symbol.unscopables ? undefined : k in t ? t[k as string] : stub), set: (t, k, v) => { t[k as string] = v; return true; } });
  const src = fns.map((n) => extractFn(HTML, n)).join('\n');
  return new Function('__env', `with (__env) { ${src}\n return _youthSetupBody({}, [{ role: 'admin' }, { role: 'quad' }]); }`)(scope) as string;
}
const cards = (h: string) => [...h.matchAll(/<div class="drop card su-card( open)?" id="su-(\w+)">/g)].map((m) => m[2] + (m[1] ? ':open' : ''));

describe('L6 Youth Setup trimmed', () => {
  const cfg = MinistryConfigSchema.parse({});
  it('cards: Modules and Service open, Advanced and Danger zone closed, in that order', () => {
    const h = body(cfg);
    expect(cards(h)).toEqual(['modules:open', 'service:open', 'advanced', 'danger']);
    expect(h).toContain('Advanced (set once)');
    expect(h).toContain('Names, colours, words, Elvanto forms, time zone, attendance rules, copy to another location');
    expect(h).not.toContain('Modules &amp; Import');
    expect(h).not.toContain('Modules & Import');
    expect(h).not.toContain('fl-service-night-wording');
    expect(h).not.toMatch(/branding\.accentDark|branding\.accentLight/);
    expect(h).not.toContain('<option value="admin"');
    expect(h).not.toContain('Admin only');
  });
  it('Service holds Service day and Consent closes at; Advanced holds the rest', () => {
    const h = body(cfg);
    const svc = h.slice(h.indexOf('id="su-service"'), h.indexOf('id="su-advanced"'));
    expect(svc).toContain('fl-service-day');
    expect(svc).toContain('fl-consent-closes-at');
    const adv = h.slice(h.indexOf('id="su-advanced"'), h.indexOf('id="su-danger"'));
    for (const id of ['fl-login-style', 'fl-gender-policy', 'fl-time-zone', 'fl-min-attendance-for-a-valid-service', 'fl-term-gap-days', 'fl-ministry-name', 'fl-small-group-singular', 'id="setup-elvanto"', 'exportSettingsFile()']) expect(adv, id).toContain(id);
  });
  it('Danger zone: one line and a red Full Reset that calls doFullReset()', () => {
    const h = body(cfg, { danger: true });
    const dz = h.slice(h.indexOf('id="su-danger"'));
    expect(dz).toContain('Full Reset deletes every student, leader and record. Use it only when setting up a new location.');
    expect(dz).toMatch(/class="btn btn-danger"[^>]*onclick="doFullReset\(\)">Full Reset</);
  });
  it('a stored admin mode shows as a ticked switch; module rows are switches in mockup order', () => {
    const h = body({ ...cfg, modules: { ...cfg.modules, checkin: 'admin', newYouthForms: 'on', liveLink: true } });
    expect(h).toMatch(/id="setup-checkin"[^>]* checked/);
    const order = ['setup-connectionAudit', 'setup-lifegroups', 'setup-prayers', 'setup-busMinistry', 'setup-idchecks', 'setup-liveLink', 'setup-newYouthForms', 'setup-checkin', 'setup-lifegroupReport', 'setup-flows', 'setup-intakeAdmin', 'setup-digest', 'setup-camp'];
    const at = order.map((id) => h.indexOf('id="' + id + '"'));
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it('a switch whose need is off is greyed with Needs <label>', () => {
    const h = body({ ...cfg, modules: { ...cfg.modules, liveLink: false, checkin: 'on' } });
    expect(h).toMatch(/id="setup-checkin"[^>]*disabled/);
    expect(h).toContain('Needs Live Elvanto link');
  });
});

describe('L6 Youth Setup writes', () => {
  it('turning Flow steps off writes all four as on/off, never admin', () => {
    const f = loadFns(['_setupSetModule', '_setupModuleMode', '_nyModeOf'], `var _setupDraft = { modules: { newYouthForms: 'on', checkin: 'admin', lifegroupReport: 'on', flows: 'on' } }; var _setupRerender = () => {};
      ${HTML.match(/^const _SETUP_ELVANTO = \[[\s\S]*?^\];/m)![0]}
      function __d() { return _setupDraft; }`, ['_setupSetModule', '__d']);
    f._setupSetModule('flows', false);
    expect(f.__d().modules).toEqual({ checkin: 'on', flows: 'off', lifegroupReport: 'on', newYouthForms: 'on' });
  });
  it('Accent sets the derived dark and light keys', () => {
    const f = loadFns(['_setupSetAccent', '_shade'], `var _setupDraft = {}; var _setupRerender = () => {}; function __d() { return _setupDraft; }`, ['_setupSetAccent', '__d', '_shade']);
    f._setupSetAccent('#336699');
    const b = f.__d().branding;
    expect(b.accent).toBe('#336699');
    expect(b.accentDark).toMatch(/^#[0-9a-f]{6}$/);
    expect(b.accentLight).toMatch(/^#[0-9a-f]{6}$/);
    expect(b.accentDark).not.toBe(b.accentLight);
    expect(f._shade('#000000', 1)).toBe('#ffffff');
    expect(f._shade('#ffffff', -1)).toBe('#000000');
  });
  it('a greyed switch still on in the draft saves off', () => {
    const f = loadFns(['_setupPatch', '_setupBaseOf', '_setupNeed', '_setupModuleMode', '_nyModeOf'], `${HTML.match(/^const MINISTRY_CONFIG_DEFAULTS_CLIENT = \{[\s\S]*?^\};/m)![0]}
      ${HTML.match(/^const _SETUP_NEEDS = \{[^\n]*\};/m)![0]}`, ['_setupPatch']);
    const p = f._setupPatch({ modules: { liveLink: false, checkin: 'on', newYouthForms: 'on', intakeAdmin: 'on', notices: 'off', birthdayAlerts: 'on' } }, null);
    expect(p.ministryConfig.modules).toMatchObject({ liveLink: false, checkin: 'off', newYouthForms: 'off', intakeAdmin: 'off', birthdayAlerts: 'off' });
  });
});

it('L6 T12: the Youth Setup source has no three-state select', () => {
  expect(extractFn(HTML, '_setupElvantoModulesHtml')).not.toContain("'Admin only'");
});

// YS CLAUDE.md "keep client mirrors in sync": _SETUP_NEEDS is the client copy of MODULE_TREE's needs.
describe('L6 _SETUP_NEEDS mirrors MODULE_TREE', () => {
  it('parent + needsLink (liveLink) + requires, for every node that needs something', () => {
    const want: Record<string, string[]> = {};
    for (const n of MODULE_TREE) {
      const needs = [...(n.parent ? [n.parent] : []), ...(n.needsLink ? ['liveLink'] : []), ...(n.requires ?? [])];
      if (needs.length) want[n.key] = needs;
    }
    want.busCharter = ['busMinistry']; // A-24 (CB-2): a Bus child in code only, outside MODULE_TREE
    want.newPersonEarly = ['newYouthForms']; // L5 S13: a New person child in code only, outside MODULE_TREE (no console change)
    want.newPersonFollowUp = ['newYouthForms']; // End of night: a New person child in code only (the server reads it as a plain string)
    expect(objOf('_SETUP_NEEDS')).toEqual(want);
  });
});

describe('pause lifegroup reminders (Y23)', () => {
  const base = MinistryConfigSchema.parse({});
  const cfg = (lifegroupReminders: 'on' | 'off', pauseUntil = '') => ({ ...base, preset: 'x', roles: { ...base.roles }, lifegroupReminders: { pauseUntil },
    modules: { ...base.modules, liveLink: true, notices: 'on', lifegroupReport: 'on', lifegroupReminders } });
  const html = (c: any) => new Function('MINISTRY_CONFIG_DEFAULTS_CLIENT', '_SETUP_NEEDS', 'md', 'p',
    `const helpTip = () => ''; const esc = (s) => String(s).replace(/"/g, '&quot;');\n${['_setupNoticesHtml', '_setupSw', '_setupNeed'].map((n) => extractFn(HTML, n)).join('\n')}\nreturn _setupNoticesHtml(md, 'junior-senior', p);`)(
    new Function(HTML.match(/^const MINISTRY_CONFIG_DEFAULTS_CLIENT = \{[\s\S]*?^\};/m)![0] + '\nreturn MINISTRY_CONFIG_DEFAULTS_CLIENT;')(), objOf('_SETUP_NEEDS'), c.modules, c.lifegroupReminders.pauseUntil) as string;
  it('the date box sits directly under the switch, only while it is on', () => {
    const h = html(cfg('on', '2027-01-27'));
    expect(h).toMatch(/id="setup-lifegroupReminders".*?<\/label><div class="fg"><label class="fl" for="setup-lgrem-pause">Pause lifegroup reminders until<\/label><input type="date" class="fi" id="setup-lgrem-pause" value="2027-01-27" onchange="_setupSet\('lifegroupReminders\.pauseUntil', this\.value\)"><\/div>/s);
    expect(html(cfg('off', '2027-01-27'))).not.toContain('setup-lgrem-pause');
    expect(html({ ...cfg('on'), modules: { ...cfg('on').modules, liveLink: false } })).not.toContain('setup-lgrem-pause'); // greyed = not on
  });
  it('the client default matches the server and the caller passes the stored date', () => {
    expect(HTML).toContain("lifegroupReminders: { pauseUntil: '' },");
    expect(extractFn(HTML, '_youthSetupBody')).toContain('_setupNoticesHtml(md, style, (cfg.lifegroupReminders || {}).pauseUntil)');
  });
});
