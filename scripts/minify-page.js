// Item 11: strips comments and whitespace from public/index.html in the Vercel build (vercel-build). Globals keep their names
// (onclick strings call them); esbuild still renames shadowing locals, joins constant strings and writes undefined as void 0.
// Only the first <style> block and the line-anchored inline <script> blocks are touched (there are <style> strings inside the
// script's templates). Writes only when VERCEL is set, and never to the working page on Windows (a local `vercel build`
// sets VERCEL too; Vercel's build is Linux). No source map is kept:
// scripts/map-error-line.js rebuilds one from the commit.
// node scripts/minify-page.js [file]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const esbuild = require('esbuild');

const STYLE = /^(<style>\n)([\s\S]*?)(^<\/style>)/m;
const SCRIPT = /(^<script(?![^>]*\bsrc=)[^>]*>\n)([\s\S]*?)(^<\/script>)/gim;
// lineLimit keeps a reported line:col short enough to read.
const OPTS = { charset: 'utf8', minifyWhitespace: true, lineLimit: 500, legalComments: 'none' };
const lines = (s) => s.split('\n').length - 1;

/** { html, blocks } where blocks[i] = { outLine, outLines, srcLine, map } (1-based first line of each script's code). */
function minifyPage(source) {
  const src = source.replace(/\r\n/g, '\n');
  if (!STYLE.test(src)) throw new Error('minify-page: no <style> block');
  const styled = src.replace(STYLE, (_, a, code, z) => a + esbuild.transformSync(code, { ...OPTS, loader: 'css' }).code + z);
  const cut = lines(src) - lines(styled); // the CSS sits above every script, so each script moved up by this much
  const blocks = [];
  let shift = 0;
  const html = styled.replace(SCRIPT, (m, a, code, z, at) => {
    const out = esbuild.transformSync(code, { ...OPTS, loader: 'js', sourcemap: 'external' });
    const styledLine = lines(styled.slice(0, at + a.length)) + 1;
    blocks.push({ outLine: styledLine - shift, outLines: lines(out.code), srcLine: styledLine + cut, map: out.map });
    shift += lines(code) - lines(out.code);
    return a + out.code + z;
  });
  if (!blocks.length) throw new Error('minify-page: no inline <script> block');
  return { html, blocks };
}

module.exports = { minifyPage };

if (require.main === module) {
  if (!process.env.VERCEL || (!process.argv[2] && process.platform === 'win32')) { console.log('minify-page: not a Vercel build, the page is left as it is'); process.exit(0); }
  const file = process.argv[2] || path.join(__dirname, '..', 'public', 'index.html');
  const before = fs.readFileSync(file, 'utf8');
  const { html } = minifyPage(before);
  // The same parse check the ship runs, on the output, before anything is replaced.
  const tmp = path.join(os.tmpdir(), `minify-page-${process.pid}.html`);
  fs.writeFileSync(tmp, html);
  const r = spawnSync(process.execPath, [path.join(__dirname, 'check-spa-syntax.js'), tmp], { stdio: 'inherit' });
  fs.unlinkSync(tmp);
  if (r.status !== 0) { console.error('minify-page: the output does not parse'); process.exit(1); }
  fs.writeFileSync(file, html);
  console.log(`minify-page: ${Buffer.byteLength(before)} -> ${Buffer.byteLength(html)} bytes`);
}
