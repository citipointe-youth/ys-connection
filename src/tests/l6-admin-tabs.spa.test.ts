// L6 T6 (AD-X6, 2 Jan 2027): Admin is four tabs: Is it working?, Elvanto link, Accounts, Youth Setup. Start of year is a sub-view.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const TABS = HTML.match(/^const ADMIN_TABS = .*$/m)![0];
const HOME = HTML.match(/^const ADMIN_TAB_HOME = .*$/m)![0];
const SUBS = HTML.match(/^const ADMIN_SUBS = .*$/m)![0];

function sw(page = 'admin') {
  const log: string[] = [];
  const t = new Function('log', `${TABS}\n${HOME}\n${SUBS}\nlet _setupQ; const navPush = () => log.push('push'); const S = { page: '${page}' }; let _adminTab = 'working', _adminScroll = null, _adminData = null;
    let _setupFlowSteps, _setupDraft, _setupServiceMinAttendance, _setupTermGapDays, _setupOpen;
    const go = (p) => log.push('go:' + p); const API = { get: async (p) => (p === '/accounts/users' ? [] : {}) };
    async function renderAdminView() { log.push('render:' + _adminTab); }
    function _setupLeaveAsk() { return false; }
    ${extractFn(HTML, 'switchAdminTab')}
    return { sw: switchAdminTab, tab: () => _adminTab };`)(log);
  return { ...t, log };
}

describe('L6 Admin tabs', () => {
  it('exactly the four tabs; working is the default', () => {
    const ids = new Function(`${TABS}; return ADMIN_TABS.map((t) => t[0]);`)();
    expect(ids).toEqual(['working', 'link', 'accounts', 'youthsetup']);
    expect(HTML).toMatch(/^let _adminTab = 'working';/m);
  });
  it('old ids open the tab that holds them', async () => {
    for (const [old, want] of [['problems', 'working'], ['errors', 'working'], ['newyear', 'startyear'], ['data', 'startyear'], ['startyear', 'startyear'],
      ['loginActivity', 'loginActivity'], ['import', 'import']]) {
      const t = sw();
      await t.sw(old);
      expect(t.tab(), old).toBe(want);
    }
    const t = sw();
    await t.sw('link'); // its own tab = the link page
    expect(t.log).toEqual(['go:link-admin']);
  });
  // Admin health round (10 Dec 2026): the working tab is one #aw list (_awHtml); each section's old element is a sheet (_awOpen).
  it('the working tab is the #aw list; its rows reach the link page and Import; each old section id is a sheet', () => {
    const v = extractFn(HTML, 'renderAdminView');
    expect(v).toContain('<div id="aw">${_awHtml(_awModel())}</div>');
    const a = extractFn(HTML, '_awHtml');
    expect(a).toContain("go('link-admin')");
    expect(a).toContain("switchAdminTab('import')");
    const o = extractFn(HTML, '_awOpen');
    for (const id of ['err-log', 'unsent-list', 'bus-unm', 'nc-mark', 'lk-status', 'sys-check', 'aw-tn']) expect(o).toContain(`'${id}'`);
  });
  it('the working pill carries the problems and link badge; the link page lights link', () => {
    const f = loadFns(['_adminTabsHtml', '_modOn'], `var S = { settings: {} };\n${TABS}\n${HOME}\nfunction esc(s) { return String(s); }
      function _attnMine() { return {}; } function _attnBadges() { return { problems: 2, link: 3 }; }`);
    const h = f._adminTabsHtml('link');
    expect(h).toContain(`tbbtn on" onclick="switchAdminTab('link')"`);
    expect(f._adminTabsHtml('startyear')).toContain(`tbbtn on" onclick="switchAdminTab('working')"`);
    expect(h).toContain('<span class="pill warn">5</span>');
    expect(h).toContain('adm-tabs');
    expect(extractFn(HTML, 'renderLinkAdmin')).toContain("_adminTabsHtml('link')");
  });
  it('the link tab is hidden when liveLink is off', () => {
    const f = loadFns(['_adminTabsHtml', '_modOn'], `var S = { settings: { ministryConfig: { modules: { liveLink: false } } } };\n${TABS}\n${HOME}\nfunction esc(s) { return String(s); }
      function _attnMine() { return {}; } function _attnBadges() { return {}; }`);
    const h = f._adminTabsHtml('working');
    expect(h).not.toContain("switchAdminTab('link')");
    expect(h.match(/<button/g)).toHaveLength(3);
  });
  it('_navSnap records an admin sub-view, so Back closes it', () => {
    const snap = (tab: string) => loadFns(['_navSnap'], `${SUBS}\nvar S = { page: 'admin' }; var LINK = {}; var _adminTab = '${tab}';`)._navSnap();
    for (const t of ['startyear', 'import', 'loginActivity']) expect(snap(t).t, t).toBe(t);
    expect(snap('working').t).toBeNull();
  });
});
