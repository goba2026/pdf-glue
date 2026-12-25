# PDF Glue

A web page that combines, splits and converts PDFs and pictures entirely in the browser. Nothing is uploaded.
Live at https://pdf-glue.netlify.app (Netlify deploys every push to `main` automatically).

Keep code simple, and write comments in plain English.

## Files

- `index.html`: the page's structure. Loads `css/style.css`, the libraries in `lib/`, then the `js/` files in order.
- `js/`: the behavior, split by topic. These are classic scripts (not modules) that share one set of
  global names, so later files can use anything from earlier ones. Load order is in `index.html`; `main.js` is last.
  - `state.js` elements, the file list (`selectedFiles`, `fileInfo`), small helpers
  - `files.js` checking added files (page counts, passwords, thumbnails), page ranges
  - `images.js` pictures: straightening, turning, putting them on PDF pages
  - `pdfs.js` PDFs: pdf-lib for copying pages, pdf.js for drawing pages as pictures. `pdfBytesFor(file)` gives a
    PDF's bytes with its signatures and form answers written in: everything that reads a PDF must use it.
    Small pictures of pages share one background worker: open their PDFs with `withPdfInSharedWorker()`.
  - `edits.js` signing and filling in: what the edits are (`info.edits`), writing them into a PDF, keeping forms fillable
  - `list.js` the file list UI, Clear all, Sort
  - `undo.js` the "Removed report.pdf · Undo" bar (also Ctrl/Cmd+Z)
  - `adding.js` the file picker, drag-and-drop and pasting (Ctrl/Cmd+V)
  - `outputs.js` combining, splitting, converting, downloading
  - `pdf-options.js` "More options" for PDF results: make smaller, same page size, page numbers, watermark,
    bookmarks, lock with a password. `finishPdf(doc)` applies them; outputs.js calls it instead of `doc.save()`
  - `results.js` the result panel after a job (preview, Download, Print, Close); `handOver()` is how every job ends
  - `pages.js` PDF thumbnails in the list, and the page view (untick, turn and reorder pages; writes the Pages box and `pageTurns`;
    draws only the pages on screen or nearly, and keeps the PDF open until the view closes)
  - `signature.js` the signature window: draw, type or upload a signature (remembered only if you tick the box)
  - `editor.js` the "Sign / fill in…" window: place signatures, text and dates, type into form fields
  - `settings.js` remembering settings in localStorage (list of control ids; never files, names or passwords;
    the one exception is a signature, and only when you tick "Remember my signature on this device")
  - `app.js` the installable app: starts `sw.js`, the "new version" note, Install button, iPhone tip, Open with / Share
  - `main.js` the Output choice and the main button
- `lib/`: third-party libraries, stored locally so the page works offline: `pdf-lib.min.js` (@cantoo/pdf-lib,
  can open password-protected PDFs), `fflate.min.js` (zip), `pdfjs/` (Mozilla pdf.js, loaded only when needed).
- `sw.js`: the service worker (website only): saves every app file so the site works offline. Its `VERSION`
  and `FILES` lines are written by `build.py`; a new VERSION is what tells browsers an update is ready.
- `manifest.webmanifest` and `icons/`: what browsers need to install PDF Glue as an app (icons made from `icons/*.svg`).
- `build.py`: makes `dist/pdf-combiner.html`, a single shareable file with everything pasted in (without the
  manifest), and updates `VERSION`/`FILES` in `sw.js`.
- `tests/`: automatic tests that run the real app in Chrome.

## Rules

- Everything runs in the browser. No servers, no uploads, no tracking, no npm packages or build tools for the page.
- Don't use `<script type="module">` or `import` in `js/`: the page must also work as a single file opened by
  double-clicking. (pdf.js is the one exception and is handled in `loadPdfJs`.)
- Inline code in `js/` and `css/` must not contain `</script`, `</style` or `<!--` (`build.py` checks).
- New libraries go in `lib/` with their license, must be well established, and need adding to `build.py`.
- Every user-visible message should be friendly and say what to do next.
- After changing any app file, run `python3 build.py` before committing, or visitors keep the old offline copy
  (a test checks the version in `sw.js` is up to date).

## Checking your work

```bash
python3 build.py        # rebuild the single-file version (the tests use it too)
node tests/run.mjs      # run every test in Chrome, four at a time (about 20 seconds); --only <text> runs some
```

Add tests for every new feature or fix, in a new `tests/<feature>.test.js` file (copy `tests/example.test.js`;
the helpers `h` are documented at the top of `tests/browser-tests.js`).
All tests must pass before committing. `run.mjs` clears localStorage after each test, so remembered settings don't leak between tests.
