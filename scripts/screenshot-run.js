// Screenshot run + layout lint (layout round, Dec 2026; cut down from the camp app's). One memory-mode instance of THIS
// worktree (port 4296), admin login (--login=admin|qo|quad; quad = the shared Junior Girls login and its PIN screens only), widths 390,430 (--widths=390,430,820,1280).
// node scripts/screenshot-run.js [outDir] [--only=screen[,screen]:width] [--login=admin|qo|quad] [--widths=a,b]   (default outDir C:/Users/ThomasPC/wt/ys-layout-shots/after/)
// --hub: the rev 36 hub round's scenes and seed instead (screenshot-hub.js), admin only.
// Files: <screen>-<width>.png, index.json, layout-lint.json. The server is stopped by PID at the end / on error.
// Hard data is fictional (Sample, Dummyton, Codeman), memory mode only, added through the API after login.
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || 'C:/Users/ThomasPC/AppData/Local/ms-playwright';
const { chromium } = require(process.env.PLAYWRIGHT_DIR || 'C:/dev/hub-c1/node_modules/playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { layoutLint } = require('./layout-lint');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const only = (args.find((a) => a.startsWith('--only=')) || '').slice(7);
const OUT = (args.find((a) => !a.startsWith('--')) || 'C:/Users/ThomasPC/wt/ys-layout-shots/after/').replace(/\\/g, '/').replace(/\/?$/, '/');
const argOf = (n) => (args.find((a) => a.startsWith('--' + n + '=')) || '').slice(n.length + 3);
const PORT = Number(argOf('port') || 4296), B = `http://127.0.0.1:${PORT}`; // --port: several runs side by side
const LOGIN = argOf('login') || 'admin';
const LOGIN_EMAIL = { admin: 'admin', qo: 'oversightjuniorgirls', quad: 'juniorgirls' }[LOGIN]; // the seeded g79 demo logins, same demo password
if (!LOGIN_EMAIL) throw new Error('--login must be admin, qo or quad');
const WIDTHS = { 390: 844, 430: 932, 820: 1180, 1280: 800 }; // phone, phone, iPad (touch), PC (mouse)
const WIDTH_LIST = (argOf('widths') || '390,430').split(',').map(Number);
if (WIDTH_LIST.some((w) => !WIDTHS[w])) throw new Error('--widths takes 390, 430, 820, 1280');
const SYNC = 'screenshot-run-sync-token-not-real-0123456789';
const index = [], lint = [];
let proc, PW = null, HARD = [], setPin;

function start() {
  proc = spawn(process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), 'src/index.ts'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    env: { ...process.env, PORT: String(PORT), PERSISTENCE: 'memory', LINK_SYNC_TOKEN: SYNC, SESSION_SECRET: 'screenshot-run-demo-secret-not-real-0123456789' },
  });
  const read = (b) => { const m = /password (\S+)/.exec(String(b)); if (m && !PW) PW = m[1]; };
  proc.stdout.on('data', read); proc.stderr.on('data', read);
}
function stop() { try { if (proc && proc.pid) spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} } // by PID only
async function waitUp() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(B + '/health')).ok && PW) return; } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('server did not start (or no password in the log)');
}
async function call(p, method, body, tok) {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (!r.ok) console.warn(`seed: ${method} ${p} -> ${r.status} ${String(t).slice(0, 160)}`);
  return j;
}
// Hard people: renamed seed grade-8 students (so they have attendance and show on Health), a long-named leader, two leaders
// on one student, and the "assumed" consent line through a roster push (notReceivedOn set, no flag). Names start "Aa" to sort first.
async function seed() {
  const tok = (await call('/auth/login', 'POST', { email: 'admin', password: PW })).token;
  if (HUB) return HUB.seed(tok);
  const st = await call('/settings', 'GET', null, tok);
  const mc = (st && st.ministryConfig) || {};
  // newYouthForms needs Elvanto forms set up, so New person stays off; Check-in follows it (missing = newYouthForms).
  await call('/settings', 'PATCH', { ministryConfig: { ...mc, modules: { ...(mc.modules || {}), busMinistry: true, notices: 'on', checkin: 'on', idChecks: 'on' } } }, tok);
  const all = await call('/students', 'GET', null, tok);
  const g8 = (Array.isArray(all) ? all : []).filter((s) => s.grade === 8 && (s.svcAttended > 0 || s.prevSvcAttended > 0));
  const names = [
    ['Aaliyah-Josephine', 'Dummyton-Featherstonehaugh'], // long first and last name
    ['Aaron-Maximilian', 'Sample-Codeman'], // longest consent line (assumed, as of)
    ['Abigail', 'Codeman-Dummyton'], // two leaders
  ];
  HARD = [];
  for (const [i, [f, l]] of names.entries()) {
    const s = g8[i]; if (!s) break;
    await call('/students/' + s.id, 'PATCH', { firstName: f, lastName: l, mobile: '0400000001', parentPhone: '0400000002' }, tok); // fake numbers: the call sheet and phone edit
    HARD.push({ id: s.id, firstName: f, lastName: l, gender: s.gender });
  }
  const L1 = await call('/leaders', 'POST', { fullName: 'Bartholomew-Alexander Codeman-Dummyton', gender: HARD[2] && HARD[2].gender, grades: [8] }, tok);
  const L2 = await call('/leaders', 'POST', { fullName: 'Sample Dummyton', gender: HARD[2] && HARD[2].gender, grades: [8] }, tok);
  for (const L of [L1, L2]) if (L && L.id && HARD[2]) await call('/connections', 'POST', { studentId: HARD[2].id, leaderId: L.id }, tok);
  if (L1 && L1.id && HARD[0] && HARD[0].gender === HARD[2].gender) await call('/connections', 'POST', { studentId: HARD[0].id, leaderId: L1.id }, tok);
  // A rev-29 console with phoneEdit live, so the student sheets draw Edit (7 Dec: the edit row was never shot, so its tight rows were missed).
  const c = await fetch(B + '/sync/claim', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + SYNC },
    body: fs.readFileSync(path.join(ROOT, 'src/tests/fixtures/elvanto-link/claim-request-rev29.json'), 'utf8').replace('"max": 6', '"max": 0') });
  if (!c.ok) console.warn('seed: claim ->', c.status, (await c.text()).slice(0, 160));
  const day = new Date().toISOString().slice(0, 10);
  const r = await fetch(B + '/sync/push/roster', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + SYNC },
    body: JSON.stringify({ contractVersion: 1, consoleId: '8f5a1c2e-0000-4000-8000-000000000001', takenAt: new Date().toISOString(),
      rows: HARD.map((h, i) => ({ personId: `9e000000-0000-4000-8000-00000000000${i + 1}`, firstName: h.firstName, lastName: h.lastName, gender: h.gender, grade: 8, kind: 'student', consentOn: day, notReceivedOn: day })) }) });
  if (!r.ok) console.warn('seed: roster push ->', r.status, (await r.text()).slice(0, 160));
  const ro = await call('/link/admin/roster', 'GET', null, tok);
  const rows = Array.isArray(ro) ? ro : (ro && ro.rows) || [];
  console.log(`seed: ${HARD.length} hard students, roster matched ${rows.filter((x) => x.studentId).length}/${rows.length}`);
  await seedBus(tok);
  await seedIdChecks(tok);
  await seedSignIns(tok);
  return Date.now();
}
// Drop home: three cars (one long name, to see the car pills wrap), each with a leader, and four seed students to move about
// (not walk-ins: those would put a "New people" card on the other screens).
let DRIVER;
async function seedBus(tok) {
  const d = new Date(), pad = (n) => String(n).padStart(2, '0');
  const q = `?now=${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  await call('/settings', 'PATCH', { ministryConfig: { busMinistry: { churchAddress: '1 Church Road, Sampleton QLD', churchPlaceId: 'shot-church' } } }, tok);
  const cars = [];
  for (const [i, name] of ['Blue car', 'Frogs Van', 'Featherstonehaugh-Codeman Van'].entries()) {
    const leader = await call('/leaders', 'POST', { fullName: ['Sarah Codeman', 'James Sample', 'Priya Dummyton'][i], gender: i === 1 ? 'male' : 'female', grades: [9] }, tok);
    const car = await call('/bus/vehicles' + q, 'POST', { name, plate: null, seats: 6, kind: 'car', endsAt: 'church', endsAddress: null, endsPlaceId: null, requestId: require('crypto').randomUUID() }, tok);
    cars.push({ vehicleId: car.id, leaderId: leader.id });
  }
  const run = await call('/bus/run' + q, 'GET', null, tok);
  for (const c of cars) {
    c.id = ((run.vehicles || []).find((v) => v.vehicleId === c.vehicleId) || {}).id;
    await call(`/bus/run/vehicles/${c.id}${q}`, 'PATCH', { leaderIds: [c.leaderId] }, tok);
  }
  DRIVER = cars[0].leaderId;
  const riders = (await call('/students', 'GET', null, tok)).filter((s) => s.grade && s.gender === 'female' && !HARD.some((h) => h.id === s.id)).slice(0, 4);
  if (riders.length < 4) console.warn(`seed: only ${riders.length} drop home riders`);
  for (const [i, s] of riders.entries()) {
    const r = await call('/bus/riders' + q, 'POST', { studentId: s.id, newAddress: { address: `${i + 3} Example Road, Sampleton QLD`, placeId: 'shot-' + i } }, tok);
    await call(`/bus/riders/${r.id}/move${q}`, 'POST', { runVehicleId: cars[i < 3 ? 0 : 1].id }, tok);
  }
}
// The Undo toast from bus-undo stays up while the mouse rests on it: tap it away before the next picture.
const noToast = (p) => ev(p, "{ const t = document.getElementById('toast'); if (t) t.click(); }");
const myCar = async (p) => { await noToast(p); await p.evaluate((id) => { localStorage.setItem('yap_leader_id', id); BUS.iamAsked = true; BUS.tab = 'mycar'; BUS.myCar = null; BUS.view = null; go('bus'); }, DRIVER); await p.waitForSelector('.bus-cars', { timeout: 10000 }); };
const busTray = async (p) => { await ev(p, "BUS.iamAsked = true; BUS.tab = 'board'; BUS.view = null; go('bus')"); await p.locator('.bus-kchip[aria-label^="Move "]').first().click(); };
// Login activity > Leaders: one phone per reason alerts are not on, plus a phone with nobody picked (no VAPID keys here, so never "on").
async function seedSignIns(tok) {
  const kids = await call('/students', 'GET', null, tok), gradeOf = { g79: 9, b79: 9, g1012: 11, b1012: 11 };
  for (const l of ICL) { // the list shows only leaders with students
    const s = kids.find((k) => k.grade === gradeOf[l.quad] && (k.gender === 'female') === l.quad.startsWith('g'));
    if (s) await call('/connections', 'POST', { studentId: s.id, leaderId: l.id }, tok);
  }
  const d = await call('/admin/leader-activity', 'GET', null, tok), LOGIN_OF = { g79: 'juniorgirls', b79: 'juniorguys', g1012: 'seniorgirls', b1012: 'seniorguys' };
  const says = [{ notif: 'denied' }, { notif: 'none', home: false }, { notif: 'granted' }, { notif: 'default' }, {}];
  const ls = (d.leaders || []).filter((l) => LOGIN_OF[l.quad]);
  const go = (email, i, o) => call('/auth/login', 'POST', { email, password: PW, deviceId: 'shot-' + i, deviceLabel: i % 2 ? 'Android · Chrome' : 'iPhone · Safari', ...o });
  for (const [i, l] of ls.entries()) if (i % 6) await go(LOGIN_OF[l.quad], i, { iam: l.id, ...says[i % 6 - 1] });
  await go('juniorgirls', 98, { iam: null });
}
// Leaders Discipleship (Dec 2026): 8 fictional leaders, two per group, ticked for the admin and for the g79 quad oversight login.
// ICL = [{ id, name, quad }] for the seeds. A 60-character unbroken name and a markup name exercise the matrices.
let ICL = [];
async function seedIdChecks(tok) {
  const spec = [
    ['Gina Sample', 'female', [9], 'g79'], ['Ovie-Dummyton-Codeman-Sample-Dummyton-Codeman-Sample-Dummyton-Cod', 'female', [8], 'g79'],
    ['Sam Dummyton', 'male', [9], 'b79'], ['<b>Sample</b> Codeman', 'male', [7], 'b79'],
    ['Sue Codeman', 'female', [11], 'g1012'], ['Bea Dummyton', 'female', [12], 'g1012'],
    ['Abe Sample', 'male', [11], 'b1012'], ['Gus Codeman', 'male', [10], 'b1012'],
  ];
  ICL = [];
  for (const [fullName, gender, grades, quad] of spec) {
    const L = await call('/leaders', 'POST', { fullName, gender, grades }, tok);
    if (L && L.id) ICL.push({ id: L.id, name: fullName, quad });
  }
  const users = await call('/accounts/users', 'GET', null, tok);
  const list = Array.isArray(users) ? users : (users && users.users) || [];
  const jg = list.find((u) => u.email === 'juniorgirls');
  setPin = (pin) => call(`/accounts/users/${jg.id}/pin`, 'PUT', { pin, name: 'Quinn Sample-Dummyton' }, tok);
  await setPin('2580');
  const ids = [list.find((u) => u.email === 'admin'), list.find((u) => u.email === 'oversightjuniorgirls'), jg].filter(Boolean).map((u) => u.id);
  for (const userId of ids) await call('/id-checks/access', 'PUT', { userId, leaderIds: ICL.map((l) => l.id), on: true }, tok);
  console.log(`seed: ${ICL.length} ID Checks leaders ticked for ${ids.length} logins`);

  // Five finished checks with gift picks (admin is ticked for all of them), so the editor's Last time line and the Gifts tab have data.
  const PICKS = [[['helps', 'mercy'], ['teaching'], ['prophecy', 'healing']], [['leadership'], ['evangelism', 'faith'], []], [['shepherding'], [], ['tongues']], [['administration', 'giving'], ['wisdom'], ['other']], [['prophecy'], ['intercession'], ['discernment']]];
  const dayAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  for (let i = 0; i < PICKS.length && i < ICL.length; i++) {
    const [p1, p2, p3] = PICKS[i];
    const ans = { gifts01: { asked: true, note: '', picks: p1 }, gifts02: { asked: p2.length > 0, note: '', picks: p2 }, gifts03: { asked: p3.length > 0, note: '', picks: p3 } };
    await call('/id-checks/entries/' + require('crypto').randomUUID(), 'PUT', { leaderId: ICL[i].id, kind: 'check', heldOn: dayAgo(14 + i), finished: true, content: { answers: ans, nextTime: '' } }, tok);
  }


  // Lifegroups tab: one group import, 12 lifegroups x 10 Fridays, leaders from ICL tagged "(leader)". Gina ends on 3 misses (flagged);
  // Sue (Snr girls) also turns up at a Jnr girls group (a visitor under g79); Ovie is the 60-character name; <b>Sample</b> is the markup name.
  {
    const weeks = Array.from({ length: 10 }, (_, i) => new Date(Date.UTC(2026, 2, 6 + 7 * i)).toISOString().slice(0, 10));
    const nm = (q) => (ICL.find((l) => l.name.startsWith(q)) || {}).name;
    const plan = [
      ['Junior Girls - Sample Alpha', ['Gina', 'Ovie']], ['Junior Girls - Sample Beta', ['Gina', 'Sue']], ['Junior Girls - Sample Gamma', ['Ovie']],
      ['Junior Guys - Dummyton Alpha', ['Sam', '<b>']], ['Junior Guys - Dummyton Beta', ['Sam']], ['Junior Guys - Dummyton Gamma', ['<b>']],
      ['Senior Girls - Codeman Alpha', ['Sue', 'Bea']], ['Senior Girls - Codeman Beta', ['Bea']], ['Senior Girls - Codeman Gamma', ['Sue']],
      ['Senior Guys - Sample Alpha', ['Abe', 'Gus']], ['Senior Guys - Sample Beta', ['Abe']], ['Senior Guys - Sample Gamma', ['Gus']],
    ];
    const groups = plan.map(([name, who], gi) => ({
      name, meetings: weeks,
      members: [
        ...[1, 2].map((n) => ({ first_name: `Youth${gi}x${n}`, last_name: 'Sample', attendance: weeks.map((_, wi) => (wi + n + gi) % 4 !== 0) })),
        ...who.map((q, li) => {
          const att = weeks.map((_, wi) => {
            if (q === 'Gina') return wi < 7;                    // last 3 weeks missed: flagged
            if (q === 'Ovie') return wi % 2 === 0;              // about half
            if (q === 'Sue' && gi === 1) return wi % 3 === 0;   // a visitor at a Jnr group, now and then
            if (wi < 2 && li === 1) return null;                // not on the roll for the first two weeks
            return (wi * 3 + gi + li) % 5 !== 0;
          });
          return { first_name: `${nm(q)} (leader)`, last_name: '(leader)', attendance: att };
        }),
      ],
    }));
    await call('/import/group-csv', 'POST', { groups, filename: 'ld-lg-seed.csv' }, tok);
  }
}
async function login(page) {
  await page.goto(B, { waitUntil: 'networkidle' });
  await page.fill('#lemail', LOGIN_EMAIL); await page.fill('#lpw', PW);
  await page.evaluate(() => doLogin());
  await page.waitForTimeout(2000);
}
async function shot(page, screen, w, how) {
  const file = `${screen}-${w}.png`;
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  await page.waitForTimeout(200);
  await page.screenshot({ path: OUT + file, fullPage: true, animations: 'disabled' }); // or an iPad/PC sheet is caught half faded in
  for (const f of await page.evaluate(layoutLint).catch((e) => [{ rule: 'error', sel: String(e).slice(0, 120) }])) lint.push({ shot: file, screen, width: w, ...f });
  index.push({ file, screen, login: LOGIN, width: w, how });
}
const wrap = async (what, fn) => { try { await fn(); } catch (e) { index.push({ error: what, message: String(e).split('\n')[0].slice(0, 200) }); } };
const ev = (page, js) => page.evaluate(js);
const pickGrade8 = async (page) => { const b = page.locator('.ph .gs-seg button', { hasText: /^\s*8\s*$/ }).first(); if (await b.count()) { await b.click(); await page.waitForTimeout(600); } };
// The first hard student this login may open (HARD[0] is a boy: not the Junior Girls oversight's).
const ownHard = () => (HARD[LOGIN === 'qo' ? 1 : 0] || {}).id;
// --login=qo skips what only an admin can reach (and the boy's sheet): those came out as Home, a stuck spinner or an error.
const QO_SKIP = /^(admin-|aw-|preview-|console-link$|ld-assign$|student-hard1$|audit$|new-person$)/;
// The page painted while the matching reads answer 500; the route is taken off again before the next screen.
const failing = async (page, match, js) => {
  await page.route(match, (r) => r.fulfill({ status: 500, json: { error: { message: 'shot' } } }));
  try { await ev(page, js); await page.getByText('Could not load.').waitFor({ timeout: 10000 }); } finally { await page.unroute(match); }
};
// Y4 / Y25: states the memory seed cannot make: a status reply with lifegroups 2 days old, and three students with no grade or
// gender in the /students reply (the seed's own gradeless lifegroup youths are left out, so the sheet is three rows). The route is taken off again once Is it working? has painted.
const workingWith = async (p, match, change) => {
  await p.route(match, async (r) => { const res = await r.fetch({ headers: { ...r.request().headers(), 'if-none-match': '' } }), headers = res.headers(); delete headers.etag; await r.fulfill({ response: res, headers, json: change(await res.json()) }); }); // no 304 to change, no ETag to keep the changed body under
  try { await ev(p, "Cache.clear(); go('admin')"); await p.waitForTimeout(800); await ev(p, "switchAdminTab('working')"); await p.waitForTimeout(2500); }
  finally { await p.unroute(match); }
};
const staleStatus = (p) => workingWith(p, '**/link/status', (j) => ({ ...j, staleLists: [{ kind: 'groups', takenAt: new Date(Date.now() - 49 * 36e5).toISOString() }] }));
const noGrade = (p) => workingWith(p, '**/students', (j) => [...j.filter((s) => s.grade != null && s.gender), ...[['Ruby', 'Codeman', { grade: null }], ['Jay', 'Sample', { gender: null }], ['Ari', 'Dummyton', { grade: null, gender: null }]]
  .map(([firstName, lastName, o]) => ({ ...j[0], id: 'ng-' + firstName, firstName, lastName, grade: 9, gender: 'female', ...o }))]);
// [screen, async (page) => void]: each one starts from a fresh navigation
const SCREENS = [
  ['home', (p) => ev(p, "go('home')")],
  ['students-health', async (p) => { await ev(p, "go('students')"); await p.waitForTimeout(800); await ev(p, "_stuSetView('health')"); await pickGrade8(p); }],
  ['students-mine', async (p) => { await ev(p, "go('students')"); await p.waitForTimeout(800); await ev(p, "_stuSetView('mine')"); await pickGrade8(p); }],
  ['students-all', async (p) => { await ev(p, "go('students')"); await p.waitForTimeout(800); await ev(p, "_stuSetView('all')"); await pickGrade8(p); }],
  ...[0, 1, 2].map((i) => [`student-hard${i + 1}`, async (p) => { await ev(p, "go('students')"); await p.waitForTimeout(600); await p.evaluate((id) => showStudentDetail(id), HARD[i] && HARD[i].id); }]),
  // 7 Dec: states behind a tap (the round only shot first paints): the call sheet, a phone edit open, the admin tabs.
  ['call-sheet', async (p) => { await ev(p, "go('students')"); await p.waitForTimeout(600); await p.evaluate((id) => callSheet(id), ownHard()); }],
  ['phone-edit', async (p) => { await ev(p, "go('students')"); await p.waitForTimeout(600); await p.evaluate((id) => showStudentDetail(id), ownHard()); await p.waitForTimeout(1500); await ev(p, "_peOpen('mobile')"); }],
  ['notices', (p) => ev(p, "go('notices')")],
  // With nobody picked on the device, Bus opens "Who are you?" once over the Board: shot on its own, then the Board without it.
  ['bus-whoami', (p) => ev(p, "BUS.iamAsked = false; go('bus')")],
  ['bus', (p) => ev(p, "BUS.iamAsked = true; go('bus')")],
  ['bus-howto', (p) => ev(p, "BUS.iamAsked = true; go('bus'); busHowTo()")],
  // Jan round (Y5, Y18, Y39, Y9, Y21). The logged car and the kept answer are set on this phone only: the server keeps no such state to undo.
  ['bus-tray', busTray],
  ['bus-undo', async (p) => { await busTray(p); await tapText(p, 'Not coming tonight'); await p.getByText('is not coming tonight').waitFor({ timeout: 10000 }); }],
  ['mycar-pills', myCar],
  ['mycar-logged', async (p) => { await myCar(p); await ev(p, "BUS.myCar.log = { savedAt: new Date().toISOString().slice(0, 11) + '21:31:00', note: '', stale: false }; renderBus()"); }],
  ['bus-addcar', async (p) => { await noToast(p); await ev(p, "BUS.iamAsked = true; go('bus'); BUS.tab = 'board'; renderBus()"); await p.waitForTimeout(800); await ev(p, 'busCarSheet()'); }],
  ['checkin-kept', async (p) => {
    await p.route('**/bus/lift?**', (r) => r.fulfill({ json: r.request().method() === 'GET' ? { name: 'Zara K', address: { id: 'a1', label: 'Home', address: '4 Example Street, Sampleton QLD' } } : { ok: true, placed: 'car', kept: true } }));
    try { await ev(p, "go('link-checkin')"); await p.waitForTimeout(800); await ev(p, "_busAddrConfirm({ personId: 'shot' }, 'Zara K')"); await tapText(p, 'Confirm'); await p.getByText("Already on tonight's list").waitFor({ timeout: 10000 }); }
    finally { await p.unroute('**/bus/lift?**'); }
  }],
  ['new-person', (p) => ev(p, 'nyOpen()')],
  ['audit', (p) => ev(p, "go('ca-week')")],
  ['checkin', (p) => ev(p, "go('link-checkin')")],
  ['console-link', async (p) => { await ev(p, "go('admin')"); await p.waitForTimeout(800); await ev(p, "switchAdminTab('working')"); }],
  // Admin health round (10 Dec): Is it working? rows (console-link above) and three of its sheets; Connect (sticky M/F filters), Birthdays.
  ...[['aw-log', 'log'], ['aw-sys', 'sys'], ['aw-pc', 'pc']].map(([n, k]) => [n, async (p) => { await ev(p, "go('admin')"); await p.waitForTimeout(800); await ev(p, "switchAdminTab('working')"); await p.waitForTimeout(1500); await ev(p, `_awOpen('${k}')`); }]),
  ['connect', (p) => ev(p, "go('leaders')")],
  ['admin-working-stale', staleStatus],
  ['admin-working-stale-sheet', async (p) => { await staleStatus(p); await ev(p, "_awOpen('log', 'Elvanto lists')"); }],
  ['admin-nograde', noGrade],
  ['admin-nograde-sheet', async (p) => { await noGrade(p); await ev(p, "_awOpen('ng')"); }],
  // Y11: the same two screens with their reads answering 500.
  ['home-followup-failed', (p) => failing(p, (u) => u.pathname.startsWith('/connections/leader/') || (u.pathname === '/leaders' && u.search.includes('pick=1')), "Cache.clear(); go('home')")],
  ['connect-failed', (p) => failing(p, (u) => u.pathname === '/leaders', "Cache.clear(); go('leaders')")],
  // The seed has no birthdays in range: give the cached students one each over the next 7 weeks, then re-render.
  ['birthdays', async (p) => { await ev(p, "go('birthdays')"); await p.waitForTimeout(1500); await ev(p, "{ for (const k of ['/leaders', '/connections']) Cache.set(k, Cache.getStale(k) || []); const t = new Date(); Cache.set('/students', (Cache.getStale('/students') || []).map((s, i) => { const d = new Date(t.getFullYear() - 13 - (i % 5), t.getMonth(), t.getDate() + 1 + (i * 2) % 50); return { ...s, dateOfBirth: d.toISOString().slice(0, 10) }; })); renderUpcomingBirthdays(); }"); }],
  ...['accounts', 'youthsetup', 'startyear'].map((t) => [`admin-${t}`, async (p) => { await ev(p, "go('admin')"); await p.waitForTimeout(800); await ev(p, `switchAdminTab('${t}')`); }]),
  ['admin-leaders', async (p) => { await ev(p, "go('admin')"); await p.waitForTimeout(800); await ev(p, "switchAdminTab('loginActivity')"); }],
  ['admin-leader-sheet', async (p) => { await ev(p, "go('admin')"); await p.waitForTimeout(800); await ev(p, "switchAdminTab('loginActivity')"); await p.waitForTimeout(1200); await ev(p, "_laLeadOpen((_laLead.leaders.find((r) => r.alerts === 'blocked') || _laLead.leaders[0]).id)"); }],
  ['admin-logins', async (p) => { await ev(p, "go('admin')"); await p.waitForTimeout(800); await ev(p, "switchAdminTab('loginActivity')"); await p.waitForTimeout(500); await ev(p, "_laViewSet('accounts')"); }],
  ['admin-quadpw', async (p) => { await ev(p, "go('admin')"); await p.waitForTimeout(800); await ev(p, "switchAdminTab('accounts')"); await p.waitForTimeout(800); await ev(p, "showSetPassword(_adminData.users.find((u) => u.pin === 'set').id)"); }],
  ['ld-assign', async (p) => { await ev(p, "go('idcheck-grid')"); }],
  ['ld-ic', (p) => ev(p, "go('idchecks')")],
  ['ld-gifts', async (p) => { await ev(p, "go('idchecks')"); await p.waitForTimeout(800); await ev(p, "_icSetTab('gifts')"); }],
  ['ld-lg', async (p) => { await ev(p, "go('idchecks')"); await p.waitForTimeout(800); await ev(p, "_icSetTab('lg')"); }],
  ['ld-editor-gifts', async (p) => { await ev(p, "go('idchecks')"); await p.waitForTimeout(800); await p.evaluate((id) => _icOpenLeader(id), ICL[0] && ICL[0].id); await p.waitForTimeout(1200); await ev(p, "_icNew('check')"); await p.waitForTimeout(800); await ev(p, "_icPick('gifts01', 'teaching')"); await ev(p, "_icGiftOpen('gifts01')"); await ev(p, "document.getElementById('ic-s-gifts').classList.add('open'); document.getElementById('ic-s-gifts').scrollIntoView()"); }],
  ['ld-gifts-focus', async (p) => { await ev(p, "go('idchecks')"); await p.waitForTimeout(800); await ev(p, "_icSetTab('gifts')"); await p.waitForTimeout(1200); await p.evaluate((id) => _icGiftBy('leader', id), ICL[0] && ICL[0].id); }],
  ['ld-gift-update', async (p) => { await ev(p, "go('idchecks')"); await p.waitForTimeout(800); await ev(p, "_icSetTab('gifts')"); await p.waitForTimeout(1200); await p.evaluate((id) => _icGiftUpdate(id), ICL[0] && ICL[0].id); await p.waitForTimeout(800); }],
  ['ld-gifts-filtered', async (p) => { await ev(p, "go('idchecks')"); await p.waitForTimeout(800); await ev(p, "_icSetTab('gifts')"); await p.waitForTimeout(800); await ev(p, "_icSetGroup('g79')"); }],
  ['ld-lg-visitor', async (p) => { await ev(p, "go('idchecks')"); await p.waitForTimeout(800); await ev(p, "_IC.group = 'g79'; _icSetTab('lg')"); }],
  ['ld-lg-filtered', async (p) => { await ev(p, "go('idchecks')"); await p.waitForTimeout(800); await ev(p, "_icSetTab('lg')"); await p.waitForTimeout(1500); await ev(p, "_icLgBy('leader', _IC.lg.data.leaders[0].leaderId); _icLgSortBy('lowest')"); }],
  // Auto run (7 Dec): the two timers under "New youth & consent" (intake switched on in the draft only; the consentweek sheet needs
  // Elvanto forms + a console plan, so it is covered by auto-run.spa.test.ts, not a shot).
  ['admin-autorun', async (p) => { await ev(p, "go('admin')"); await p.waitForTimeout(800); await ev(p, "switchAdminTab('youthsetup')"); await p.waitForTimeout(600); await ev(p, "_setupSet('modules.intakeAdmin', 'on'); _setupSet('autoRun.save.at', '19:45')"); await p.waitForTimeout(600); await ev(p, "(document.getElementById('ar-save') || document.body).scrollIntoView({ block: 'center' })"); }],
  ['admin-setup-dirty', async (p) => { await ev(p, "go('admin')"); await p.waitForTimeout(800); await ev(p, "switchAdminTab('youthsetup')"); await p.waitForTimeout(600); await ev(p, "document.querySelector('.setup-bar').classList.add('dirty')"); }], // the floating Save bar
  // Last, as a preview swaps the session: a shared login with a PIN shows Quad leader login on Connect, opens it, and Exit returns to the admin.
  ['preview-connect', async (p) => { await ev(p, "go('admin')"); await p.waitForTimeout(800); await ev(p, "switchAdminTab('accounts')"); await p.waitForTimeout(800); await ev(p, "enterPreview(_adminData.users.find((u) => u.pin === 'set').id)"); await p.waitForTimeout(1500); await ev(p, "go('leaders')"); }],
  ['preview-ld', async (p) => { await tapText(p, 'Quad leader login'); await tryPin(p, '2580'); }],
  ['preview-ended', async (p) => { await ev(p, 'exitPreview()'); await p.waitForTimeout(1000); if (await p.evaluate(() => localStorage.getItem('yap_pin') || S.user.role !== 'admin')) throw new Error('the PIN session outlived the preview'); }],
];
// Quad leader PIN (0076), in the order a person meets them; typed and tapped, so the run also walks the real flow.
const tapText = (p, t) => p.locator('button:visible', { hasText: new RegExp('^' + t + '$') }).first().click();
const tryPin = async (p, pin) => { await p.fill('#pin-in', pin); await tapText(p, 'Open'); await p.waitForTimeout(700); };
const PIN_SCREENS = [
  ['pin-connect', async (p) => { await setPin('2580'); await ev(p, "go('leaders')"); }],
  ['pin-sheet', async (p) => { await tapText(p, 'Quad leader login'); }],
  ['pin-wrong', async (p) => { await tapText(p, 'Quad leader login'); await tryPin(p, '1999'); }],
  ['pin-ld', async (p) => { await tapText(p, 'Quad leader login'); await tryPin(p, '2580'); }],
  ['pin-ld-lg', async (p) => { await ev(p, "_icSetTab('lg')"); }],
  ['pin-change', async (p) => { await ev(p, "go('idchecks')"); await tapText(p, 'Change PIN'); }],
  ['pin-leader', async (p) => { await p.evaluate((id) => _icOpenLeader(id), ICL[0].id); }],
  ['pin-editor', async (p) => { await ev(p, "_icNew('note')"); }],
  ['pin-exit', async (p) => { await tapText(p, 'Exit'); await p.waitForTimeout(1500); if (await p.evaluate(() => S.page !== 'leaders' || !!localStorage.getItem('yap_pin'))) throw new Error('Exit did not close the PIN session: ' + await p.evaluate(() => S.page + ' ' + !!localStorage.getItem('yap_pin'))); }],
  ['pin-back', async (p) => { await p.goBack(); await p.waitForTimeout(800); if (await p.evaluate(() => S.page) !== 'home') throw new Error('Back after Exit should be Home'); await ev(p, "go('leaders')"); }],
  ['pin-locked', async (p) => { await tapText(p, 'Quad leader login'); for (let i = 0; i < 5; i++) await tryPin(p, '1999'); }],
];
const HUB = args.includes('--hub') ? require('./screenshot-hub')({ call, B, SYNC, ev }) : null;
async function newPage(browser, w) {
  const touch = w <= 1024; // 1280 is the PC: mouse, no touch emulation
  const ctx = await browser.newContext({ viewport: { width: w, height: WIDTHS[w] }, deviceScaleFactor: 2, isMobile: touch, hasTouch: touch });
  const page = await ctx.newPage();
  // 7 Dec: headless Chromium matches (pointer:fine) even with isMobile/hasTouch, so the desktop min-heights applied and the
  // shots did not match an iPhone (the admin tabs were 32 px here, ~20 on the phone). CDP touch emulation makes it coarse.
  if (touch) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    if (!(await page.evaluate(() => matchMedia('(pointer:coarse)').matches))) throw new Error('touch emulation did not give (pointer:coarse)');
  }
  return { ctx, page };
}
// End of night (16 Dec): Friday 20:05, New person on in night mode, both Home cards and the Inactive box open. The server clock is the real one, so the
// three replies the cards read are fixed here (the real route is walked by hand: eon-proto/fix-B-report.md).
async function runNight(browser, w) {
  const { ctx, page } = await newPage(browser, w);
  try {
    await login(page);
    const lead = ['Mia Sample', 'Zoe Dummyton'].map((name, i) => ({ id: 'L' + i, name, personId: 'pL' + i, active: true, grades: [8], gender: 'female' }));
    const row = (id, name, stepName, stepOrder, o = {}) => ({ rowId: id, flowId: 'F1', flowName: 'Brisbane - Youth - New People 2026', stepId: 's' + stepOrder, stepName, stepOrder, personId: 'p' + id, name, due: '2026-12-10', grade: 8, gender: 'female', mobile: '0400000001', consent: 'ok', dnc: false, consentStep: false, currentLeaderId: null, ...o });
    const rows = [row('a', 'Sample, Ella', 'Step 1 - Call', 2, { currentLeaderId: 'L0' }), row('b', 'Featherstonehaugh-Codeman, Wilhelmina', 'Step 2 - Visit', 3, { currentLeaderId: 'L1', grade: 9 }), row('c', 'Dummyton, Georgia', 'Step 3 - Assign a category', 4)];
    const night = { tonight: true, rows: [['n1', 'Ava Sample', 8], ['n2', 'Featherstonehaugh-Codeman Wilhelmina', 9], ['n3', '', 7]].map(([id, name, grade], i) => ({ id, name, grade, gender: 'female', quads: ['g79'], leaderId: i === 1 ? 'L1' : null })) };
    await page.route('**/settings', async (r) => { const res = await r.fetch(), j = await res.json(), m = (j.ministryConfig = j.ministryConfig || {}); m.modules = { ...(m.modules || {}), newYouthForms: 'on', flows: 'on', liveLink: true, newPersonFollowUp: 'night' }; await r.fulfill({ response: res, json: j }); });
    await page.route('**/link/flows', (r) => r.fulfill({ json: { rows, steps: [], leaders: lead, needsAdmin: [] } }));
    await page.route('**/intake/new-people', (r) => r.fulfill({ json: { quads: [], tonight: { n: 0, names: [] }, night } }));
    await page.clock.setFixedTime(new Date('2026-12-18T10:05:00Z'));
    await page.reload(); await page.waitForSelector('#np-night .npn', { timeout: 20000 }); await page.waitForTimeout(1500);
    await ev(page, "_npOdToggle(); _npOdCat({ value: 'inactive' }, 'c')"); await page.waitForTimeout(500);
    await ev(page, "{ const t = document.getElementById('toast'); if (t) t.click(); }"); // the fake clock trips the clock-skew toast
    await shot(page, 'night-home', w, 'night');
  } finally { await ctx.close(); }
}
async function runWidth(browser, w, which) {
  const { ctx, page } = await newPage(browser, w);
  try {
    await login(page);
    for (const [screen, fn] of HUB ? HUB.screens : LOGIN === 'quad' ? PIN_SCREENS : SCREENS) {
      if ((which && !which.includes(screen)) || (LOGIN === 'qo' && QO_SKIP.test(screen))) continue;
      await wrap(`${screen}/${w}`, async () => {
        // Y42: close the last sheet and drop any unsaved Youth Setup draft, or "Discard changes?" covers the later pictures.
        await page.evaluate(() => { try { closeModal(); _setupDraft = null; _setupClean = null; } catch {} });
        await fn(page); await page.waitForTimeout(1500);
        await page.evaluate(() => document.querySelectorAll('details.stu-sec, details#stu-notseen').forEach((d) => { d.open = true; })); // Health folds Stable; out of term every row is under Not seen
        await shot(page, screen, w, screen);
      });
    }
  } finally { await ctx.close(); }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const [oScreens, oWidth] = only ? only.split(':') : [];
  let browser;
  try {
    start(); await waitUp(); const t0 = await seed();
    await new Promise((r) => setTimeout(r, Math.max(0, 62000 - (Date.now() - t0)))); // dnc.ts caches contact states 60 s
    browser = await chromium.launch();
    for (const w of (oWidth ? [Number(oWidth)] : WIDTH_LIST)) {
      if (!WIDTHS[w]) throw new Error('unknown width ' + w);
      await wrap(`width ${w}`, () => runWidth(browser, w, oScreens ? oScreens.split(',') : null));
      if (!HUB && LOGIN !== 'quad' && (!oScreens || oScreens.split(',').includes('night-home'))) await wrap(`night/${w}`, () => runNight(browser, w));
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    stop();
    fs.writeFileSync(OUT + 'index.json', JSON.stringify(index, null, 1));
    fs.writeFileSync(OUT + 'layout-lint.json', JSON.stringify(lint, null, 1));
    const by = {}; for (const f of lint) by[f.rule] = (by[f.rule] || 0) + 1;
    const on = (re) => lint.filter((f) => re.test(f.screen)).length;
    console.log(`layout-lint: ${lint.length} findings ${JSON.stringify(by)}, student sheets ${on(/^student-/)}, Students page ${on(/^students-/)}`);
    console.log(`${index.filter((i) => i.file).length} shots, ${index.filter((i) => i.error).length} errors -> ${OUT}`);
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
