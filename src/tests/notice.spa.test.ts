// Notices SPA: the REAL functions from public/index.html run against small stubs (extract-and-run, no server).
import { describe, it, expect } from 'vitest';
import { loadIndexHtml, extractFn } from './helpers/extract-fn';

const FNS = ['esc', '_noticesOn', '_noticeSender', '_noticeToList', '_adminNotices', '_noticeCanDelete', '_noticeCardHtml', '_noticesHtml', 'moreItems'];
const HTML = loadIndexHtml();
const BODY = FNS.map((n) => extractFn(HTML, n)).join('\n');
const QUADS = HTML.match(/^const NOTICE_QUADS = \[[\s\S]*?\];$/m)![0];

function env(role: string, notices: string) {
  const prelude = `
    const S = { user: { id: 'u', role: '${role}' }, settings: { ministryConfig: { modules: { notices: '${notices}' } } } };
    ${QUADS}
    const icS = () => '', icN = () => '';
    const _relTime = () => 'just now';
    const _prayersOn = () => true, _busOn = () => false, _nyOn = () => false, _linkOn = () => false;
    const L = (k) => k;`;
  return new Function(`${prelude}\n${BODY}\nreturn { ${FNS.join(', ')} };`)();
}
const HOSTILE = '<img src=x onerror=alert(1)>';
const note = (o: any = {}) => ({ id: 'n1', title: 't', body: 'b', recipients: ['b79'], senderName: 'Admin', createdAt: new Date().toISOString(), ...o });

describe('notices SPA', () => {
  it('module off or wrong role: no More entry, no Home card', () => {
    expect(env('admin', 'off').moreItems().map((m: any) => m.id)).not.toContain('notices');
    expect(env('grade', 'on').moreItems().map((m: any) => m.id)).not.toContain('notices');
  });
  it('module on: admin and oversight get the More entry; quad reads the bell (L4 T8, HC-?7 D)', () => {
    for (const r of ['admin', 'oversight']) expect(env(r, 'on').moreItems().map((m: any) => m.id)).toContain('notices');
    expect(env('quad', 'on').moreItems().map((m: any) => m.id)).not.toContain('notices');
  });
  // L4 T12 (HC-?7 D): the Home notices card is gone; the header bell lists notices (l4-bell.spa).
  it('escapes HTML in title, body and sender', () => {
    const html = env('admin', 'on')._noticesHtml([note({ title: HOSTILE, body: HOSTILE, senderName: HOSTILE })]);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });
  it('compose form, recipients and delete only for admin/oversight', () => {
    const adm = env('oversight', 'on')._noticesHtml([note()]);
    expect(adm).toContain('nt-send');
    expect(adm).toContain('To: Junior Guys');
    expect(adm).toContain('deleteNotice');
    const quad = env('quad', 'on')._noticesHtml([note()]);
    expect(quad).not.toContain('nt-send');
    expect(quad).not.toContain('deleteNotice');
    expect(quad).not.toContain('To:');
  });
});
