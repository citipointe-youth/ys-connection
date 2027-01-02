import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function loadIndexHtml(): string {
  return readFileSync(join(__dirname, '..', '..', '..', 'public', 'index.html'), 'utf8');
}

// Pulls the REAL source of a top-level `function name(...) {...}` out of the shipped HTML.
// L1-SPA: a function that asks a role predicate (_isQO, _seesAll, _quadOf, _canImport, _leaderEditable) brings the
// predicates it uses along, so harnesses that extract one nav/scope function keep working. extractFnRaw = the bare function.
const ROLE_FNS = ['_isQO', '_seesAll', '_quadOf', '_canImport', '_leaderEditable', '_isDoor'];
const PIN_FNS = ['_pinBarHtml', '_pinBtnHtml', '_pinSave', '_pinTok', '_icModOn', '_matchesQuery', '_foldName', '_attnForget', '_stuListed']; // callers first
export function extractFn(source: string, name: string): string {
  let out = extractFnRaw(source, name);
  if (ROLE_FNS.includes(name)) return out;
  const need = new Set(ROLE_FNS.filter((n) => new RegExp(`\\b${n}\\(`).test(out)));
  if (need.has('_canImport')) need.add('_seesAll');
  if (need.has('_leaderEditable')) need.add('_isQO');
  for (const n of need) out += '\n' + extractFnRaw(source, n);
  // 0076: a page, the Connect header or a sign-out that asks for the quad leader PIN session brings its helpers along.
  for (const n of PIN_FNS) if (n !== name && out.includes(n + '(') && !out.includes(`function ${n}(`)) out += '\n' + extractFnRaw(source, n);
  return out;
}

export function extractFnRaw(source: string, name: string): string {
  const re = new RegExp(`(?:async )?function ${name}\\([^)]*\\)\\s*\\{`);
  const m = re.exec(source);
  if (!m) throw new Error(`could not find function ${name} in index.html`);
  let depth = 0;
  let i = m.index + m[0].length - 1;
  for (; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') { depth--; if (depth === 0) break; }
  }
  return source.slice(m.index, i + 1);
}

export function countFn(source: string, name: string): number {
  return (source.match(new RegExp(`function ${name}\\(`, 'g')) ?? []).length;
}

// Evaluate several extracted functions together and return the named ones.
export function loadFns(names: string[], prelude = '', returns: string[] = names): Record<string, any> {
  const src = loadIndexHtml();
  let body = names.map((n) => extractFn(src, n)).join('\n');
  // L6 HC-Q6: the admin Status card brings its one-sentence line along (before the site-time check below reads the body).
  if (/\b_lkStatusLine\(/.test(body) && !names.includes('_lkStatusLine')) body += '\n' + ['_lkStatusLine', '_lkDayTime', '_lkTime'].filter((n) => !names.includes(n) && !body.includes('function ' + n + '(') && !prelude.includes(n)).map((n) => extractFn(src, n)).join('\n');
  // Y3b: a function that reads the location's clock brings the site-time helpers along (and an empty S if the prelude has none).
  if (/\b(?:_site[A-Z]\w*|_tz|_tzCity|_consentCutoff|_cutoffWords)\(/.test(body) && !names.includes('_siteWall')) {
    body += '\n' + SITE_TIME_FNS.filter((n) => !names.includes(n)).map((n) => extractFn(src, n)).join('\n');
    if (!/\b(?:var|let|const) S\b/.test(prelude)) prelude = 'var S = {};\n' + prelude;
    if (!/\b_DAY_NAMES\b/.test(prelude)) prelude = SITE_TIME_CONSTS + '\n' + prelude;
  }
  // Modular setup: a function that asks _modOn brings it along; with no settings loaded (an empty S) unknown shows, as live.
  if (/\b_modOn\(/.test(body) && !names.includes('_modOn')) {
    body += '\n' + extractFn(src, '_modOn');
    if (!/\b(?:var|let|const) S\b/.test(prelude)) prelude = 'var S = {};\n' + prelude;
  }
  // Admin handover C5: the shared confirm tail constant comes along with any function that uses it.
  if (/\bIK_UNDO\b/.test(body) && !/\bIK_UNDO *=/.test(prelude)) prelude = src.match(/^const IK_UNDO = .*?;/m)![0] + '\n' + prelude;
  if (/\bEL_SETUP\b/.test(body) && !/\bEL_SETUP *=/.test(prelude)) prelude = src.match(/^const EL_SETUP = .*$/m)![0] + '\n' + prelude;
  // Y4: the settings-file functions bring _dropLocationKeys and the Elvanto module list along.
  if (/\b_dropLocationKeys\(/.test(body) && !names.includes('_dropLocationKeys')) body += '\n' + extractFn(src, '_dropLocationKeys');
  // L6 T13: the Save bar's error lines and the save's state come along with the body or the save.
  if (/\b_setupErrHtml\(/.test(body) && !body.includes('function _setupErrHtml(')) body += '\n' + ['_setupErrHtml', '_setupErrLines'].filter((n) => !body.includes('function ' + n + '(')).map((n) => extractFn(src, n)).join('\n');
  for (const v of ['_setupErr', '_setupBaseAt']) if (new RegExp('\\b' + v + '\\b').test(body) && !new RegExp('\\b(?:var|let|const) ' + v + '\\b|, *' + v + ' *=').test(prelude)) prelude = `var ${v} = null;\n` + prelude;
  // L6 AD-X3: a Youth Setup row brings its switch (and the real esc when the harness has none).
  if (/\b_setupSw\(/.test(body) && !body.includes('function _setupSw(')) {
    body += '\n' + extractFn(src, '_setupSw');
    if (!/\bfunction esc\(|\b(?:var|let|const) esc\b/.test(body + prelude)) body += '\n' + extractFn(src, 'esc');
  }
  // L6 AD-X3: a function that greys a switch brings _setupNeed, its table and the defaults it falls back to.
  if (/\b_setupNeed\(/.test(body) && !names.includes('_setupNeed') && !body.includes('function _setupNeed(')) body += '\n' + extractFn(src, '_setupNeed');
  if (/\b_setupNeed\(/.test(body) && !/\b_SETUP_NEEDS\s*=/.test(prelude)) prelude = src.match(/^const _SETUP_NEEDS = \{[^\n]*\};/m)![0] + '\n' + prelude;
  if (/\b_setupNeed\(/.test(body) && !/\bMINISTRY_CONFIG_DEFAULTS_CLIENT\s*=/.test(prelude)) prelude = src.match(/^const MINISTRY_CONFIG_DEFAULTS_CLIENT = \{[\s\S]*?^\};/m)![0] + '\n' + prelude;
  if (/\b_SETUP_ELVANTO\b/.test(body) && !/\b_SETUP_ELVANTO\s*=/.test(prelude)) prelude = src.match(/^const _SETUP_ELVANTO = \[[\s\S]*?^\];/m)![0] + '\n' + prelude;
  // L7: a renderer with a Check again line brings _lkRcHtml and its state along.
  if (/\b_lkRcHtml\(/.test(body) && !names.includes('_lkRcHtml')) body += '\n' + extractFn(src, '_lkRcHtml');
  if (/\b_lkRcType\(/.test(body) && !names.includes('_lkRcType')) body += '\n' + extractFn(src, '_lkRcType');
  if (/\b_lkRcDone\(/.test(body) &&!names.includes('_lkRcDone')) body += '\n' + extractFn(src, '_lkRcDone');
  if (/\b_LK_RC\b/.test(body) && !/\b_LK_RC\s*=/.test(prelude)) prelude = 'const _LK_RC = {};\n' + prelude;
  // 16 Nov 2026 (flows filters): the "You" label, the not-in-Elvanto list and Only mine's I-am read come along.
  if (/\b_lkWho\(/.test(body) && !names.includes('_lkWho')) body += '\n' + extractFn(src, '_lkWho');
  if (/\b_lkNotInElvHtml\(/.test(body) && !names.includes('_lkNotInElvHtml')) body += '\n' + ['_lkNotInElvHtml', '_lkNotInElv', '_lkAdmins'].filter((n) => !names.includes(n)).map((n) => extractFn(src, n)).join('\n');
  if (/\bgetMyLeaderId\(/.test(body) && !names.includes('getMyLeaderId') && !/getMyLeaderId = |function getMyLeaderId/.test(body + prelude)) {
    body += '\n' + extractFn(src, 'getMyLeaderId');
    if (!/\b(?:var|let|const) S\b/.test(prelude)) prelude = 'var S = {};\n' + prelude;
  }
  if (/\b_lkCatStep\(/.test(body) && !names.includes('_lkCatStep')) body += '\n' + extractFn(src, '_lkCatStep');
  if (/\b_lkCatHtml\(/.test(body) && !names.includes('_lkCatHtml')) body += '\n' + extractFn(src, '_lkCatHtml');
  if (/\bLK_PCATS\b/.test(body) && !/\bLK_PCATS\s*=/.test(prelude)) prelude = src.match(/^const LK_PCATS = \[[\s\S]*?\]\];/m)![0] + '\n' + prelude;
  // L5 T13: the door's width / pointer helpers and its split lists come along.
  // Repeats so a brought helper's own helpers come too (_lkDoorRefocus -> _lkFine).
  for (let k = 0; k < 2; k++) {
    for (const n of ['_lkDoorRefocus', '_lkFine', '_lkDoorWide', '_lkDoneHtml', '_lkListPaint', '_lkSearchHtml', '_lkResultPoll', '_lkWaitMap', '_lkCiWaiting', '_lkConsoleLine', '_lkSameTag', '_lkPaused', '_lkOwed', '_lkMetOn', '_lkOnWay', '_lkReportBtn', '_lkRfRestore', '_lkFlowShort', '_lkCallText']) {
      if (new RegExp(`\\b${n}\\(`).test(body) && !names.includes(n) && !new RegExp(`(?:function|const|let|var)\\s+${n}\\b`).test(body + prelude)) body += '\n' + extractFn(src, n);
    }
  }
  // L2-SPA: studentRow draws the contact dot.
  if (/\b_contactDot\(/.test(body) && !names.includes('_contactDot') && !/function _contactDot\(/.test(prelude)) body += '\n' + extractFn(src, '_contactDot');
  // L2-SPA RB-?3 A: the admin Status card's unclear rows carry their age.
  if (/\b_lkAge\(/.test(body) && !names.includes('_lkAge')) body += '\n' + extractFn(src, '_lkAge');
  // Rev 36: a renderer with a missing grade or gender brings its select along (and an empty save store).
  if (/\b_ngField\(/.test(body) && !body.includes('function _ngField(')) {
    body += '\n' + ['_ngField', '_ngLabel'].filter((n) => !body.includes('function ' + n + '(')).map((n) => extractFn(src, n)).join('\n');
  }
  if (body.includes('function _ngField(') && !body.includes('function _ngLabel(')) body += '\n' + extractFn(src, '_ngLabel');
  if (body.includes('function _ngField(')) {
    for (const n of ['_gradeList', '_gradeWord', '_icJs']) if (!new RegExp(`function ${n}\\(`).test(body + prelude)) body += '\n' + extractFn(src, n);
    if (/function _(?:gradeList|gradeWord)\(/.test(body) && /\b_structure\(/.test(body) && !/function _structure\(/.test(body + prelude)) prelude += '\nfunction _structure() { return {}; }';
    if (!/\b(?:var|let|const) _aw\b/.test(prelude)) prelude = 'var _aw = { ngE: {} };\n' + prelude;
  }
  // A door tap or row asks _lkSending (a stub prelude with no queue answers false).
  if (/\b_lkSending\(/.test(body) && !names.includes('_lkSending')) body += '\n' + extractFn(src, '_lkSending');
  // Plain-language pass (2026-10-25): a function that reads _lkSay / _lkSys / _lkPlainStatus brings them (and _lkBoss) along.
  body = withPlain(body, names, prelude);
  // L3 Y12: error paths call toastErr(msg); a test's own toast stub still sees the same arguments.
  if (/\btoastErr\(/.test(body) && !names.includes('toastErr') && !/\btoastErr\b/.test(prelude)) prelude += '\nvar toastErr = (...a) => toast(...a);';
  if (/\b_lkBoss\(/.test(body) && !/\b(?:var|let|const) S\b/.test(prelude)) prelude = 'var S = {};\n' + prelude;
  // eslint-disable-next-line no-new-func
  return new Function(`${prelude}\n${body}\nreturn { ${returns.join(', ')} };`)();
}

/** The plain-language helpers (bosses keep technical words, everyone else gets plain ones). */
export const PLAIN_FNS = ['_lkBoss', '_lkSay', '_lkSys', '_plainErr', '_lkPlainStatus', '_lkStatusText', '_nyMessageRaw', '_bcResultRaw', '_lkUnsaved', '_lkPlainToast'];
/** Appends each PLAIN_FNS helper the body calls and does not already hold (repeats until nothing new is needed). */
export function withPlain(body: string, have: string[] = [], prelude = ''): string {
  const src = loadIndexHtml(), got = new Set(have);
  // A test stub of the same name (function or const in the prelude) wins: never append the real one over it.
  for (const n of PLAIN_FNS) if (new RegExp(`(?:function\\s+${n}\\(|(?:const|let|var)\\s+${n}\\b)`).test(prelude)) got.add(n);
  for (let more = true; more;) {
    more = false;
    for (const n of PLAIN_FNS) {
      if (got.has(n) || !new RegExp(`\\b${n}\\b`).test(body) || new RegExp(`function ${n}\\(`).test(body)) continue;
      body += '\n' + extractFn(src, n); got.add(n); more = true;
    }
  }
  return body;
}

// Y3b: the location's clock and consent words (structure.timeZone, serviceDayOfWeek, consentCutoff). A test that runs a
// function using them loads these too (loadFns does it by itself), with SITE_TIME_CONSTS and an `S` (settings may be absent).
export const SITE_TIME_FNS = ['_structure', '_serviceDow', '_serviceDayName', '_tz', '_tzCity', '_consentCutoff', '_cutoffWords',
  '_siteWall', '_siteDay', '_siteHHMM', '_siteInstant'];
export const SITE_TIME_CONSTS = loadIndexHtml().match(/^const _DAY_NAMES = .*$/m)![0];
// The same as one source block, for a test that builds its own `new Function` (it must declare `S`).
export const SITE_TIME_SRC = SITE_TIME_CONSTS + '\n' + SITE_TIME_FNS.map((n) => extractFn(loadIndexHtml(), n)).join('\n');
