// Error-log rework Part 1 (2026-10-17): the fixed two-line texts. Rules, not lists: every refusal reason and every
// action type is covered, nothing tells "the developer", no placeholder survives.
import { describe, it, expect } from 'vitest';
import { TEXT, CLIENT, textFor, ERROR_TIERS, CONSOLE_HEALTH_CODES, SETUP_CODES } from '../services/error-log-text';
import { ACTION_TYPES, REASONS } from '../core/link-contract';
import { loadIndexHtml, extractFn } from './helpers/extract-fn';

const NON_REFUSALS = new Set(['already', 'console-busy', 'awaiting-approval']);

describe('error-log-text', () => {
  it('every entry has a valid tier and two short non-empty lines; no "developer"', () => {
    for (const [code, [tier, l1, l2]] of Object.entries(TEXT)) {
      expect(ERROR_TIERS, code).toContain(tier);
      for (const s of typeof l1 === 'string' ? [l1, l2] : [...l1, l2]) {
        expect(s.length, code).toBeGreaterThan(0);
        expect(s.length, code).toBeLessThanOrEqual(140);
        expect(s, code).not.toMatch(/developer|owner/i);
      }
    }
  });

  it('C1-3: saved-before tells the admin to check it in Elvanto (it is not a success)', () => {
    expect(TEXT['saved-before']).toEqual(['later', 'A save was confirmed before but Elvanto does not show it', 'Check it in Elvanto.']);
  });

  it('every console refusal reason has its own text (no fallback for a known reason)', () => {
    for (const r of REASONS) if (!NON_REFUSALS.has(r)) expect(TEXT[r], r).toBeDefined();
  });

  it('X2: every refusal of an attendance file has its own text', () => {
    for (const c of ['UNKNOWN_CONSOLE', 'IMPORT_TOO_LARGE', 'IMPORT_UNREADABLE', 'IMPORT_WRONG_TYPE', 'IMPORT_EMPTY', 'IMPORT_HALF_SIZE', 'IMPORT_DAILY_CAP',
      'IMPORT_ID_REUSED', 'IMPORT_BUSY', 'LINK_CONTRACT_MISMATCH']) expect(textFor('server', c, 'POST /sync/import', 400).line1, c).not.toMatch(/no description/);
    expect(TEXT['IMPORT_HALF_SIZE']![2]).toMatch(/by hand/);
  });

  it('labels: every action type has a label; unknown types and batch kinds read "Elvanto link action"', () => {
    for (const t of ACTION_TYPES) expect(textFor('link', 'unclear', t, null).line1).not.toMatch(/Elvanto link action|\{|undefined/);
    expect(textFor('link', 'unclear', 'unknown', null).line1).toBe('Elvanto link action sent but Elvanto never confirmed it');
    expect(textFor('server', 'INTERNAL', 'POST /link/batch cancel', 500).line1)
      .toBe('An Elvanto link action from a phone crashed on the server and was not queued');
    expect(textFor('server', 'INTERNAL', 'POST /link/batch intakeAnswer', 500).line1)
      .toBe('An intake answer from a phone crashed on the server and was not queued');
    expect(textFor('server', 'INTERNAL', 'POST /link/batch checkIn', 500).line1)
      .toBe('A check-in from a phone crashed on the server and was not queued');
  });

  it('{type} is capitalised at the start of line 1 and lower-case inside it', () => {
    expect(textFor('link', 'unclear', 'consentSave', null).line1).toBe('Consent save sent but Elvanto never confirmed it');
    expect(textFor('link', 'unknown', 'checkIn', null).line1).toBe('The console refused check-in for an unknown reason');
  });

  it('incident 18 Oct: no-room reads as a human, counted line (41 refusals fold into one entry)', () => {
    expect(textFor('link', 'no-room', 'checkIn', null, 1)).toMatchObject({ line1: '1 check-in refused: no room found', counted: true });
    expect(textFor('link', 'no-room', 'checkIn', null, 41).line1).toBe('41 check-ins refused: no room found');
    expect(textFor('link', 'no-room', 'checkIn', null, 41).line2).toMatch(/not read/);
  });
  it('counted entries pick singular / plural and set counted; others do not', () => {
    expect(textFor('link', 'pending-24h', 'checkIn', null, 1)).toMatchObject({ line1: '1 check-in action has waited over 24 hours', counted: true });
    expect(textFor('link', 'pending-24h', 'checkIn', null, 3).line1).toBe('3 check-in actions have waited over 24 hours');
    expect(textFor('link', 'claimed-1h', 'consentSave', null, 1)).toMatchObject({ line1: '1 save the church PC took but never answered', counted: true });
    expect(textFor('link', 'claimed-1h', 'consentSave', null, 3).line1).toBe('3 saves the church PC took but never answered');
    expect(textFor('reconcile', 'recon-unmatched', '', null, 96).line1).toBe('96 roster students have no student record in YS');
    expect(textFor('reconcile', 'recon-unmatched', '', null, 1).line1).toBe('1 roster student has no student record in YS');
    expect(textFor('server', 'SERVICE_UNAVAILABLE', 'GET /x', 503, 40).counted).toBe(false);
  });

  it('tiers: consent raise, too-old on consentLookup is FYI, recon tiers', () => {
    expect(textFor('link', 'locked', 'checkIn', null).tier).toBe('later');
    expect(textFor('link', 'locked', 'consentSave', null).tier).toBe('now');
    expect(textFor('link', 'too-old', 'consentFix', null).tier).toBe('now');
    expect(textFor('link', 'too-old', 'consentLookup', null).tier).toBe('fyi');
    expect(textFor('link', 'report-exists', 'consentLink', null).tier).toBe('fyi'); // raise only lifts "later"
    expect(textFor('reconcile', 'recon-checkins', '', null, 2).tier).toBe('now');
    expect(textFor('reconcile', 'recon-lifegroup-noid', '', null, 2).tier).toBe('later');
    expect(textFor('server', 'SETUP_INCOMPLETE', 'POST /auth/login', 503).tier).toBe('now');
  });

  it('rev 37: a refused Clear is not called a flow step', () => {
    const t = textFor('link', 'step-moved', 'consentClear', null);
    expect(t.tier).toBe('fyi');
    expect(t.line1 + t.line2).not.toMatch(/flow step|leader/i);
    expect(textFor('link', 'step-moved', 'completeStep', null).line1).toBe('A flow step changed in Elvanto first');
  });

  it('2 Jan 2027: a held Complete is the parent text guard, not an intake step', () => {
    expect(textFor('link', 'needs-you', 'completeStep', null).line1).toMatch(/already completed once/);
    expect(textFor('link', 'needs-you', 'intakeText', null).line1).toBe('An intake step is waiting for you');
  });

  it('2026-10-24: fix-no-date / fix-no-total are fyi and name the missing field', () => {
    expect(textFor('link', 'fix-no-date', 'consentFix', null, 1)).toMatchObject({ tier: 'fyi', counted: true });
    expect(textFor('link', 'fix-no-date', 'consentFix', null, 1).line1).toMatch(/consent date field/);
    expect(textFor('link', 'fix-no-total', 'consentFix', null, 1).tier).toBe('fyi');
    expect(textFor('link', 'fix-no-total', 'consentFix', null, 3).line1).toMatch(/^3 .*TOTAL non-consent date field/);
  });

  it('2026-10-24: fix-no-field (consentFix missing a field) is fyi, plain and counted, not raised', () => {
    expect(textFor('link', 'fix-no-field', 'consentFix', null, 1)).toMatchObject({ tier: 'fyi', counted: true,
      line1: "A consent fix needs a field this Elvanto profile doesn't have" });
    expect(textFor('link', 'fix-no-field', 'consentFix', null, 12).line1).toBe("12 consent fixes need a field their Elvanto profiles don't have");
    expect(textFor('link', 'fix-no-field', 'consentFix', null, 1).line2).toMatch(/^Move them to New People in Elvanto/);
  });

  it('client rows: JS crash, network, 401/403, other 4xx, client copy of a server code', () => {
    expect(textFor('client', 'JS_TypeError', 'line 12:3', null)).toMatchObject({ tier: 'later', line1: 'A screen crashed in a browser (line 12:3)' });
    expect(textFor('client', 'NETWORK', 'page', null).tier).toBe('fyi');
    expect(textFor('client', 'HTTP_401', 'page', 401).line1).toBe('A login had expired');
    expect(textFor('client', 'VALIDATION_ERROR', 'POST /students', 400)).toMatchObject({ tier: 'fyi', line1: 'A phone request was refused (POST /students)' });
    expect(textFor('client', 'INTERNAL_ERROR', 'GET /students', 500)).toMatchObject({ tier: 'fyi', line1: 'A screen failed with a server error (GET /students)' });
  });

  it('fallbacks name the code and say where to add it', () => {
    expect(textFor('server', 'WEIRD', 'GET /x', 502)).toMatchObject({ tier: 'later', line1: 'An error with no description yet (WEIRD)',
      line2: 'The app has no words for this error yet. Tell the person who set up the console.' });
    expect(textFor('link', 'brand-new', 'checkIn', null)).toMatchObject({ tier: 'later', line1: 'The console refused check-in (brand-new)' });
  });

  it('inherited property names are not codes; unknown route reads "an Elvanto link action"', () => {
    for (const c of ['constructor', 'toString', '__proto__']) for (const cat of ['server', 'link', 'client'])
      expect(textFor(cat, c, 'x', null).line1, c).toMatch(/\(.*\)|^A /);
    for (const r of ['constructor', 'toString', 'POST /link/batch constructor']) expect(textFor('link', 'unclear', r, null).line1, r).toBe('Elvanto link action sent but Elvanto never confirmed it');
    expect(textFor('link', 'brand-new', 'unknown', null).line1).toBe('The console refused an Elvanto link action (brand-new)');
    expect(textFor('link', 'unknown', 'unknown', null).line1).toBe('The console refused an Elvanto link action for an unknown reason');
  });

  it('no placeholder survives in any rendered text', () => {
    for (const code of Object.keys(TEXT)) for (const cat of ['server', 'link', 'reconcile']) {
      const t = textFor(cat, code, 'checkIn', 500, 2);
      expect(t.line1 + t.line2, code).not.toMatch(/\{\w+\}/);
    }
  });

  // Y6a (SPEC Y6, preflight P9): the error log says what to do in real menu paths; no file names; engineer steps say who.
  describe('Y6a: real menu paths, no file names', () => {
    const all = { ...TEXT, ...CLIENT };
    const strs = (e: (typeof TEXT)[string]) => [...(typeof e[1] === 'string' ? [e[1]] : e[1]), e[2]];
    const lines = [...Object.values(all).flatMap(strs),
      textFor('server', 'WEIRD', 'GET /x', 502).line2, textFor('link', 'brand-new', 'checkIn', null).line2];
    const html = loadIndexHtml();
    const grab = (src: string, re: RegExp) => [...src.matchAll(re)].map((m) => m[1]!.trim());
    const nav = grab(extractFn(html, '_navItemsBase') + extractFn(html, '_navSlots'), /label:'([^']+)'/g);
    // 2026-10-22 (RV1 B1): Error log, Unsent new people (now New people not sent) and System check are sections of Problems now; their old
    // ids still open them (ADMIN_TAB_HOME), so "Admin > Error log" etc. still land on the right place.
    const problemSecs = ['Error log', 'New people not sent', 'System check', 'Elvanto link', 'Import']; // L6 AD-X6: sections and rows of Is it working?
    const adminTabs = [...grab(/const ADMIN_TABS = (.*);/.exec(html)![1]!, /\['\w+','([^']+)'\]/g), ...problemSecs];
    const more = grab(extractFn(html, 'moreItems'), /label:'([^']+)'/g);
    const cards = grab(html, /_setupCard\('\w+', '([^']+)'/g);
    // L6 AD-X3: the set-once sections sit under Advanced (set once)
    const advSecs = grab(extractFn(html, '_youthSetupBody'), /<div class="sh" style="margin:16px 0 8px">([^<$]+)<\/div>/g);
    const linkStatus = extractFn(html, '_lkAdmStatusHtml');
    const linkSecs = grab(linkStatus + extractFn(html, '_lkAdmMatchHtml'), /lk-sec(?: [\w-]+)?">([^<$]+)/g);
    const PATHS = [...adminTabs.map((t) => `Admin > ${t}`), ...problemSecs.map((t) => `Admin > Is it working? > ${t}`), // L3-5: the sections sit under Is it working?
       ...linkSecs.map((t) => `Admin > Elvanto link > ${t}`),
      ...cards.map((t) => `Admin > Youth Setup > ${t}`), ...advSecs.map((t) => `Admin > Youth Setup > Advanced (set once) > ${t}`), ...more.map((t) => `More > ${t}`)].sort((a, b) => b.length - a.length);

    it('the label arrays are the SPA nav: Admin and More are nav slots; Youth Setup and Elvanto link are Admin tabs', () => {
      expect(nav).toEqual(expect.arrayContaining(['Admin', 'More']));
      expect(adminTabs).toEqual(expect.arrayContaining(['Youth Setup', 'Elvanto link', 'Is it working?'])); // L6 AD-X6
      expect(html).toContain("const ADMIN_TABS = [['working','Is it working?'],['link','Elvanto link'],");
      expect(html).toContain("const ADMIN_TAB_HOME = { problems:'working', errors:'working', unsent:'working', system:'working',");
      for (const p of ['More > New youth & consent', 'Admin > Elvanto link > Matching', 'Admin > Is it working? > New people not sent',
        'Admin > Youth Setup > Advanced (set once) > Elvanto for this location']) {
        expect(PATHS, p).toContain(p);
        expect(lines.some((l) => l.includes(p)), p).toBe(true);
      }
    });

    it('every menu path named is a real one (each segment is a label of the menu before it)', () => {
      for (const l of lines) {
        let rest = l;
        for (const p of PATHS) rest = rest.split(p).join('#');
        expect(rest, l).not.toContain('>');
      }
    });

    // Places named without ">": the console is named only by SPEC C5's own words; no retired place names survive.
    it('console places use SPEC C5 names; no retired place names', () => {
      for (const l of lines) {
        expect(l).not.toMatch(/Interact|YS link card|Intakes|Roster/);
        expect(l.split('Advanced › Setup › YS link').join('#'), l).not.toContain('›');
      }
      expect(extractFn(html, '_hubTopHtml')).toContain('onclick="_hubRefresh()"'); // consent hub: the one Refresh
    });

    it('no entry names a file', () => {
      for (const l of lines) expect(l).not.toMatch(/\.(ts|js|log|html)\b/);
    });

    it('ELVANTO_FORM_CHANGED and UNCLEAR_FIX read as in SPEC Y6', () => {
      expect(TEXT.ELVANTO_FORM_CHANGED![2]).toBe('Run Check forms in Admin > Youth Setup > Advanced (set once) > Elvanto for this location, then resend from New people not sent.');
      expect(extractFn(html, '_setupElvCardHtml')).toContain("s.busy ? 'Checking…' : 'Check forms'");
      const fix = textFor('link', 'unclear', 'checkIn', null, 1, true).line2;
      expect(fix).toBe("Tap Check again in Admin > Elvanto link. Or check it in Elvanto, then tap It's in Elvanto or Not in Elvanto there."); // L7 (2026-10-21); L3-3 words
      expect(textFor('link', 'lease-lost', 'checkIn', null, 1, true).line2).toBe(fix);
      // YSREL2 fix: no Check again (type not re-checkable, or the console does not list recheck live) = the old wording.
      const old = "Check it in Elvanto, then tap It's in Elvanto or Not in Elvanto in Admin > Elvanto link.";
      expect(textFor('link', 'unclear', 'checkIn', null).line2).toBe(old);
      expect(textFor('link', 'lease-lost', 'intakeSave', null, 1, true).line2).toBe(old);
      const buttons = extractFn(html, '_lkRcHtml'); // the two buttons moved there (2 Jan 2027)
      expect(buttons).toContain(",true)\">It's in Elvanto</button>");
      expect(buttons).toContain(",false)\">Not in Elvanto</button>");
    });

    it('engineer-only steps end "Tell the person who set up the console."', () => {
      const ENGINEER = /Vercel|Supabase|Google Cloud|console's log|mapping|bug/;
      const l2 = [...Object.values(all).map((e) => e[2]), lines[lines.length - 2]!, lines[lines.length - 1]!];
      for (const l of l2) if (ENGINEER.test(l)) expect(l, l).toMatch(/ Tell the person who set up the console\.$/);
      for (const c of ['INTERNAL_ERROR', 'INTERNAL', 'LINK_OFF', 'PUSH_OFF', 'SETUP_INCOMPLETE', 'note-unreadable', 'recon-failed',
        'console-cannot-read', 'unknown', 'bad-answer', 'JS', 'HTTP_403', 'NETWORK']) expect(all[c]![2], c).toMatch(/ Tell the person who set up the console\.$/);
    });
  });

  describe('Connection Audit codes (spec 2026-10-22 §7)', () => {
    const NAMES = { service: 'Youth service', group: 'Lifegroups', team: 'Student team', connect: 'Connect forms', decision: 'Decision forms' };
    it('the three codes have entries with the right tiers', () => {
      expect(TEXT['audit-source-failed']![0]).toBe('now');
      expect(TEXT['audit-feed-stale']![0]).toBe('now');
      expect(TEXT['audit-rows-skipped']![0]).toBe('later');
      expect(textFor('audit', 'audit-rows-skipped', 'group', null, 3).tier).toBe('later');
      expect(textFor('audit', 'audit-source-failed', 'decision', null, 1).tier).toBe('now');
    });
    it('{route} is stored as the source code and shown as its screen name', () => {
      for (const [route, name] of Object.entries(NAMES)) {
        expect(textFor('audit', 'audit-source-failed', route, null, 1).line1).toBe(`Connection Audit: ${name} didn't update`);
      }
      expect(textFor('audit', 'audit-source-failed', 'service', null, 1).line2)
        .toBe("The audit is using the last copy that worked. Tap Who? for details. If it happens again next Friday, check the console's Friday log.");
      expect(textFor('audit', 'audit-source-failed', 'weird', null, 1).line1).toBe("Connection Audit: weird didn't update");
      expect(textFor('link', 'recon-failed', 'service', null).line1).toBe('The service check failed to run'); // only audit rows map
    });
    it('audit-rows-skipped picks singular / plural and is counted', () => {
      expect(textFor('audit', 'audit-rows-skipped', 'connect', null, 1))
        .toMatchObject({ line1: 'Connection Audit: 1 entry from Connect forms was left out', counted: true });
      expect(textFor('audit', 'audit-rows-skipped', 'service', null, 4).line1).toBe('Connection Audit: 4 entries from Youth service were left out');
      expect(textFor('audit', 'audit-rows-skipped', 'team', null, 2).line2)
        .toBe('Tap Who? to see which and why. Fix them in Elvanto; this clears after the next Friday update.');
    });
    it('audit-feed-stale texts', () => {
      expect(textFor('audit', 'audit-feed-stale', '', null, 1)).toMatchObject({ tier: 'now', counted: false,
        line1: "Connection Audit hasn't updated for over a week",
        line2: "On the console PC, check Friday's run finished and the console is up to date (link rev 16 or later)." });
    });
  });
});

describe('rev 32: console health codes', () => {
  it('eight entries: tiers now/now/now/later/later/now/now/now, fixed lines under 140 chars, CONSOLE_HEALTH_CODES lists them', () => {
    expect(CONSOLE_HEALTH_CODES).toEqual(['console-friday-failed', 'console-friday-missing', 'console-mail-failed', 'console-digest-failed', 'console-update-failed', 'console-backup-late', 'console-lists-stale', 'console-forms-short']);
    expect(CONSOLE_HEALTH_CODES.map((c) => TEXT[c]![0])).toEqual(['now', 'now', 'now', 'later', 'later', 'now', 'now', 'now']);
    for (const c of CONSOLE_HEALTH_CODES) {
      const t = textFor('link', c, 'console', null);
      expect(t.line1.length, c).toBeGreaterThan(0);
      expect(t.line2, c).not.toMatch(/\{|developer/);
      expect(t.counted, c).toBe(false);
    }
  });
  it('the pushed codes point at Admin > Is it working?', () => {
    for (const c of ['console-friday-failed', 'console-friday-missing', 'console-mail-failed', 'console-backup-late', 'console-forms-short']) expect(TEXT[c]![2]).toContain('Admin > Is it working?');
  });
});

describe('L3-3 (C7): no console page names, Setup issue codes', () => {
  it('no fix line names a console page (the page is Admin > Elvanto link)', () => {
    for (const [code, e] of Object.entries(TEXT)) expect(e[2], code).not.toMatch(/›|console's (Services|Lifegroups|Flows|Unclear|Advanced)|Unclear saves/);
    expect(TEXT['locked']![2]).toBe('Turn that type on in Admin > Youth Setup > Modules.');
    expect(TEXT['pending-24h']![2]).not.toMatch(/Advanced/);
    expect(TEXT['claimed-1h']![2]).not.toMatch(/Advanced/);
  });
  it('SETUP_CODES: the Vercel env codes plus the five console-* codes, each a known code', () => {
    expect([...SETUP_CODES].sort()).toEqual(['LINK_OFF', 'PUSH_OFF', 'SETUP_INCOMPLETE', 'UNSENT_SAVE_FAILED', 'note-unreadable', ...CONSOLE_HEALTH_CODES].sort());
    for (const c of SETUP_CODES) expect(TEXT[c], c).toBeDefined();
  });
  it('the SPA mirror of SETUP_CODES matches the server list', () => {
    const m = loadIndexHtml().match(/^const EL_SETUP = new Set\(\[([^\]]*)\]\)/m);
    expect(m).not.toBeNull();
    expect(m![1]!.split(',').map((x) => x.trim().replace(/^'|'$/g, '')).filter(Boolean).sort()).toEqual([...SETUP_CODES].sort());
  });
});

describe('Y12 + C5: plain words for eight alerts', () => {
  it.each([
    ['intake-purge-open', 'link', 'later', '1 old form was removed without being done.', '3 old forms were removed without being done.', 'Forms older than 8 weeks are removed. Check Elvanto for those families.'],
    ['recon-lifegroup-absent', 'reconcile', 'later', "1 lifegroup's report is not in the Friday file.", "3 lifegroups' reports are not in the Friday file.", "Check the group's category in Elvanto. The console reads only the categories in Sync settings."],
    ['svc6m-failed', 'link', 'later', 'Recent youth attendance could not be counted.', 'Recent youth attendance could not be counted.', 'Held consent forms show no attendance. It is tried again at the next save.'],
    ['auto-run-failed', 'server', 'now', 'The Friday auto save and texts did not run.', 'The Friday auto save and texts did not run.', 'No admin account is active. Turn one on in Accounts, then run it by hand.'],
    ['auto-run-error', 'server', 'now', 'The Friday auto save and texts did not run.', 'The Friday auto save and texts did not run.', 'Open Consents and run it by hand.'],
    ['NEWP_MATCH_FAILED', 'server', 'later', 'A new person was not matched to their student record.', 'A new person was not matched to their student record.', 'Open Drop home and link them by hand.'],
    ['NEWP_PICK_FAILED', 'server', 'later', "A new person's leader was not saved.", "A new person's leader was not saved.", 'Open Connect and pick the leader again.'],
    ['NEWP_RECORD_FAILED', 'server', 'later', 'A new person was sent, but their card was not made.', 'A new person was sent, but their card was not made.', 'Do not send them again. Tell their leader.'],
  ])('%s has its words, one and many', (code, cat, tier, one, many, line2) => {
    expect(TEXT[code]![0]).toBe(tier);
    expect(textFor(cat, code, '', null, 1).line1).toBe(one);
    expect(textFor(cat, code, '', null, 3).line1).toBe(many);
    expect(textFor(cat, code, '', null, 3).line2).toBe(line2);
  });
});
