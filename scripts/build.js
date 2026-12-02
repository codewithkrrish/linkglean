/* Build the shippable artifacts from src/linkglean.js.
 *
 * Outputs (all committed to the repo):
 *   bookmarklet.js    — one-line javascript: URL, self-contained, drag to install
 *   linkglean.user.js — Tampermonkey / Violentmonkey userscript (readable source)
 *   demo/index.html   — demo page with the real install link baked in
 *
 * Run: node scripts/build.js
 *
 * The minifier below is deliberately small: it walks the source tracking
 * string state, strips comments, and collapses whitespace. It is safe
 * for this codebase because src/linkglean.js never puts `//` or `/*`
 * inside a string literal — and the test suite runs node --check plus a
 * live jsdom smoke test against the built bookmarklet, so a bad minify
 * would fail loudly instead of shipping.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'linkglean.js');
const BOOKMARKLET_OUT = path.join(ROOT, 'bookmarklet.js');
const USERSCRIPT_OUT = path.join(ROOT, 'linkglean.user.js');
const DEMO_TEMPLATE = path.join(ROOT, 'demo', 'index.template.html');
const DEMO_OUT = path.join(ROOT, 'demo', 'index.html');

function regexCanStartHere(out) {
  // A slash starts a regex literal (not division, not a comment) when the
  // previous meaningful token cannot end an expression: an opener, an
  // operator, or a keyword like return / typeof.
  if (!out) { return true; }
  var tail = out.replace(/\s+$/, '');
  if (!tail) { return true; }
  var last = tail[tail.length - 1];
  if ('=(:,[!&|?{};+-*%<>^~'.indexOf(last) !== -1) { return true; }
  return /\b(return|typeof|case|delete|void|in|of|new|instanceof|yield|await|else|do)$/.test(tail);
}

function minify(src) {
  let out = '';
  let i = 0;
  let stringQuote = null;
  let escaped = false;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1] || '';
    if (stringQuote) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === stringQuote) {
        stringQuote = null;
      }
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      stringQuote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') { i += 1; }
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { i += 1; }
      i += 2;
      continue;
    }
    // Regex literal: copy it whole, so a quote or slash inside it can
    // never desync the string tracking above.
    if (ch === '/' && regexCanStartHere(out)) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length) {
        const c = src[j];
        if (c === '\\') { j += 2; continue; }
        if (c === '[') { inClass = true; }
        if (c === ']') { inClass = false; }
        if (c === '/' && !inClass) { break; }
        if (c === '\n') { break; }
        j += 1;
      }
      // Include the closing slash and any flags (g, i, m, s, u, y).
      if (j < src.length && src[j] === '/') { j += 1; }
      while (j < src.length && /[a-z]/i.test(src[j])) { j += 1; }
      out += src.slice(i, j);
      i = j;
      continue;
    }
    if (ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r') {
      // Collapse a run of whitespace to one space, but never glue two
      // word characters together across a removed newline.
      let j = i;
      while (j < src.length && /\s/.test(src[j])) { j += 1; }
      const prev = out[out.length - 1] || '';
      const following = src[j] || '';
      const needsSpace = /[A-Za-z0-9_$]/.test(prev) && /[A-Za-z0-9_$]/.test(following);
      if (needsSpace) { out += ' '; }
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out.trim();
}

function main() {
  const src = fs.readFileSync(SRC, 'utf8');
  const versionMatch = src.match(/VERSION = '([^']+)'/);
  const version = versionMatch ? versionMatch[1] : '1.0.0';

  const min = minify(src);
  const bookmarkletCode = '(function(){' + min + ';window.linkglean.openPanel(document);})();';
  const href = 'javascript:' + encodeURIComponent(bookmarkletCode);
  fs.writeFileSync(BOOKMARKLET_OUT, href + '\n');
  console.log('bookmarklet.js: ' + href.length + ' chars (' +
    (href.length / 1024).toFixed(1) + ' KB)');

  const userscriptHeader = [
    '// ==UserScript==',
    '// @name         linkglean',
    '// @namespace    https://github.com/codewithkrrish/linkglean',
    '// @version      ' + version,
    '// @description  Harvest every link on the page you are viewing — deduped, grouped by domain, copy as Markdown or download as CSV.',
    '// @author       Krrish',
    '// @match        *://*/*',
    '// @grant        none',
    '// @run-at       document-idle',
    '// ==/UserScript==',
    ''
  ].join('\n');
  const userscriptBoot = [
    '',
    '/* Userscript boot: a small floating button on every page. It stays',
    '   out of the way until clicked, and never runs inside iframes. */',
    '(function () {',
    "  'use strict';",
    '  if (window.top !== window.self) { return; }',
    '  var btn = document.createElement(\'button\');',
    "  btn.textContent = 'Glean links';",
    "  btn.setAttribute('aria-label', 'Glean links on this page');",
    "  btn.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483646;' +",
    "    'background:#2f6b33;color:#fff;border:none;border-radius:999px;padding:10px 16px;' +",
    "    'font:600 14px -apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,sans-serif;' +",
    "    'cursor:pointer;box-shadow:0 4px 16px rgba(28,36,26,0.35);';",
    "  btn.addEventListener('click', function () { window.linkglean.openPanel(document); });",
    '  function addButton() {',
    '    if (document.body && !document.getElementById(\'linkglean-float-btn\')) {',
    "      btn.id = 'linkglean-float-btn';",
    '      document.body.appendChild(btn);',
    '    }',
    '  }',
    "  if (document.readyState === 'loading') {",
    "    document.addEventListener('DOMContentLoaded', addButton);",
    '  } else {',
    '    addButton();',
    '  }',
    '})();',
    ''
  ].join('\n');
  fs.writeFileSync(USERSCRIPT_OUT, userscriptHeader + src + userscriptBoot);
  console.log('linkglean.user.js: ' + fs.statSync(USERSCRIPT_OUT).size + ' bytes');

  const template = fs.readFileSync(DEMO_TEMPLATE, 'utf8');
  if (!template.includes('{{BOOKMARKLET_HREF}}')) {
    throw new Error('demo template is missing the {{BOOKMARKLET_HREF}} placeholder');
  }
  const demo = template
    .split('{{BOOKMARKLET_HREF}}').join(href)
    .split('{{VERSION}}').join(version)
    .split('{{BOOKMARKLET_KB}}').join((href.length / 1024).toFixed(1));
  fs.writeFileSync(DEMO_OUT, demo);
  console.log('demo/index.html: install link baked in');
}

main();
