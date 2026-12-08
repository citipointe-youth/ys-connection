import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';

// Round 2026-10-22 lane L4 (Youth Setup). Fictional data only.
describe('A1 the Save confirm names what will be switched off', () => {
  const { _setupRiskyDiff } = loadFns(['_setupRiskyDiff']);
  it('flags each role that goes from on to off, after the older keys', () => {
    expect(_setupRiskyDiff({}, { roles: { enabled: { quad: false } } })).toEqual(['roles.quad']);
    expect(_setupRiskyDiff({ roles: { enabled: { quad: true, oversight: true } } }, { roles: { enabled: { quad: false, oversight: false } } }))
      .toEqual(['roles.oversight', 'roles.quad']);
    expect(_setupRiskyDiff({}, { logins: { simple: true }, roles: { enabled: { leader: false } } })).toEqual(['logins.simple']);
    expect(_setupRiskyDiff({ roles: { enabled: { leader: true } } }, { roles: { enabled: { leader: false } } })).toEqual(['roles.leader']);
  });
  it('a role turned on, or unchanged, adds nothing', () => {
    expect(_setupRiskyDiff({ roles: { enabled: { quad: false } } }, { roles: { enabled: { quad: true } } })).toEqual([]);
    expect(_setupRiskyDiff({ roles: { enabled: { quad: false } } }, { roles: { enabled: { quad: false } } })).toEqual([]);
    expect(_setupRiskyDiff({}, { roles: { enabled: { oversight: true, quad: true, leader: false } } })).toEqual([]);
  });
  it('flags New youth & consent going from on to off only', () => {
    expect(_setupRiskyDiff({ modules: { intakeAdmin: 'on' } }, { modules: { intakeAdmin: 'off' } })).toEqual(['modules.intakeAdmin']);
    expect(_setupRiskyDiff({ modules: { intakeAdmin: 'off' } }, { modules: { intakeAdmin: 'on' } })).toEqual([]);
    expect(_setupRiskyDiff({ modules: { intakeAdmin: 'on' } }, { modules: { intakeAdmin: 'on' } })).toEqual([]);
  });

  const confirm = (saved: object, draft: object) => {
    const f = loadFns(['_setupRiskyDiff', 'confirmSaveMinistrySetup'], `
      let _adminData = { settings: { ministryConfig: ${JSON.stringify(saved)} }, users: [
        { role: 'quad', status: 'active' }, { role: 'quad', status: 'active' }, { role: 'quad', status: 'active' }, { role: 'quad', status: 'active' },
        { role: 'quad', status: 'inactive' }, { role: 'oversight', status: 'active' }, { role: 'leader', status: 'active' }] };
      let _setupDraft = ${JSON.stringify(draft)};
      let html = ''; function modal(h) { html = h; } function __h() { return html; }
      function saveMinistrySetup(x) { html = 'SAVED ' + x; } // L6 VA-B4: no risk line = no sheet, straight to the save`, ['confirmSaveMinistrySetup', '__h']);
    f.confirmSaveMinistrySetup();
    return f.__h() as string;
  };
  it('names the Oversight and Junior/Senior logins and their counts', () => {
    const h = confirm({}, { structure: { cohortModel: 'none' }, roles: { enabled: { oversight: false, quad: false } } });
    expect(h).toContain('This switches off 1 Oversight login and 4 Junior/Senior logins. Turning the role back on does not switch them back on.');
  });
  it('a role with no active logins adds no line', () => {
    const h = confirm({ roles: { enabled: { grade: true } } }, { roles: { enabled: { grade: false } } });
    expect(h).not.toContain('This switches off');
  });
  it('New youth & consent off warns that the plans are deleted (modular setup wording), and Save sends the confirm', () => {
    const h = confirm({ modules: { intakeAdmin: 'on' } }, { modules: { intakeAdmin: 'off' } });
    expect(h).toContain('Turning Intakes off deletes waiting intake rows.');
    expect(h).toContain('saveMinistrySetup(true)');
    expect(confirm({}, {})).toBe('SAVED false');
  });
  it('MC8: a save the server refuses with INTAKE_OFF_CONFIRM asks, then resends with the flag', () => {
    const html = loadIndexHtml();
    const save = extractFn(html, 'saveMinistrySetup');
    expect(save).toContain("...(confirmIntakeOff ? { confirmIntakeOff: true } : {})");
    expect(save).toContain("if (e.code === 'INTAKE_OFF_CONFIRM') { _setupIntakeOffConfirm(); return; }"); // L6 VA-B2: other refusals are lines under the bar
    const ask = extractFn(html, '_setupIntakeOffConfirm');
    expect(ask).toContain('Turning Intakes off deletes waiting intake rows.');
    expect(ask).toContain('saveMinistrySetup(true)');
  });
  it('MC8: turning New person form or Live Elvanto link off with Intakes on shows the warning too', () => {
    const saved = { modules: { newYouthForms: 'on', intakeAdmin: 'on', liveLink: true } };
    expect(_setupRiskyDiff(saved, { modules: { newYouthForms: 'off', intakeAdmin: 'on' } })).toEqual(['modules.intakeAdmin']);
    expect(_setupRiskyDiff(saved, { modules: { newYouthForms: 'on', intakeAdmin: 'on', liveLink: false } })).toEqual(['modules.intakeAdmin']);
    expect(_setupRiskyDiff(saved, saved)).toEqual([]);
    const h = confirm(saved, { modules: { newYouthForms: 'off', intakeAdmin: 'on' } });
    expect(h).toContain('Turning Intakes off deletes waiting intake rows.');
    expect(h).toContain('saveMinistrySetup(true)');
  });
});

describe('B8-B12 and B9 Youth Setup layout', () => {
  const html = loadIndexHtml();
  const body = extractFn(html, '_youthSetupBody');
  const structure = body.slice(body.indexOf("_setupCard('advanced'"), body.indexOf('>Branding</div>'));
  it('L6 AD-X3: four cards (error-log paths use them); Review is gone', () => {
    expect([...body.matchAll(/_setupCard\('(\w+)', '([^']+)'/g)].map((m) => m[2])).toEqual(['Modules', 'Service', 'Advanced (set once)', 'Danger zone']);
  });
  it('B8: no Review card and no JSON dump of the draft', () => {
    expect(body).not.toContain("_setupCard('review'");
    expect(body).not.toContain('JSON.stringify(cfg');
  });
  it('B10 (2026-10-27): Apply account layout is gone from Youth Setup', () => {
    expect(body).not.toContain('previewCohortLayout(');
    expect(body).not.toContain("Accounts don't match the saved layout");
  });
  it('B11: preview shows the draft logo; Reset to defaults is gone', () => {
    expect(html).not.toContain('Reset to defaults');
    expect(html).not.toContain('_setupResetBranding');
    expect(body).not.toContain('only shows up here after you save');
    expect(body).toMatch(/bv\('logoImage'\) \? `<img src="\$\{esc\(bv\('logoImage'\)\)\}"[^`]*` : brandMark\(24, '#fff'\)/);
  });
  it('B12: Date order, Leader name tag, Export guides and the deploy-guide button are off the screen', () => {
    for (const s of ['import.dateOrder', 'import.leaderTag', 'modules.exportGuides', 'Open the deploy guide', 'DEPLOYING.md', 'follow the deploy guide']) expect(body).not.toContain(s);
    const elv = extractFn(html, '_setupElvCardHtml');
    expect(elv).toContain("text('state', 'State for new addresses (e.g. QLD)')");
    expect(elv).not.toContain('Default state');
    expect(elv).toContain("text('locationQuestion', 'Location question on the form')");
  });
  it('L6 AD-?2 A: the Admin only selects are gone (plain switches)', () => {
    expect(extractFn(html, '_setupElvantoModulesHtml')).not.toContain("'Admin only'");
    expect(body).toContain('${_setupElvantoModulesHtml(md)}');
  });
  it('B9 / L6 AD-X3: Advanced opens with Login style (no Start from row), with sub-headings', () => {
    expect(body).not.toContain('Pre-set Configurations');
    expect(structure).not.toContain('Start from');
    expect(structure).not.toContain('pickMinistryPreset(');
    expect(structure.indexOf('fl-login-style')).toBeGreaterThan(0);
    const iRoles = structure.indexOf('>Roles</div>'), iSvc = structure.indexOf('>Time zone and attendance</div>');
    expect(iRoles).toBeGreaterThan(0);
    expect(iSvc).toBeGreaterThan(iRoles);
    expect(structure).not.toContain('Service day'); // in the Service card
    expect(structure.indexOf('Min attendance')).toBeGreaterThan(iSvc);
    expect(structure).not.toContain('>Attendance</div>');
    expect(structure).toContain('Admin is always on. Turning a role off switches off its logins when you save.');
  });
  it('B9: the dead preset and account-layout code is gone, and no developer talk is left', () => {
    for (const s of ['MINISTRY_PRESETS_INFO', 'PRESET_CONFIGS_CLIENT', '_applyMinistryPreset', 'pickMinistryPreset', 'planCohortAccountLayoutClient', 'previewCohortLayout', 'cohort-layout']) expect(html).not.toContain(s);
    for (const s of ['unchanged — the default', '(the current setup)']) expect(html).not.toContain(s);
  });
});

describe('L3-6 (C10) _setupRiskyDiff: auto-run', () => {
  const { _setupRiskyDiff } = loadFns(['_setupRiskyDiff']);
  const ar = (save: any, record: any) => ({ autoRun: { save, record } });
  it('auto-save: its time or its text changing is risky; setAt and an unchanged value are not', () => {
    const s = ar({ at: '19:45', text: false, setAt: 'x' }, { at: null });
    expect(_setupRiskyDiff(s, ar({ at: '20:00', text: false, setAt: 'x' }, { at: null }))).toEqual(['autoRun.save']);
    expect(_setupRiskyDiff(s, ar({ at: '19:45', text: true, setAt: 'x' }, { at: null }))).toEqual(['autoRun.save']);
    expect(_setupRiskyDiff(s, ar({ at: null, text: false }, { at: null }))).toEqual(['autoRun.save']);
    expect(_setupRiskyDiff(s, ar({ at: '19:45', text: false, setAt: 'y' }, { at: null }))).toEqual([]);
    expect(_setupRiskyDiff({}, {})).toEqual([]);
    expect(_setupRiskyDiff({}, ar({ at: null, text: false }, { at: null }))).toEqual([]);
  });
  it('auto-record: only its time counts', () => {
    expect(_setupRiskyDiff({}, ar({ at: null }, { at: '07:30' }))).toEqual(['autoRun.record']);
    expect(_setupRiskyDiff(ar({}, { at: '07:30', setAt: 'x' }), ar({}, { at: '07:30', setAt: 'y' }))).toEqual([]);
    expect(_setupRiskyDiff(ar({}, { at: '07:30' }), ar({}, { at: '08:00' }))).toEqual(['autoRun.record']);
  });
});
