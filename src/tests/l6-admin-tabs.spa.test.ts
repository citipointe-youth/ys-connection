// L6 T6 (AD-X6): Admin is four tabs: Is it working?, Accounts, Youth Setup, Start of year.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const TABS = HTML.match(/^const ADMIN_TABS = .*$/m)![0];
const HOME = HTML.match(/^const ADMIN_TAB_HOME = .*$/m)![0];

function sw(page = 'admin') {
  const log: string[] = [];
  const t = new Function('log', `${TABS}\n${HOME}\nconst S = { page: '${page}' }; let _adminTab = 'working', _adminScroll = null, _adminData = null;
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
    expect(ids).toEqual(['working', 'accounts', 'youthsetup', 'startyear']);
    expect(HTML).toMatch(/^let _adminTab = 'working';/m);
  });
  it('old ids open the tab that holds them', async () => {
    for (const [old, want] of [['problems', 'working'], ['errors', 'working'], ['link', 'working'], ['newyear', 'startyear'], ['data', 'startyear'],
      ['loginActivity', 'loginActivity'], ['import', 'import']]) {
      const t = sw();
      await t.sw(old);
      expect(t.tab(), old).toBe(want);
    }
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
  it('the working pill carries the problems and link badge; the link page lights working', () => {
    const f = loadFns(['_adminTabsHtml', '_modOn'], `var S = {};\n${TABS}\n${HOME}\nfunction esc(s) { return String(s); }
      function _attnMine() { return {}; } function _attnBadges() { return { problems: 2, link: 3 }; }`);
    const h = f._adminTabsHtml('link');
    expect(h).toContain(`tbbtn on" onclick="switchAdminTab('working')"`);
    expect(h).toContain('<span class="pill warn">5</span>');
    expect(h).toContain('adm-tabs');
    expect(extractFn(HTML, 'renderLinkAdmin')).toContain("_adminTabsHtml('working')");
  });
});
