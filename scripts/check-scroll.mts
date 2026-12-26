// Browser check for the rows that are skipped while off screen (perf items 10 and 13): on Students, Health, Connect and
// Check-in, the row under the eye must stay put on a repaint, on Back, and while scrolling up. Memory mode, made-up names.
//   npx tsx scripts/check-scroll.mts [--widths=390,820,1280] [--engines=chromium,webkit] [--page=<another index.html>] [--measure]
// PLAYWRIGHT_DIR must be a Playwright with both browsers installed (default: the one screenshot-run.js uses).
// --measure prints each row type's real inside height (the numbers contain-intrinsic-height has to match).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const arg = (n: string, d = '') => (process.argv.find((a) => a.startsWith(`--${n}=`)) || '').slice(n.length + 3) || d;
const WIDTHS = arg('widths', '390,820,1280').split(',').map(Number);
const ENGINES = arg('engines', 'chromium,webkit').split(',');
const PAGE = arg('page'), MEASURE = process.argv.includes('--measure');
const SYNC = 'check-scroll-sync-token-not-real-0123456789', PW = 'Sample-pass-123';
process.env.PLAYWRIGHT_BROWSERS_PATH ||= 'C:/Users/ThomasPC/AppData/Local/ms-playwright';
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR || 'C:/dev/hub-c1/node_modules/playwright');
Object.assign(process.env, { PERSISTENCE: 'memory', LINK_SYNC_TOKEN: SYNC, SESSION_SECRET: 'check-scroll-secret-not-real-0123456789', NODE_ENV: 'development' });

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const imp = (p: string): Promise<any> => import(pathToFileURL(path.join(root, p)).href);
const { buildContainer } = await imp('src/container.ts');
const { buildRoutes } = await imp('src/api/http/router.ts');
const { createApp } = await imp('src/api/http/express-adapter.ts');
const { seedDemoData } = await imp('src/seed.ts');
const { computeQuad } = await imp('src/core/types/enums.ts');

// ── made-up data: short, wrapping and very long names; leader cards with 0, 1, 2, 3, 5 and 9 students ──
const c = await buildContainer();
const R = c.repos;
await seedDemoData(R, PW);
await R.students.deleteAll();
const id = (k: string, n: number) => `${k}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = '2026-12-01T00:00:00.000Z';
const day = (w: number) => new Date(Date.UTC(2026, 6, 3 + 7 * w)).toISOString().slice(0, 10);
const sessions = Array.from({ length: 20 }, (_, w) => ({ id: id('5', w), sessionDate: day(w), sessionName: 'Youth ' + (w + 1), sortOrder: w + 1, isValid: true, isRegular: true, createdAt: now }));
await R.serviceSessions.saveMany(sessions);
const FIRST = ['Ava', 'Mia', 'Liam', 'Noah', 'Sample', 'Aaliyah-Josephine', 'Maximilian', 'Isabella', 'William', 'Charlotte'];
const LAST = ['Sample', 'Dummyton', 'Codeman', 'Testworth', 'Mockley', 'Dummyton-Featherstonehaugh'];
const nameOf = (i: number) => (i % 23 === 7 ? ['Maximilian-Alexander', 'Codeman-Dummyton-Featherstonehaugh'] : [FIRST[i % FIRST.length]!, LAST[(i * 7) % LAST.length]! + (i % 9)]);
const students: any[] = [], att: any[] = [];
for (let i = 0; i < 240; i++) {
  const gender = i % 2 ? 'female' : 'male', grade = 7 + (Math.floor(i / 2) % 6);
  const mine = sessions.map((_, w) => (i * 7 + w * 3) % 10 < 3 + (i % 7));
  mine.forEach((a, w) => att.push({ studentId: id('a', i), sessionId: sessions[w]!.id, attended: a }));
  const [firstName, lastName] = nameOf(i);
  const last = mine.slice(10).filter(Boolean).length, prev = mine.slice(0, 10).filter(Boolean).length;
  students.push({ id: id('a', i), firstName, lastName, gender, grade, quad: computeQuad(grade, gender),
    mobile: i % 5 ? '04000' + String(10000 + i) : '', parentPhone: '', parentName: 'Parent Sample', dateOfBirth: i % 8 ? `201${i % 5}-0${1 + (i % 9)}-1${i % 9}` : '2012' + new Date().toISOString().slice(4, 10), // every 8th has the birthday mark
    svcAttended: last, svcTotal: 10, grpAttended: i % 3 ? 10 : 0, grpTotal: i % 3 ? 10 : 0, grpMetWeeks: 10,
    prevSvcAttended: prev, prevSvcTotal: 10, prevGrpAttended: i % 3 ? 10 : 0, prevGrpTotal: i % 3 ? 10 : 0,
    atRiskStatus: last > 6 ? 'regular' : last > 2 ? 'declining' : 'stopped', dataSource: 'check', createdAt: now, updatedAt: now });
}
await R.students.saveMany(students);
await R.serviceAttendance.saveMany(att);
const leaders: any[] = [];
for (let i = 0; i < 48; i++) {
  const grade = 7 + (i % 6);
  const l = { id: id('b', i), fullName: i % 11 === 3 ? 'Bartholomew-Alexander Codeman-Dummyton' : 'Codeman Leader' + i, gender: i % 2 ? 'female' : 'male', grades: [grade], active: true, createdByGrade: grade, smsTemplate: null, createdAt: now, updatedAt: now };
  await R.leaders.save(l); leaders.push(l);
}
let next = 0, link = 0;
for (const [i, l] of leaders.entries()) {
  for (let n = 0; n < [0, 1, 2, 3, 5, 9][(i * 5) % 6]!; n++) await R.connections.save({ id: id('c', link++), studentId: students[next++ % students.length].id, leaderId: l.id, assignedByRole: 'admin', createdAt: now });
}
const server = createApp(buildRoutes(c.services), c.services.auth, c.services.health, c.services.errorLog).listen(0);
await new Promise((ok) => server.once('listening', ok));
const B = `http://127.0.0.1:${server.address().port}`;

const call = async (p: string, method: string, body?: unknown, tok?: string) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`seed ${method} ${p} -> ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json() as Promise<any>;
};
const tok = (await call('/auth/login', 'POST', { email: 'admin', password: PW })).token;
const st = await call('/settings', 'GET', undefined, tok);
await call('/settings', 'PATCH', { ministryConfig: { ...st.ministryConfig, modules: { ...(st.ministryConfig?.modules || {}), checkin: 'on' } } }, tok);
const SVC = '57000000-0000-4000-8000-000000000001', consoleId = '8f5a1c2e-0000-4000-8000-000000000001';
await call('/sync/claim', 'POST', { contractVersion: 1, consoleId, consoleLabel: 'check', consoleVersion: '11.1@check', inWindow: true, pollSeconds: 60, linkRev: 37,
  capabilities: { checkIn: 'live', checkOut: 'live', submitReport: 'live', editReport: 'live', phoneEdit: 'live' }, max: 0, leaseSeconds: 180 }, SYNC);
const pid = (n: number) => `9e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const head = { contractVersion: 1, consoleId, takenAt: new Date().toISOString() }, today = new Date().toISOString().slice(0, 10);
await call('/sync/push/roster', 'POST', { ...head, rows: students.slice(0, 180).map((s, i) => ({ personId: pid(i), firstName: s.firstName, lastName: s.lastName, gender: s.gender, grade: s.grade, kind: 'student', consentOn: today, ...(i % 9 ? {} : { consent: 'contact' }) })) }, SYNC); // every 9th: the Do not contact chip
await call('/sync/push/services', 'POST', { ...head, rows: [{ serviceTimeId: SVC, serviceId: '5e000000-0000-4000-8000-000000000001', name: 'Friday Night Youth', startsAt: new Date().toISOString(), ymd: today,
  rooms: [{ id: '40000000-0000-4000-8000-000000000001', name: 'Youth Program' }], checkedIn: students.slice(0, 60).map((_, i) => ({ personId: pid(i * 3), roomId: '40000000-0000-4000-8000-000000000001' })) }] }, SYNC);

// ── the lists. setup draws it, repaint is what a refresh or an edit does in place ──
const LISTS = [
  { name: 'Students', row: '.srow-w', setup: `_sS.search=''; _stuSetView('all'); go('students')`, repaint: `renderStudents()` },
  { name: 'Health', row: '.srow-w', setup: `_sS.search='a'; _stuSetView('health'); go('students')`, repaint: `renderStudents()` },
  { name: 'Connect', row: '.connect-leader', setup: `go('leaders')`, repaint: `renderConnectView()` },
  { name: 'Check-in', row: '#lk-list .lk-row', setup: `LINK.svc='${SVC}'; LINK.q.search='a'; go('link-checkin')`, repaint: `_lkListPaint()` },
];
const HEIGHTS: [string, string][] = [['.srow-w', '.srow-w:not(:has(>.two,>.wrap))'], ['.srow-w two', '.srow-w:has(>.two):not(:has(>.wrap))'], ['.srow-w wrap', '.srow-w:has(>.wrap)'],
  ['.lk-row', '#lk-list .lk-row:not(:has(.lk-st)), #lk-done-rows .lk-row:not(:has(.lk-st))'], ['.lk-row status', '#lk-list .lk-row:has(.lk-st), #lk-done-rows .lk-row:has(.lk-st)'],
  ['.connect-leader 0', '.connect-leader:not(:has(.connect-stud-row))'], ['.connect-leader 1', '.connect-leader:has(.connect-stud-row:only-child)'],
  ['.connect-leader 2', '.connect-leader:has(.connect-stud-row:nth-child(2):last-child)'], ['.connect-leader 3+', '.connect-leader:has(.connect-stud-row:nth-child(3))']];

let failed = 0;
for (const engine of ENGINES) {
  const browser = await pw[engine].launch();
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : width < 1000 ? 1180 : 800 }, isMobile: width < 1000, hasTouch: width < 1000, serviceWorkers: 'block', baseURL: B });
    await ctx.addInitScript((t: string) => localStorage.setItem('yap_token', t), tok);
    if (PAGE) await ctx.route((u: URL) => u.pathname === '/', (route: any) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: readFileSync(PAGE, 'utf8') }));
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.goto('/');
    await page.waitForSelector('#page-main table');
    const run = (code: string) => page.evaluate(`(async () => { ${code} })()`);
    const frames = () => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 30)))));
    for (const list of LISTS) {
      // the first row (in page order) that reaches below 40% of the screen: where the reader is looking
      const probe = () => page.evaluate((sel: string) => {
        const rows = [...document.querySelectorAll(sel)];
        const i = rows.findIndex((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom > innerHeight * 0.4; });
        return i < 0 ? null : { i, top: rows[i]!.getBoundingClientRect().top, name: (rows[i]!.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40), y: scrollY, h: document.documentElement.scrollHeight, of: rows.length };
      }, list.row);
      const settle = async () => {
        let a = await probe();
        for (let k = 0; k < 30; k++) { await page.waitForTimeout(150); const b = await probe(); if (a && b && a.i === b.i && Math.abs(a.top - b.top) < 0.5 && a.y === b.y) return b; a = b; }
        return a;
      };
      const bad = (step: string, was: any, is: any, shift: number) => { failed++; console.log(`FAIL ${engine} ${width} ${list.name} ${step}: moved ${Math.round(shift)} px (row ${was?.i} "${was?.name}" -> ${is?.i} "${is?.name}"; scroll ${was?.y} -> ${is?.y}, page ${was?.h} -> ${is?.h})`); };
      const same = (step: string, was: any, is: any) => { if (!was || !is || was.i !== is.i || Math.abs(was.top - is.top) > 2) bad(step, was, is, was && is ? is.top - was.top : NaN); };

      await run(`closeModal(); go('home')`);
      await run(list.setup); await page.waitForSelector(list.row, { timeout: 15000 }); await page.waitForTimeout(800);
      if (list.name === 'Check-in') { await run(`LINK.q.search='a'; _lkListPaint()`); await frames(); }
      if (MEASURE) {
        const css = await page.addStyleTag({ content: '*{content-visibility:visible!important}' });
        const out = await page.evaluate((types: [string, string][]) => types.map(([name, sel]) => {
          const h: Record<string, number> = {};
          for (const el of document.querySelectorAll<HTMLElement>(sel)) {
            const s = getComputedStyle(el);
            const inner = Math.round(el.getBoundingClientRect().height - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom) - parseFloat(s.borderTopWidth) - parseFloat(s.borderBottomWidth));
            if (inner > 0) h[inner] = (h[inner] || 0) + 1;
          }
          return Object.keys(h).length ? `${name} ${JSON.stringify(h)}` : '';
        }).filter(Boolean), HEIGHTS);
        console.log(`${engine} ${width} ${list.name}: ${out.join('  ')}`);
        await css.evaluate((el: Element) => el.remove());
        continue;
      }
      await run(`scrollTo(0, Math.round(document.documentElement.scrollHeight * 0.55))`);
      const a = await settle();
      await run(list.repaint); await frames();
      same('repaint', a, await settle());
      const b = await probe();
      await run(`go('home')`); await page.waitForTimeout(400);
      await run(`history.back()`); await page.waitForSelector(list.row); await page.waitForTimeout(900);
      same('Back', b, await settle());
      // scrolling up into rows never drawn since that paint: each step must move what is on screen by exactly the step
      let worst = 0, at: any = null, after: any = null;
      for (let k = 0; k < 12; k++) {
        const was = await probe();
        if (!was || was.y < 170) break;
        await run(`scrollBy(0, -170)`); await frames();
        const top = await page.evaluate(([sel, i]: [string, number]) => document.querySelectorAll(sel)[i]!.getBoundingClientRect().top, [list.row, was.i] as [string, number]);
        const off = top - was.top - 170;
        if (Math.abs(off) > Math.abs(worst)) { worst = off; at = was; after = { ...was, top }; }
      }
      if (Math.abs(worst) > 2) bad('scroll up', at, after, worst);
      else if (!failed) console.log(`ok   ${engine} ${width} ${list.name} (${a?.of} rows)`);
    }
    if (errors.length) { failed++; console.log(`FAIL ${engine} ${width} page errors: ${errors.slice(0, 3).join(' | ')}`); }
    await ctx.close();
  }
  await browser.close();
}
server.close();
console.log(MEASURE ? 'measured' : failed ? `${failed} FAILED` : 'all rows stayed put');
process.exit(failed ? 1 : 0);
