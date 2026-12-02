# linkglean

[![MIT License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Tests](https://img.shields.io/badge/tests-node%20--test-brightgreen.svg)](#development)
[![No dependencies](https://img.shields.io/badge/dependencies-zero-brightgreen.svg)](#project-structure)

A bookmarklet that harvests every link on the page you're looking at — deduped, grouped by domain, labelled by file type — and hands the list back as copy-ready Markdown or a downloadable CSV.

I kept losing links. I'd read a long article or a docs page and want the list of everything it pointed to — the PDFs, the source repos, the related posts — without opening twenty tabs or copy-pasting one by one. So I built this: one click, every link on the page, cleaned up and ready to paste into my notes.

## Try it

**Live demo: https://codewithkrrish.github.io/linkglean/demo/**

Drag the green button on the demo page into your bookmarks bar, then click it on any page. There is also a [messy test page](https://codewithkrrish.github.io/linkglean/demo/sample.html) full of navigation, footers, duplicates and junk, so you can see what the harvest looks like on a real page instead of a tidy one.

## Install

**Bookmarklet (the main way).** On the demo page, drag the green **"Drag me to your bookmarks bar"** button into your bookmarks bar. That's the whole install — the bookmarklet carries the full tool inside it, so there's nothing to download and no extension to approve.

**Userscript.** If you use Tampermonkey or Violentmonkey, install [`linkglean.user.js`](https://github.com/codewithkrrish/linkglean/raw/main/linkglean.user.js). It adds a small "Glean links" button to the corner of every page.

**By hand.** Open [`bookmarklet.js`](bookmarklet.js) in this repo and copy the whole line. Make a new bookmark, paste the line into the URL field, name it `linkglean`, save.

## What it does

- **Harvests every link** on the current page in one click — a panel slides in from the right.
- **Dedupes.** The same URL linked three times shows up once, with a ×3 count.
- **Groups by domain**, biggest group first, so you can see at a glance where the page points.
- **Labels file types** — PDF, Doc, Sheet, Slides, Archive, Audio, Video, Image, eBook, Data — instead of making you guess from the URL.
- **Filters.** Search text, internal vs external, and file type, all live in the panel.
- **Exports.** Copy the list as Markdown for your notes, or download it as `.md` or `.csv` for a spreadsheet.
- **Leaves the page alone.** Press `Esc` or the × and the panel is gone; nothing on the page changes.

## Example output

Gleaning the demo's messy page gives Markdown like this:

```markdown
# Links gleaned from codewithkrrish.github.io

19 unique links (3 on this site, 16 external), 10 duplicates skipped.

## example.com (6)

- [MP3](https://example.com/audio/episode-12.mp3)
- [ZIP of every source file](https://example.com/data/links-archive.zip)
- [CSV download](https://example.com/data/links-sample.csv)

## github.com (2)

- [linkglean on GitHub](https://github.com/codewithkrrish/linkglean) (linked 4 times)
- [Krrish on GitHub](https://github.com/codewithkrrish) (linked 2 times)
```

## Usage

1. Open any page.
2. Click the **linkglean** bookmark (or the floating button, if you installed the userscript).
3. Search or filter in the panel. Click any link to open it in a new tab.
4. **Copy Markdown** for your notes, or **Download .md / .csv** for a file.
5. Press `Esc` to close.

## How it works

Everything is one file, [`src/linkglean.js`](src/linkglean.js), with no dependencies. The extraction is plain functions — `glean(doc)`, `toMarkdown(result)`, `toCSV(result)` — so it runs in Node for tests and in the browser for real. The bookmarklet and userscript are generated from that one source by `node scripts/build.js`, which is also what bakes the install link into the demo page.

A bookmarklet has to be self-contained: if it fetched its code from a server on every click, it would break on pages with strict content-security policies. So the bookmarklet carries the whole tool, minified, in the bookmark itself. That's why it's long — about 19 KB — and that's a deliberate trade-off. It works offline and never phones home.

## Project structure

```
linkglean/
├── src/
│   └── linkglean.js        # the whole tool: extraction + panel UI (UMD, works in Node too)
├── scripts/
│   └── build.js            # builds bookmarklet.js, linkglean.user.js, demo/index.html
├── bookmarklet.js          # generated one-line javascript: URL — drag to install
├── linkglean.user.js       # generated userscript (Tampermonkey / Violentmonkey)
├── demo/
│   ├── index.template.html # demo page source (build bakes the install link in)
│   ├── index.html          # generated demo page
│   ├── demo.css            # demo page styles
│   └── sample.html         # the messy test page
└── test/
    ├── linkglean.test.js   # node:test suite, zero dependencies
    └── fixture.html        # fixture page with known link counts
```

## Development

```sh
node scripts/build.js   # regenerate bookmarklet, userscript and demo page
node --test test/        # run the tests (node:test, no dependencies)
```

The test suite covers URL normalizing, classification, deduping, Markdown/CSV output, the fixture page end to end, and a jsdom smoke test that runs the built bookmarklet against the fixture page and checks the panel actually appears with the right links. The jsdom check is optional — it skips itself if jsdom isn't installed, since it's a dev-only check and never a shipped dependency.

## Limitations

Honest ones, not fine print:

- **Top document only.** Links inside iframes or shadow DOM aren't collected. Most pages are fine; some embedded widgets won't be.
- **The bookmarklet is long.** Around 30 KB in the bookmark. Browsers handle it, but if you'd rather have a short bookmark, the userscript version is the tidier install.
- **Copy needs a clipboard permission.** If the browser blocks clipboard access, the Copy button says so — use Download instead, which always works.
- **No history.** Each glean is a snapshot of the page right now. If the page loads more links later (infinite scroll), click the bookmark again.

## License

MIT — see [LICENSE](LICENSE). Built by [Krrish](https://github.com/codewithkrrish).
