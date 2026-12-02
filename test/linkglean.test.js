/* Tests for linkglean. Plain node:test, zero dependencies — except the
   optional jsdom UI smoke test at the bottom, which skips itself when
   jsdom is not installed (it lives in /tmp on the author's machine and
   is a dev-only check, never a shipped dependency). */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const lg = require('../src/linkglean.js');

let JSDOM = null;
const jsdomCandidates = [
  process.env.JSDOM_PATH,
  '/tmp/jsdom-test/node_modules/jsdom',
  process.env.HOME + '/workspace/jsdom-check/node_modules/jsdom'
].filter(Boolean);
for (const candidate of jsdomCandidates) {
  try {
    JSDOM = require(candidate).JSDOM;
    break;
  } catch (err) {
    JSDOM = null;
  }
}

function fakeAnchor(href, text) {
  return {
    getAttribute: function (name) { return name === 'href' ? href : null; },
    textContent: text
  };
}

function fakeDoc(baseURI, anchors) {
  return {
    baseURI: baseURI,
    querySelectorAll: function () { return anchors; }
  };
}

test('normalizeUrl: resolves relative links and strips fragments', function () {
  assert.equal(
    lg.normalizeUrl('/about#team', 'https://example.com/blog/post'),
    'https://example.com/about'
  );
  assert.equal(
    lg.normalizeUrl('guide.pdf', 'https://example.com/blog/post'),
    'https://example.com/blog/guide.pdf'
  );
  assert.equal(
    lg.normalizeUrl('https://EXAMPLE.com/A?x=1#y', 'https://example.com/'),
    'https://example.com/A?x=1'
  );
});

test('normalizeUrl: keeps mailto and tel, drops junk', function () {
  assert.equal(lg.normalizeUrl('mailto:hi@example.com', 'https://example.com/'), 'mailto:hi@example.com');
  assert.equal(lg.normalizeUrl('tel:+911234567890', 'https://example.com/'), 'tel:+911234567890');
  assert.equal(lg.normalizeUrl('javascript:void(0)', 'https://example.com/'), null);
  assert.equal(lg.normalizeUrl('data:text/html,hi', 'https://example.com/'), null);
  assert.equal(lg.normalizeUrl('#top', 'https://example.com/'), null);
  assert.equal(lg.normalizeUrl('', 'https://example.com/'), null);
  assert.equal(lg.normalizeUrl('   ', 'https://example.com/'), null);
  assert.equal(lg.normalizeUrl('ftp://example.com/file', 'https://example.com/'), null);
  assert.equal(lg.normalizeUrl('http://[invalid', 'https://example.com/'), null);
});

test('classifyUrl: same-site, subdomains, file types', function () {
  assert.deepEqual(lg.classifyUrl('https://example.com/page', 'example.com'),
    { domain: 'example.com', sameSite: true, fileType: 'Page' });
  assert.deepEqual(lg.classifyUrl('https://blog.example.com/post', 'example.com'),
    { domain: 'blog.example.com', sameSite: true, fileType: 'Page' });
  assert.deepEqual(lg.classifyUrl('https://other.org/x', 'example.com'),
    { domain: 'other.org', sameSite: false, fileType: 'Page' });
  // File type survives a query string, and case does not matter.
  assert.equal(lg.classifyUrl('https://cdn.org/guide.PDF?download=1', 'example.com').fileType, 'PDF');
  assert.equal(lg.classifyUrl('https://cdn.org/pack.zip', 'example.com').fileType, 'Archive');
  assert.equal(lg.classifyUrl('https://cdn.org/song.mp3', 'example.com').fileType, 'Audio');
  assert.equal(lg.classifyUrl('https://cdn.org/photo.webp', 'example.com').fileType, 'Image');
  assert.equal(lg.classifyUrl('https://cdn.org/weird.xyz', 'example.com').fileType, 'File');
  assert.equal(lg.classifyUrl('https://example.com/page.html', 'example.com').fileType, 'Page');
  assert.equal(lg.classifyUrl('https://example.com/page.php?id=2', 'example.com').fileType, 'Page');
  assert.deepEqual(lg.classifyUrl('mailto:hi@example.com', 'example.com'),
    { domain: 'email', sameSite: false, fileType: 'Email' });
  assert.deepEqual(lg.classifyUrl('tel:+911234567890', 'example.com'),
    { domain: 'phone', sameSite: false, fileType: 'Phone' });
});

test('glean: dedupes, counts duplicates, groups by domain', function () {
  const doc = fakeDoc('https://example.com/blog/post', [
    fakeAnchor('/about', 'About'),
    fakeAnchor('https://example.com/about', 'About again'),
    fakeAnchor('https://example.com/guide.pdf?download=1', 'Guide PDF'),
    fakeAnchor('https://github.com/codewithkrrish/linkglean', 'linkglean repo'),
    fakeAnchor('https://github.com/codewithkrrish/linkglean', 'linkglean repo again'),
    fakeAnchor('https://blog.example.com/post-2', 'Subdomain post'),
    fakeAnchor('mailto:hi@example.com', 'Email me'),
    fakeAnchor('javascript:void(0)', 'Do nothing'),
    fakeAnchor('#top', 'Back to top'),
    fakeAnchor('', 'Empty'),
    fakeAnchor('https://cdn.example.org/photo.png', 'A photo'),
    fakeAnchor('/about', 'About third time')
  ]);
  const result = lg.glean(doc);
  assert.equal(result.unique, 6);
  assert.equal(result.duplicates, 3);
  assert.equal(result.total, 9);
  assert.equal(result.internal, 3);
  assert.equal(result.external, 3);
  assert.equal(result.host, 'example.com');
  assert.deepEqual(result.byType, { Page: 3, PDF: 1, Email: 1, Image: 1 });
  // Groups: biggest first, ties alphabetical.
  assert.deepEqual(
    result.groups.map(function (g) { return g.domain + ':' + g.links.length; }),
    ['example.com:2', 'blog.example.com:1', 'cdn.example.org:1', 'email:1', 'github.com:1']
  );
  const about = result.links.find(function (l) { return l.url === 'https://example.com/about'; });
  assert.equal(about.occurrences, 3);
  assert.equal(about.text, 'About');
});

test('glean: empty text falls back to the URL, long text is trimmed', function () {
  const doc = fakeDoc('https://example.com/', [
    fakeAnchor('https://example.com/x', ''),
    fakeAnchor('https://example.com/y', '   word '.repeat(30))
  ]);
  const result = lg.glean(doc);
  assert.equal(result.links[0].text, 'https://example.com/x');
  assert.ok(result.links[1].text.length <= 80);
  assert.ok(result.links[1].text.endsWith('…'));
});

test('toMarkdown: exact output, brackets escaped, duplicates noted', function () {
  const doc = fakeDoc('https://example.com/', [
    fakeAnchor('https://example.com/a', 'A page'),
    fakeAnchor('https://other.org/b.pdf', 'B, the [doc]'),
    fakeAnchor('https://example.com/a', 'A again')
  ]);
  const md = lg.toMarkdown(lg.glean(doc));
  assert.equal(md,
    '# Links gleaned from example.com\n' +
    '\n' +
    '2 unique links (1 on this site, 1 external), 1 duplicates skipped.\n' +
    '\n' +
    '## example.com (1)\n' +
    '\n' +
    '- [A page](https://example.com/a) (linked 2 times)\n' +
    '\n' +
    '## other.org (1)\n' +
    '\n' +
    '- [B, the \\[doc\\]](https://other.org/b.pdf)\n');
});

test('toCSV: header, quoting, one row per link', function () {
  const doc = fakeDoc('https://example.com/', [
    fakeAnchor('https://example.com/a', 'A page'),
    fakeAnchor('https://other.org/b.pdf', 'B, the "doc"'),
    fakeAnchor('https://example.com/a', 'A again')
  ]);
  const csv = lg.toCSV(lg.glean(doc));
  assert.equal(csv,
    'url,text,domain,type,internal,occurrences\n' +
    'https://example.com/a,A page,example.com,Page,yes,2\n' +
    'https://other.org/b.pdf,"B, the ""doc""",other.org,PDF,no,1\n');
});

test('fixture page: real markup end to end', function () {
  const html = fs.readFileSync(path.join(__dirname, 'fixture.html'), 'utf8');
  const anchors = [];
  const re = /<a\s+[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    anchors.push(fakeAnchor(match[1], match[2].replace(/<[^>]+>/g, '')));
  }
  assert.equal(anchors.length, 12);
  const result = lg.glean(fakeDoc('https://example.com/blog/post', anchors));
  assert.equal(result.unique, 6);
  assert.equal(result.duplicates, 3);
  assert.equal(result.internal, 3);
  assert.equal(result.external, 3);
});

/* ---- built artifacts ---- */

test('built bookmarklet: one line, valid JS, opens the panel', { skip: !JSDOM }, function () {
  const href = fs.readFileSync(path.join(__dirname, '..', 'bookmarklet.js'), 'utf8').trim();
  assert.ok(href.startsWith('javascript:'), 'must start with javascript:');
  assert.ok(!href.includes('\n'), 'must be a single line');
  const code = decodeURIComponent(href.slice('javascript:'.length));
  const tmp = path.join(__dirname, 'built-check.js');
  fs.writeFileSync(tmp, code);
  try {
    execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
  } finally {
    fs.unlinkSync(tmp);
  }
  const html = fs.readFileSync(path.join(__dirname, 'fixture.html'), 'utf8');
  const dom = new JSDOM(html, { url: 'https://example.com/blog/post', runScripts: 'dangerously' });
  dom.window.eval(code);
  const panel = dom.window.document.getElementById('linkglean-panel');
  assert.ok(panel, 'panel should be in the DOM after running the bookmarklet');
  assert.match(panel.querySelector('.lg-sub').textContent, /6 unique links/);
  assert.equal(panel.querySelectorAll('.lg-link').length, 6);
  // Search filter narrows the list.
  const search = panel.querySelector('input[type="search"]');
  search.value = 'github';
  search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(panel.querySelectorAll('.lg-link').length, 1);
  // Close button removes the panel; running again brings it back.
  panel.querySelector('.lg-close').click();
  assert.equal(dom.window.document.getElementById('linkglean-panel'), null);
  dom.window.eval(code);
  assert.ok(dom.window.document.getElementById('linkglean-panel'));
});

test('userscript: header is valid and boot code is present', function () {
  const userJs = fs.readFileSync(path.join(__dirname, '..', 'linkglean.user.js'), 'utf8');
  assert.match(userJs, /\/\/ ==UserScript==/);
  assert.match(userJs, /\/\/ @match\s+\*:\/\/\*\/\*/);
  assert.match(userJs, /\/\/ @grant\s+none/);
  assert.match(userJs, /Glean links/);
  assert.match(userJs, /linkglean\.openPanel/);
});
