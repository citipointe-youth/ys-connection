// Screenshot scenes for the rev 36 and 37 hub rounds (25 Dec 2026), loaded by screenshot-run.js --hub: a pretend rev 37 console posts
// claims, pushes and results to the run's own memory-mode server. Fictional names only (Sample, Dummyton, Codeman).
//   node scripts/screenshot-run.js <outDir> --hub --widths=390
const fs = require('fs');
const path = require('path');

const CONSOLE_ID = '8f5a1c2e-0000-4000-8000-000000000001';
const uid = (head, n) => `${head}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = (n) => uid('9e', n); // Elvanto people

module.exports = function hubScenes({ call, B, SYNC, ev }) {
  const claimBase = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/tests/fixtures/elvanto-link/claim-request-rev32.json'), 'utf8'));
  let caps;
  const sync = async (p, body) => {
    const r = await fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + SYNC }, body: JSON.stringify(body) });
    const t = await r.text();
    if (!r.ok) throw new Error(`${p} -> ${r.status} ${t.slice(0, 300)}`);
    const j = JSON.parse(t);
    if (j.applied === false) console.warn(`seed: ${p} not applied`);
    return j;
  };
  const push = (kind, body) => sync('/sync/push/' + kind, { contractVersion: 1, consoleId: CONSOLE_ID, takenAt: new Date().toISOString(), ...body });
  const claim = async (max) => (await sync('/sync/claim', { ...claimBase, inWindow: false, linkRev: 37, capabilities: caps, max })).rows;
  const result = (r) => sync('/sync/result', { contractVersion: 1, consoleId: CONSOLE_ID, results: [r] });
  const lease = async (type) => {
    const row = (await claim(20)).find((r) => r.type === type);
    if (!row) throw new Error('nothing to claim of type ' + type);
    return row;
  };
  const day = (n) => new Date(Date.now() + 10 * 36e5 + n * 864e5).toISOString().slice(0, 10); // Brisbane
  const lastFri = () => { for (let n = 0; ; n--) if (new Date(day(n) + 'T00:00:00Z').getUTCDay() === 5) return day(n); };

  async function seed(tok) {
    const types = ['checkIn', 'checkOut', 'submitReport', 'editReport', 'completeStep', 'firstTimerCheckIn', 'addGroupMember', 'removeGroupMember', 'intakeAnswer', 'intakeSave', 'consentSave', 'intakeText',
      'removeFromFlowStep', 'consentLookup', 'consentFix', 'consentLink', 'recheck', 'busConsentCheck', 'doorSearch', 'reassignStep', 'intakeMark', 'unclearMark', 'consentApprove', 'consentChoice', 'phoneEdit', 'rosterRefresh', 'profileSet', 'consentClear'];
    caps = Object.fromEntries(types.map((t) => [t, 'live']));
    const mc = ((await call('/settings', 'GET', null, tok)) || {}).ministryConfig || {};
    // New youth forms (the parent of Intakes) only turns on once "Check forms" has filled every Elvanto id: dummy ids here.
    const fields = ['host', 'givenBy', 'attending', 'school', 'allergies', 'conditions', 'medicalNotes', 'parentName', 'parentPhone', 'withParent', 'contactedParent'];
    const options = ['givenByChild', 'attendRegular', 'withParentNo', 'contactedYes', 'demoYouth', 'demoAdults', 'location', ...[6, 7, 8, 9, 10, 11, 12].map((g) => 'grade' + g),
      ...['Anaphylaxis', 'Asthmatic', 'Dairy Intolerance', 'Egg Allergy', 'Gluten Intolerance', 'Lactose Intolerance', 'Nut Allergy', 'Penicilin Allergy', 'Skin Allergy', 'Sugar Allergy', 'Wheat Allergy'].map((l) => 'allergy:' + l),
      ...['ADHD', 'Autism/Aspergers', 'Diabetes Type 1', 'Epilepsy'].map((l) => 'condition:' + l)];
    const filled = (ks) => Object.fromEntries(ks.map((k) => [k, 'shot']));
    await call('/settings', 'PATCH', { ministryConfig: { ...mc,
      modules: { ...(mc.modules || {}), busMinistry: true, newYouthForms: 'on', intakeAdmin: 'on', flows: 'on', liveLink: true, busConsentForm: true },
      elvanto: { ...(mc.elvanto || {}), baseUrl: 'https://sampleton.elvanto.com.au', studentFormId: uid('fa', 1), parentFormId: uid('fa', 2), fields: filled(fields), options: filled(options), peopleFlowPrefix: 'Brisbane - Youth - New People', consentFlowPrefix: 'Brisbane - Youth - Parent Consent' } } }, tok);
    await claim(0);

    // Two YS youths with no grade (a lifegroup import is how they arise): Jay is linked to Elvanto, Ruby is not.
    const weeks = ['2026-11-06', '2026-11-13', '2026-11-20'];
    await call('/import/group-csv', 'POST', { filename: 'shot-lg.csv', groups: [{ name: 'Junior Girls - Sample Alpha', meetings: weeks,
      members: [['Jay', 'Sample'], ['Ruby', 'Codeman']].map(([first_name, last_name]) => ({ first_name, last_name, attendance: [true, true, true] })) }] }, tok);
    const students = await call('/students', 'GET', null, tok);
    const jay = students.find((s) => s.firstName === 'Jay' && s.lastName === 'Sample');
    const ruby = students.find((s) => s.firstName === 'Ruby' && s.lastName === 'Codeman');

    // Elvanto people: Jay (matched by hand), and four Unmatched rows that lack a grade, a gender or both.
    const person = (n, firstName, lastName, gender, grade) => ({ personId: P(n), firstName, lastName, gender, grade, kind: 'student' });
    await push('roster', { rows: [person(1, 'Jayden', 'Sample', 'male', null), person(2, 'Avery', 'Dummyton', null, 9), person(3, 'Charlie', 'Codeman', 'female', null),
      person(4, 'Morgan', 'Sample', null, null), person(5, 'Alexandrina', 'Codeman-Dummyton-Sample', null, null)] });
    await call('/link/admin/roster/' + P(1), 'POST', { studentId: jay.id }, tok);

    // Drop home forms the console could not match.
    await push('busConsentForms', { checkedAt: new Date().toISOString(), rows: [['Sasha', 'Sample'], ['Frankie', 'Dummyton'], ['Alexandrina', 'Codeman-Dummyton-Sample']].map(([first, last], i) => ({
      submissionId: uid('bc', i + 1), childIndex: 0, submittedAt: new Date(Date.now() - (i + 2) * 864e5).toISOString(), first, last, grade: 9, gender: 'female', mobile: '0400000001', school: 'Test State High',
      address: { line1: `${i + 1} Example Road`, line2: '', postcode: '4000', city: 'Sampleton', state: 'QLD' }, parentName: 'Jo Sample', parentPhone: '0400000002', pickup: true, pickupBy: '' })) });

    // Consent hub. The console's standing copy is there, so the page does not queue lookups of its own. Mismatches: one form that differs, and four
    // profiles whose own answers clash (rev 37).
    for (const kind of ['unlinked', 'forms']) await push('consentSnapshot', { kind, total: 0, rows: [] });
    const dmy = (n) => day(n).split('-').reverse().join('/'), side = (consentDate, total = '', optOuts = []) => ({ consentDate, total, optOuts });
    const mis = (n, name, profile, o) => ({ subId: uid('5e', n), personId: P(500 + n), name, submitted: day(-20), diffs: [], form: profile, profile, ...o });
    const assumed = { notReceived: dmy(-22), seen: '0123456789abcdef' };
    const mismatches = [mis(1, 'Quinn Sample', side('', '', []), { diffs: ['consent date'], submitted: day(0), form: side(dmy(-1)) }), mis(2, 'Taylor Dummyton', side(dmy(-20)), assumed),
      mis(3, 'Alexandrina Codeman-Dummyton-Sample', side('', dmy(-20)), assumed), mis(4, 'Drew Codeman', side(dmy(-20), '', ['Contact with my child']), assumed),
      mis(5, 'Jesse Sample', side(dmy(-30), dmy(-20)), { bothDates: true }), mis(6, 'Reese Dummyton', side(dmy(-30), dmy(-20)), { ...assumed, bothDates: true })];
    await push('consentSnapshot', { kind: 'mismatches', total: mismatches.length, rows: mismatches });
    const step = (key, action, role, text, state, sms = null) => ({ key, action, role, text, state, alone: false, locked: false, sms, alts: [] });
    const family = (n, child, parent, status, done, holds = []) => {
      const sub = uid('5b', n), psub = uid('5c', n);
      return { key: sub, status, title: child, holds, fromApp: true, siblings: [], match: { kind: 'exact', parentSub: psub, options: [] }, forms: { student: null, parent: null }, verdicts: [],
        profiles: { student: { id: P(100 + n), name: child, archived: false }, parent: { id: P(200 + n), name: parent, archived: false } }, grade: null, gender: null, age: null,
        steps: [step(`approve:student:${sub}:h0`, 'approveNew', 'student', 'Approve the student form', done ? 'done' : 'todo'),
          step(`complete:parent:${psub}:${sub}`, 'completeStep', 'parent', `Text ${parent.split(' ')[0]} (ends 003)`, status === 'done' ? 'done' : done ? 'todo' : 'wait', { name: parent, last3: '003' })],
        extras: [], kept: [], dropped: [], links: [] };
    };
    await push('intakePlan', { date: lastFri(), cut: false, inputs: null, rows: [
      family(1, 'Ava Sample', 'Jo Sample', 'ready', false), family(2, 'Liam Dummyton', 'Kim Dummyton', 'ready', false),
      family(3, 'Noah Codeman', 'Pat Codeman', 'ready', true), family(4, 'Ella Sample', 'Lee Sample', 'ready', true),
      family(5, 'Mia Dummyton', 'Sam Dummyton', 'needs-you', false, [{ role: 'student', text: 'Check the match' }]),
      family(6, 'Isla Codeman', 'Ash Codeman', 'done', true)] });
    const cId = P(301);
    await push('consentPlan', { date: day(-7), cut: false, rows: [{ key: cId, status: 'ready', title: 'Harper Sample', holds: [], outcome: 'Contact allowed',
      consent: { ymd: day(-9), contact: true, total: '' }, consentNote: '', textedOn: day(-12), profiles: { student: { id: cId, name: 'Harper Sample', archived: false } },
      steps: [step(`consent:student:${cId}`, 'consentFix', 'student', 'Record consent', 'todo')], links: [] }] });
    const people = { flowId: uid('f1', 1), flowName: 'Brisbane - Youth - New People 2026', stepId: uid('f5', 1), stepName: 'Step 0 - wait 7 days', stepOrder: 1 };
    const parents = { flowId: uid('f1', 2), flowName: 'Brisbane - Youth - Parent Consent 2026', stepId: uid('f5', 2), stepName: 'Step 1 - Text parent', stepOrder: 1 };
    const flowRow = (n, flow, name, o) => ({ ...flow, rowId: uid('f7', n), personId: P(400 + n), name, due: day(0), assignedTo: '', consent: 'unknown', ...o });
    await push('flows', { steps: [people, parents], rows: [
      flowRow(1, people, 'Riley Sample', { grade: 9, gender: 'female', textedOn: null }),
      flowRow(2, people, 'Casey Dummyton', { grade: 10, gender: 'male', consent: 'contact', textedOn: null }),
      flowRow(3, people, 'Jordan Codeman', { grade: 8, gender: 'female', consent: 'ok', textedOn: null }),
      flowRow(4, parents, 'Robin Sample', {}), flowRow(5, parents, 'Alex Dummyton', {}),
      flowRow(6, parents, 'Alexandrina Codeman-Dummyton-Sample', {})] });
    await claim(0);
    return Date.now();
  }

  const wait = (p, ms) => p.waitForTimeout(ms);
  const matching = async (p) => { await claim(0); await ev(p, "LINK.adm = null; _lkGoMatch('none')"); await wait(p, 2500); };
  const working = async (p) => { await claim(0); await ev(p, "Cache.clear(); go('admin')"); await wait(p, 800); await ev(p, "switchAdminTab('working')"); await wait(p, 2500); };
  const sheet = async (p, k) => { await working(p); await ev(p, `_awOpen('${k}')`); await wait(p, 1500); };
  const ngRow = (p, name) => p.locator('#aw-ng .li', { hasText: name });
  const hub = async (p) => {
    await claim(0);
    await ev(p, "{ const t = document.getElementById('toast'); if (t) t.click(); } LINK.ik = null; go('link-intake')"); await wait(p, 3000);
    await ev(p, "_hubSetWk('all')");
  };
  const folds = (p, keys) => ev(p, `{ _ik().hubOpen = ${JSON.stringify(Object.fromEntries(keys.map((k) => [k, true])))}; _ikDraw(); }`);
  const STAGES = ['form', 'elvanto', 'consent', 'decided', 'done'];
  const card = async (p, name) => { await hub(p); await folds(p, STAGES); await p.locator('#hub-res .li', { hasText: name }).first().click(); await wait(p, 1000); };

  const clearTap = async (p) => { await hub(p); await folds(p, ['need']); await p.locator('#hub-res .li', { hasText: 'Taylor Dummyton' }).getByRole('button', { name: 'Clear' }).click(); await wait(p, 800); };

  let refreshRow;
  const screens = [
    ['2-needsyou-matching', working],
    ['4-drophome-unmatched', (p) => sheet(p, 'unm')],
    ['1-matching-idle', matching],
    ['1-matching-working', async (p) => {
      await matching(p);
      await p.locator('#lk-adm-match .lk-log-row', { hasText: 'Morgan Sample' }).getByRole('button', { name: 'Refresh', exact: true }).click();
      await wait(p, 800); refreshRow = await lease('rosterRefresh'); await wait(p, 4000);
    }],
    ['1-matching-done', async (p) => {
      await push('rosterRows', { requestId: refreshRow.id, rows: [{ personId: P(4), firstName: 'Morgan', lastName: 'Sample', gender: 'female', grade: 10, kind: 'student' }], gone: [] });
      await result({ id: refreshRow.id, outcome: 'planned' }); await wait(p, 5000);
    }],
    ['3-nograde-idle', (p) => sheet(p, 'ng')],
    ['3-nograde-unlinked-saved', async (p) => { await sheet(p, 'ng'); await ngRow(p, 'Ruby Codeman').locator('select[aria-label="Grade"]').selectOption('9'); await wait(p, 2500); }],
    ['3-nograde-differs', async (p) => {
      await sheet(p, 'ng');
      await ngRow(p, 'Jay Sample').locator('select[aria-label="Grade"]').selectOption('9'); await wait(p, 1200);
      const row = await lease('profileSet');
      await push('rosterRows', { requestId: row.id, rows: [{ personId: P(1), firstName: 'Jayden', lastName: 'Sample', gender: 'male', grade: 8, kind: 'student' }], gone: [] });
      await result({ id: row.id, outcome: 'refused', reason: 'value-differs', detail: 'Year 8' }); await wait(p, 5000);
    }],
    // Busy: a grade picked on a Matching row, claimed by the pretend console and not yet answered.
    ['3-grade-sending', async (p) => {
      await matching(p);
      await p.locator('#lk-adm-match .lk-log-row', { hasText: 'Charlie Codeman' }).locator('select[aria-label="Grade"]').selectOption('9'); await wait(p, 1200);
      await lease('profileSet'); await wait(p, 4000);
    }],
    ['5-hub-stages', async (p) => { await hub(p); await folds(p, STAGES); }],
    ['5-hub-needs-action', async (p) => { await hub(p); await folds(p, ['need']); }],
    ['8-hub-mismatches', async (p) => { await hub(p); await folds(p, ['need']); await p.locator('#hub-res .li', { hasText: 'Quinn Sample' }).first().scrollIntoViewIfNeeded(); }],
    ['8-hub-clear-confirm', clearTap],
    ['8-hub-cleared', async (p) => {
      await clearTap(p); await ev(p, '_ikFixGo()'); await wait(p, 1200);
      const row = await lease('consentClear'); await result({ id: row.id, outcome: 'sent', sentLogKey: 'clearNotReceived:ys:' + P(502) + ':01234567' }); await wait(p, 5000);
    }],
    ['5-hub-parents-closed', hub],
    ['5-hub-parents-open', async (p) => { await hub(p); await folds(p, ['parents']); }],
    ['5-hub-waiting-card', (p) => card(p, 'Riley Sample')],
    ['6-hub-takeoff-card', (p) => card(p, 'Casey Dummyton')],
    ['6-hub-takeoff-confirm', async (p) => { await card(p, 'Casey Dummyton'); await p.getByRole('button', { name: 'Take off New People' }).click(); await wait(p, 800); }],
    ['7-hub-complete-step0', (p) => card(p, 'Jordan Codeman')],
  ];
  return { seed, screens };
};
