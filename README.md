# PDF Glue

Free, private PDF tools that run entirely in your browser. Your files are never uploaded.

**[Try it live](https://pdf-glue.netlify.app)**: no sign-up, and it works offline after the first visit.

![PDF Glue's main screen](docs/screenshot.png)

## What it does

- **Combine** PDFs and pictures into one PDF
- **Split** a PDF into separate files, by page or by range
- **Convert** PDF pages to PNG or JPG, or stack them into one long picture
- **Sign and fill in** forms: draw, type or upload a signature
- **Scan** a photo of a paper page so it comes out straight and clean
- **Rearrange** pages: reorder, turn or leave some out
- **Finish** a PDF with page numbers, a watermark, a smaller file size or a password

## Privacy

All the work happens on your device. There is no server that receives your files and no account.
Your settings are remembered in your browser. File contents, file names and passwords are not.
A signature is remembered only if you tick the box asking for it.

## Run it yourself

There is nothing to install. Serve the folder and open it:

```bash
python3 -m http.server 8000
```

Then go to http://localhost:8000.

You can also download [`dist/pdf-combiner.html`](dist/pdf-combiner.html), the whole app in a single file,
and open it with a double-click.

## Development

Plain HTML, CSS and JavaScript, with no framework. The tests drive the real app in Google Chrome,
and need Node.js 22 or newer.

```bash
python3 build.py       # rebuild the single-file version
node tests/run.mjs     # run every test
```

`AGENTS.md` describes what each file does. Much of the code was written with AI coding tools.

## License

[MIT](LICENSE). The libraries in `lib/` keep their own licenses, which are included there:
[pdf-lib](https://github.com/cantoo-scribe/pdf-lib) and [fflate](https://github.com/101arrowz/fflate) (MIT),
and [pdf.js](https://mozilla.github.io/pdf.js/) by Mozilla (Apache 2.0).
