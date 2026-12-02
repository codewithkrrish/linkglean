// ==UserScript==
// @name         linkglean
// @namespace    https://github.com/codewithkrrish/linkglean
// @version      1.0.0
// @description  Harvest every link on the page you are viewing — deduped, grouped by domain, copy as Markdown or download as CSV.
// @author       Krrish
// @match        *://*/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==
/* linkglean — harvest every link on the page you are looking at.
 *
 * I kept losing links. I would read a long article, a docs page, a forum
 * thread, and want the list of everything it pointed to — the PDFs, the
 * source repos, the related posts — without opening twenty tabs or
 * copy-pasting one by one. So this: one click, every link on the page,
 * deduped, grouped by domain, ready to copy as Markdown or download
 * as a file.
 *
 * One file, no dependencies. It runs as a bookmarklet, as a userscript,
 * or dropped into any page with a script tag. The extraction part is
 * pure functions so it can be tested without a browser.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.linkglean = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '1.0.0';

  /* Schemes that are never real destinations. */
  var DEAD_SCHEMES = ['javascript:', 'data:', 'blob:', 'vbscript:'];

  /* File extension -> short human label. Anything not listed here and
     without an extension is just a page; an unknown extension is a file.
     Web-page extensions are pages too — .html is not a download. */
  var FILE_LABELS = {
    html: 'Page', htm: 'Page', php: 'Page', asp: 'Page', aspx: 'Page',
    jsp: 'Page', cgi: 'Page',
    pdf: 'PDF', doc: 'Doc', docx: 'Doc', odt: 'Doc', rtf: 'Doc',
    xls: 'Sheet', xlsx: 'Sheet', ods: 'Sheet',
    ppt: 'Slides', pptx: 'Slides', odp: 'Slides',
    zip: 'Archive', rar: 'Archive', '7z': 'Archive', tar: 'Archive',
    gz: 'Archive', bz2: 'Archive', xz: 'Archive',
    mp3: 'Audio', wav: 'Audio', flac: 'Audio', ogg: 'Audio', m4a: 'Audio',
    mp4: 'Video', mov: 'Video', webm: 'Video', mkv: 'Video', avi: 'Video',
    jpg: 'Image', jpeg: 'Image', png: 'Image', gif: 'Image',
    webp: 'Image', svg: 'Image', avif: 'Image', bmp: 'Image', ico: 'Image',
    exe: 'App', dmg: 'App', msi: 'App', pkg: 'App', appimage: 'App',
    deb: 'App', rpm: 'App',
    epub: 'eBook', mobi: 'eBook',
    csv: 'Data', tsv: 'Data', json: 'Data', xml: 'Data',
    torrent: 'Torrent'
  };

  var MAX_TEXT_LENGTH = 80;
  var PANEL_ID = 'linkglean-panel';

  function startsWith(str, prefix) {
    return str.slice(0, prefix.length) === prefix;
  }

  function endsWith(str, suffix) {
    return str.slice(-suffix.length) === suffix;
  }

  function cleanText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function truncate(text, max) {
    if (text.length <= max) { return text; }
    return text.slice(0, max - 1).trimEnd() + '…';
  }

  /* Resolve a raw href against the page URL. Returns the cleaned absolute
     URL string, or null when the href is not a harvestable link. Fragments
     are stripped, so the same destination linked twice with different
     anchors counts once. mailto: and tel: links are kept as-is. */
  function normalizeUrl(href, base) {
    var raw = cleanText(href);
    if (!raw || raw.charAt(0) === '#') { return null; }
    var lower = raw.toLowerCase();
    for (var i = 0; i < DEAD_SCHEMES.length; i++) {
      if (startsWith(lower, DEAD_SCHEMES[i])) { return null; }
    }
    if (startsWith(lower, 'mailto:') || startsWith(lower, 'tel:')) {
      return raw;
    }
    var url;
    try {
      url = new URL(raw, base);
    } catch (err) {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') { return null; }
    url.hash = '';
    return url.href;
  }

  /* Work out what a normalized URL is: which site it belongs to, whether
     it stays on the page's own site, and what kind of file it points to. */
  function classifyUrl(normalized, baseHost) {
    var lower = normalized.toLowerCase();
    if (startsWith(lower, 'mailto:')) {
      return { domain: 'email', sameSite: false, fileType: 'Email' };
    }
    if (startsWith(lower, 'tel:')) {
      return { domain: 'phone', sameSite: false, fileType: 'Phone' };
    }
    var url = new URL(normalized);
    var host = url.hostname;
    var sameSite = host === baseHost || endsWith(host, '.' + baseHost);
    var path = url.pathname;
    var dot = path.lastIndexOf('.');
    var slash = path.lastIndexOf('/');
    var fileType = 'Page';
    if (dot > slash) {
      var ext = path.slice(dot + 1).toLowerCase();
      fileType = FILE_LABELS[ext] || 'File';
    }
    return { domain: host, sameSite: sameSite, fileType: fileType };
  }

  function anchorHref(anchor) {
    if (anchor.getAttribute) {
      return anchor.getAttribute('href') || '';
    }
    return anchor.href || '';
  }

  function anchorText(anchor) {
    var text = '';
    if (anchor.textContent != null) {
      text = anchor.textContent;
    } else if (anchor.innerText != null) {
      text = anchor.innerText;
    } else if (anchor.text != null) {
      text = anchor.text;
    }
    return truncate(cleanText(text), MAX_TEXT_LENGTH);
  }

  /* Pull every link off a document (or any object with querySelectorAll
     and a baseURI — that is what makes this testable in plain Node). */
  function collectLinks(doc) {
    var base = doc.baseURI || doc.URL || 'about:blank';
    var baseHost = '';
    try {
      baseHost = new URL(base).hostname;
    } catch (err) {
      baseHost = '';
    }
    var anchors = doc.querySelectorAll('a[href]');
    var seen = {};
    var links = [];
    var duplicates = 0;
    for (var i = 0; i < anchors.length; i++) {
      var normalized = normalizeUrl(anchorHref(anchors[i]), base);
      if (!normalized) { continue; }
      if (seen[normalized]) {
        seen[normalized].occurrences += 1;
        duplicates += 1;
        continue;
      }
      var info = classifyUrl(normalized, baseHost);
      var text = anchorText(anchors[i]) || normalized;
      var link = {
        url: normalized,
        text: text,
        domain: info.domain,
        sameSite: info.sameSite,
        fileType: info.fileType,
        occurrences: 1
      };
      seen[normalized] = link;
      links.push(link);
    }
    return { base: base, baseHost: baseHost, links: links, duplicates: duplicates };
  }

  function compareLinks(a, b) {
    if (a.url < b.url) { return -1; }
    if (a.url > b.url) { return 1; }
    return 0;
  }

  function compareGroups(a, b) {
    if (b.links.length !== a.links.length) {
      return b.links.length - a.links.length;
    }
    if (a.domain < b.domain) { return -1; }
    if (a.domain > b.domain) { return 1; }
    return 0;
  }

  /* The main entry point: harvest, dedupe, group, count. */
  function glean(doc) {
    var collected = collectLinks(doc);
    var byDomain = {};
    var byType = {};
    var internal = 0;
    var external = 0;
    collected.links.forEach(function (link) {
      if (!byDomain[link.domain]) {
        byDomain[link.domain] = [];
      }
      byDomain[link.domain].push(link);
      byType[link.fileType] = (byType[link.fileType] || 0) + 1;
      if (link.sameSite) { internal += 1; } else { external += 1; }
    });
    var groups = Object.keys(byDomain).map(function (domain) {
      var links = byDomain[domain].sort(compareLinks);
      return { domain: domain, links: links };
    }).sort(compareGroups);
    return {
      base: collected.base,
      host: collected.baseHost,
      total: collected.links.length + collected.duplicates,
      unique: collected.links.length,
      duplicates: collected.duplicates,
      internal: internal,
      external: external,
      byType: byType,
      links: collected.links.slice().sort(compareLinks),
      groups: groups
    };
  }

  function escapeMarkdownText(text) {
    return text.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
  }

  /* Copy-ready Markdown: one section per domain, one bullet per link. */
  function toMarkdown(result) {
    var lines = [];
    lines.push('# Links gleaned from ' + result.host);
    lines.push('');
    lines.push(result.unique + ' unique links (' + result.internal + ' on this site, ' +
      result.external + ' external)' +
      (result.duplicates ? ', ' + result.duplicates + ' duplicates skipped' : '') + '.');
    lines.push('');
    result.groups.forEach(function (group) {
      lines.push('## ' + group.domain + ' (' + group.links.length + ')');
      lines.push('');
      group.links.forEach(function (link) {
        var bullet = '- [' + escapeMarkdownText(link.text) + '](' + link.url + ')';
        if (link.occurrences > 1) {
          bullet += ' (linked ' + link.occurrences + ' times)';
        }
        lines.push(bullet);
      });
      lines.push('');
    });
    return lines.join('\n').trimEnd() + '\n';
  }

  function csvCell(value) {
    var text = String(value);
    /* Quote when the cell holds a comma, quote or newline. Written as
       plain indexOf checks on purpose: a regex with a quote inside it
       would confuse the tiny minifier in scripts/build.js. */
    if (text.indexOf(',') !== -1 || text.indexOf('"') !== -1 || text.indexOf('\n') !== -1) {
      return '"' + text.replace(/"/g, '""') + '"';
    }
    return text;
  }

  /* Flat CSV for spreadsheets: one row per link. */
  function toCSV(result) {
    var lines = ['url,text,domain,type,internal,occurrences'];
    result.links.forEach(function (link) {
      lines.push([
        csvCell(link.url),
        csvCell(link.text),
        csvCell(link.domain),
        csvCell(link.fileType),
        link.sameSite ? 'yes' : 'no',
        link.occurrences
      ].join(','));
    });
    return lines.join('\n') + '\n';
  }

  /* ---- floating panel UI (browser only) ---- */

  var PANEL_CSS = [
    '#' + PANEL_ID + ' { position: fixed; top: 0; right: 0; height: 100vh; width: min(430px, 94vw);',
    '  z-index: 2147483647; background: #fffdf7; color: #1c241a;',
    '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
    '  font-size: 14px; line-height: 1.45; box-shadow: -8px 0 32px rgba(28,36,26,0.25);',
    '  display: flex; flex-direction: column; border-left: 1px solid #e3dccb; }',
    '#' + PANEL_ID + ' * { box-sizing: border-box; }',
    '#' + PANEL_ID + ' .lg-head { padding: 16px 16px 12px; border-bottom: 1px solid #e3dccb; }',
    '#' + PANEL_ID + ' .lg-title { font-size: 19px; font-weight: 700; margin: 0; }',
    '#' + PANEL_ID + ' .lg-title span { color: #2f6b33; }',
    '#' + PANEL_ID + ' .lg-sub { margin: 4px 0 0; color: #5c665a; font-size: 13px; }',
    '#' + PANEL_ID + ' .lg-sub2 { margin: 2px 0 0; color: #5c665a; font-size: 13px; }',
    '#' + PANEL_ID + ' .lg-close { position: absolute; top: 12px; right: 12px; border: 1px solid #e3dccb;',
    '  background: #fff; border-radius: 8px; width: 30px; height: 30px; cursor: pointer;',
    '  font-size: 16px; line-height: 1; color: #1c241a; }',
    '#' + PANEL_ID + ' .lg-close:hover { background: #f6f1e7; }',
    '#' + PANEL_ID + ' .lg-tools { padding: 12px 16px; border-bottom: 1px solid #e3dccb;',
    '  display: flex; flex-wrap: wrap; gap: 8px; }',
    '#' + PANEL_ID + ' .lg-tools input, #' + PANEL_ID + ' .lg-tools select {',
    '  font: inherit; padding: 7px 9px; border: 1px solid #d8d0bd; border-radius: 8px;',
    '  background: #fff; color: #1c241a; }',
    '#' + PANEL_ID + ' .lg-tools input { flex: 1 1 160px; }',
    '#' + PANEL_ID + ' .lg-list { flex: 1; overflow-y: auto; padding: 8px 16px 16px; }',
    '#' + PANEL_ID + ' .lg-group { margin-top: 14px; }',
    '#' + PANEL_ID + ' .lg-group h3 { margin: 0 0 6px; font-size: 13px; color: #2f6b33;',
    '  text-transform: uppercase; letter-spacing: 0.04em; }',
    '#' + PANEL_ID + ' .lg-link { display: block; padding: 7px 9px; border: 1px solid #ece5d3;',
    '  border-radius: 8px; margin-bottom: 6px; background: #fff; text-decoration: none; color: #1c241a; }',
    '#' + PANEL_ID + ' .lg-link:hover { border-color: #2f6b33; }',
    '#' + PANEL_ID + ' .lg-link .t { display: block; font-weight: 600; overflow-wrap: anywhere; }',
    '#' + PANEL_ID + ' .lg-link .u { display: block; font-size: 12px; color: #5c665a;',
    '  overflow-wrap: anywhere; margin-top: 2px; }',
    '#' + PANEL_ID + ' .lg-tag { display: inline-block; font-size: 11px; font-weight: 700;',
    '  color: #2f6b33; border: 1px solid #bcd3b5; border-radius: 20px; padding: 1px 7px;',
    '  margin-top: 4px; margin-right: 4px; }',
    '#' + PANEL_ID + ' .lg-empty { padding: 32px 8px; text-align: center; color: #5c665a; }',
    '#' + PANEL_ID + ' .lg-foot { padding: 12px 16px; border-top: 1px solid #e3dccb;',
    '  display: flex; flex-wrap: wrap; gap: 8px; }',
    '#' + PANEL_ID + ' .lg-foot button { font: inherit; font-weight: 600; padding: 9px 13px;',
    '  border-radius: 9px; cursor: pointer; border: 1px solid #2f6b33; }',
    '#' + PANEL_ID + ' .lg-foot .lg-primary { background: #2f6b33; color: #fff; }',
    '#' + PANEL_ID + ' .lg-foot .lg-secondary { background: #fff; color: #2f6b33; }',
    '#' + PANEL_ID + ' .lg-note { width: 100%; font-size: 12px; color: #5c665a; margin: 2px 0 0; }'
  ].join('\n');

  function el(doc, tag, className, text) {
    var node = doc.createElement(tag);
    if (className) { node.className = className; }
    if (text != null) { node.textContent = text; }
    return node;
  }

  function download(doc, filename, content, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = doc.createElement('a');
    a.href = url;
    a.download = filename;
    doc.body.appendChild(a);
    a.click();
    doc.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function copyText(text, onDone) {
    function fallback() {
      var area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      document.body.removeChild(area);
      onDone(ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { onDone(true); },
        function () { fallback(); }
      );
    } else {
      fallback();
    }
  }

  /* Open the floating results panel on the current page. Safe to call
     twice — the second call just brings the existing panel forward. */
  function openPanel(doc) {
    doc = doc || document;
    var existing = doc.getElementById(PANEL_ID);
    if (existing) {
      existing.style.display = 'flex';
      return existing;
    }
    var result = glean(doc);
    var state = { query: '', scope: 'all', type: 'all' };

    var panel = el(doc, 'div');
    panel.id = PANEL_ID;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Gleaned links');

    var style = el(doc, 'style');
    style.textContent = PANEL_CSS;
    panel.appendChild(style);

    var head = el(doc, 'div', 'lg-head');
    var title = el(doc, 'h2', 'lg-title');
    var titlePlain = doc.createElement('span');
    titlePlain.textContent = 'link';
    title.appendChild(titlePlain);
    var titleGreen = doc.createElement('span');
    titleGreen.textContent = 'glean';
    title.appendChild(titleGreen);
    head.appendChild(title);
    head.appendChild(el(doc, 'p', 'lg-sub',
      result.unique + ' unique links from ' + result.host +
      (result.duplicates ? ' · ' + result.duplicates + ' duplicates skipped' : '')));
    head.appendChild(el(doc, 'p', 'lg-sub2',
      result.internal + ' on this site · ' + result.external + ' external'));
    function closePanel() {
      panel.remove();
      doc.removeEventListener('keydown', onKey);
    }
    function onKey(event) {
      if (event.key === 'Escape') { closePanel(); }
    }
    var close = el(doc, 'button', 'lg-close', '×');
    close.setAttribute('aria-label', 'Close panel');
    close.addEventListener('click', closePanel);
    head.appendChild(close);
    panel.appendChild(head);

    var tools = el(doc, 'div', 'lg-tools');
    var search = el(doc, 'input');
    search.type = 'search';
    search.placeholder = 'Filter links…';
    search.setAttribute('aria-label', 'Filter links');
    search.addEventListener('input', function () {
      state.query = search.value.toLowerCase();
      render();
    });
    tools.appendChild(search);

    var scope = el(doc, 'select');
    scope.setAttribute('aria-label', 'Internal or external links');
    [['all', 'All links'], ['internal', 'On this site'], ['external', 'External']]
      .forEach(function (pair) {
        var opt = el(doc, 'option', null, pair[1]);
        opt.value = pair[0];
        scope.appendChild(opt);
      });
    scope.addEventListener('change', function () {
      state.scope = scope.value;
      render();
    });
    tools.appendChild(scope);

    var typeSelect = el(doc, 'select');
    typeSelect.setAttribute('aria-label', 'File type');
    var typeOption = el(doc, 'option', null, 'All types');
    typeOption.value = 'all';
    typeSelect.appendChild(typeOption);
    Object.keys(result.byType).sort().forEach(function (type) {
      var opt = el(doc, 'option', null, type + ' (' + result.byType[type] + ')');
      opt.value = type;
      typeSelect.appendChild(opt);
    });
    typeSelect.addEventListener('change', function () {
      state.type = typeSelect.value;
      render();
    });
    tools.appendChild(typeSelect);
    panel.appendChild(tools);

    var list = el(doc, 'div', 'lg-list');
    panel.appendChild(list);

    function matches(link) {
      if (state.scope === 'internal' && !link.sameSite) { return false; }
      if (state.scope === 'external' && link.sameSite) { return false; }
      if (state.type !== 'all' && link.fileType !== state.type) { return false; }
      if (state.query) {
        var hay = (link.url + ' ' + link.text + ' ' + link.domain).toLowerCase();
        if (hay.indexOf(state.query) === -1) { return false; }
      }
      return true;
    }

    function render() {
      while (list.firstChild) { list.removeChild(list.firstChild); }
      var shown = 0;
      result.groups.forEach(function (group) {
        var visible = group.links.filter(matches);
        if (!visible.length) { return; }
        shown += visible.length;
        var groupEl = el(doc, 'div', 'lg-group');
        groupEl.appendChild(el(doc, 'h3', null,
          group.domain + ' (' + visible.length + ')'));
        visible.forEach(function (link) {
          var a = el(doc, 'a', 'lg-link');
          a.href = link.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.appendChild(el(doc, 'span', 't', link.text));
          a.appendChild(el(doc, 'span', 'u', link.url));
          var tag = el(doc, 'span', 'lg-tag', link.fileType);
          a.appendChild(tag);
          if (link.occurrences > 1) {
            a.appendChild(el(doc, 'span', 'lg-tag', '×' + link.occurrences));
          }
          if (!link.sameSite) {
            a.appendChild(el(doc, 'span', 'lg-tag', 'external'));
          }
          groupEl.appendChild(a);
        });
        list.appendChild(groupEl);
      });
      if (!shown) {
        list.appendChild(el(doc, 'p', 'lg-empty',
          'Nothing matches those filters. Clear the search or pick a different filter.'));
      }
    }

    var foot = el(doc, 'div', 'lg-foot');
    var copyBtn = el(doc, 'button', 'lg-primary', 'Copy Markdown');
    var note = el(doc, 'p', 'lg-note', '');
    copyBtn.addEventListener('click', function () {
      copyText(toMarkdown(result), function (ok) {
        note.textContent = ok
          ? 'Copied — ' + result.unique + ' links as Markdown.'
          : 'Copy failed in this browser — use Download instead.';
      });
    });
    foot.appendChild(copyBtn);
    var mdBtn = el(doc, 'button', 'lg-secondary', 'Download .md');
    mdBtn.addEventListener('click', function () {
      download(doc, 'links-' + result.host + '.md', toMarkdown(result), 'text/markdown');
      note.textContent = 'Saved links-' + result.host + '.md.';
    });
    foot.appendChild(mdBtn);
    var csvBtn = el(doc, 'button', 'lg-secondary', 'Download .csv');
    csvBtn.addEventListener('click', function () {
      download(doc, 'links-' + result.host + '.csv', toCSV(result), 'text/csv');
      note.textContent = 'Saved links-' + result.host + '.csv.';
    });
    foot.appendChild(csvBtn);
    foot.appendChild(note);
    panel.appendChild(foot);

    doc.addEventListener('keydown', onKey);

    doc.body.appendChild(panel);
    render();
    return panel;
  }

  return {
    VERSION: VERSION,
    normalizeUrl: normalizeUrl,
    classifyUrl: classifyUrl,
    collectLinks: collectLinks,
    glean: glean,
    toMarkdown: toMarkdown,
    toCSV: toCSV,
    openPanel: openPanel
  };
}));

/* Userscript boot: a small floating button on every page. It stays
   out of the way until clicked, and never runs inside iframes. */
(function () {
  'use strict';
  if (window.top !== window.self) { return; }
  var btn = document.createElement('button');
  btn.textContent = 'Glean links';
  btn.setAttribute('aria-label', 'Glean links on this page');
  btn.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483646;' +
    'background:#2f6b33;color:#fff;border:none;border-radius:999px;padding:10px 16px;' +
    'font:600 14px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;' +
    'cursor:pointer;box-shadow:0 4px 16px rgba(28,36,26,0.35);';
  btn.addEventListener('click', function () { window.linkglean.openPanel(document); });
  function addButton() {
    if (document.body && !document.getElementById('linkglean-float-btn')) {
      btn.id = 'linkglean-float-btn';
      document.body.appendChild(btn);
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', addButton);
  } else {
    addButton();
  }
})();
