# PDF Glue

PDF Glue is a small web app that runs entirely in your browser. It combines PDFs and images into one PDF, splits PDFs, turns PDF pages into PNG or JPG pictures, and makes PDFs and images smaller. Nothing is uploaded anywhere.

## Hosting

The app is hosted on **Cloudflare Pages** (free static hosting), in the Pages project `pdfglue`:

- Production (current `main`): https://pdfglue.pages.dev
- Preview of this pull request (branch `pr-1`): https://pr-1.pdfglue.pages.dev

It used to be on Netlify (https://pdfglue.netlify.app). The `netlify.toml` file is kept for now but is **unused**; nothing deploys to Netlify from this repo anymore.

Cloudflare is not connected to GitHub, so pushing to GitHub does not deploy anything. Deploys are done by uploading the files with the helper script:

```bash
./deploy.sh preview       # preview branch "pr-1"  -> https://pr-1.pdfglue.pages.dev
./deploy.sh production    # production branch "main" -> https://pdfglue.pages.dev
```

The script needs a Cloudflare API token with "Cloudflare Pages: Edit", in `CLOUDFLARE_API_TOKEN` or in the file named by `CLOUDFLARE_API_TOKEN_FILE`. It uploads only the app files (`index.html`, `lib/`, `dist/`, `build.py`, `netlify.toml`). It leaves out `.git`, `tests/`, `node_modules/` and hidden files, using the list in `.assetsignore` and a clean temporary folder.

## Tests

`tests/browser-test.js` runs the app in headless Chrome. See the comments at the top of that file for how to run it.
