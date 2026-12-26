// Item 11: the deploy build strips comments and whitespace from the SPA, renames nothing, and writes only on Vercel.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadIndexHtml } from './helpers/extract-fn';

const ROOT = join(__dirname, '..', '..');
const { minifyPage } = require(join(ROOT, 'scripts', 'minify-page.js'));
const { mapLine } = require(join(ROOT, 'scripts', 'map-error-line.js'));
const html = loadIndexHtml();

const SMALL = `<!DOCTYPE html>
<head>
<style>
/* a comment */
.a  {  color : red  }
</style>
</head>
<body>
<script>
// a comment
const keptName = () => '<style>\\n  /* inside a string */  </style>';
function alsoKept(value) {
  const inner = \`<style>
  .b { }
</style>\`;
  return keptName() + inner + value;
}
function thrower() { throw new Error('boom'); }
</script>
</body>
`;

describe('item 11 minifyPage', () => {
  it('drops comments and spacing, keeps names, leaves <style> inside the script alone', () => {
    const out = minifyPage(SMALL).html;
    expect(out).not.toContain('a comment');
    expect(out).toContain('.a{color:red}');
    expect(out).toContain('keptName');
    expect(out).toContain('alsoKept(value)');
    expect(out).toContain('/* inside a string */');
    expect(out).toContain('<style>\n  .b { }\n</style>');
  });
  it('the real page: smaller, same top-level names, parses', () => {
    const { html: out, blocks } = minifyPage(html);
    expect(out.length).toBeLessThan(html.length * 0.85);
    const names = [...html.replace(/\r\n/g, '\n').matchAll(/^(?:async )?function ([\w$]+)\(/gm)].map((m) => m[1]!);
    for (const n of names) expect(out).toContain(`function ${n}(`);
    expect(blocks.length).toBe(1);
    const dir = mkdtempSync(join(tmpdir(), 'mp-'));
    writeFileSync(join(dir, 'i.html'), out);
    expect(spawnSync(process.execPath, [join(ROOT, 'scripts', 'check-spa-syntax.js'), join(dir, 'i.html')]).status).toBe(0);
    rmSync(dir, { recursive: true, force: true });
  });
  it('a reported line:col maps back to the source line', () => {
    const out = minifyPage(html).html.split('\n');
    const needle = 'function _swStale(';
    const line = out.findIndex((l: string) => l.includes(needle)) + 1;
    const col = out[line - 1]!.indexOf(needle) + 1;
    const r = mapLine(html, line, col);
    expect(r.text).toContain('function _swStale(keys)');
    const srcLine = html.split(/\r?\n/).findIndex((l) => l.startsWith('function _swStale(')) + 1;
    expect(r.line).toBe(srcLine);
    expect(mapLine(html, 2, 1)).toBeNull();
  });
  it('the command writes only when VERCEL is set', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mp-'));
    const file = join(dir, 'index.html');
    copyFileSync(join(ROOT, 'public', 'index.html'), file);
    const run = (vercel: string) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'minify-page.js'), file], { env: { ...process.env, VERCEL: vercel }, encoding: 'utf8' });
    expect(run('').status).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(html);
    const r = run('1');
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(file, 'utf8').length).toBeLessThan(html.length);
    writeFileSync(file, '<style>\n</style>\n<script>\nfunction (\n</script>\n');
    expect(run('1').status).not.toBe(0);
    rmSync(dir, { recursive: true, force: true });
  });
  // `vercel build` run by hand sets VERCEL too. Vercel's own build is Linux. A copy of the script, so the real page is never at risk.
  it.runIf(process.platform === 'win32')('on Windows the working page is left alone, VERCEL set or not', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mp-'));
    mkdirSync(join(dir, 'scripts'));
    mkdirSync(join(dir, 'public'));
    for (const f of ['minify-page.js', 'check-spa-syntax.js']) copyFileSync(join(ROOT, 'scripts', f), join(dir, 'scripts', f));
    copyFileSync(join(ROOT, 'public', 'index.html'), join(dir, 'public', 'index.html'));
    const r = spawnSync(process.execPath, [join(dir, 'scripts', 'minify-page.js')], { env: { ...process.env, VERCEL: '1', NODE_PATH: join(ROOT, 'node_modules') }, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(dir, 'public', 'index.html'), 'utf8')).toBe(html);
    rmSync(dir, { recursive: true, force: true });
  });
  it('vercel-build minifies before the migrations', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.scripts['vercel-build']).toBe('node scripts/minify-page.js && tsx scripts/migrate.ts');
  });
});
