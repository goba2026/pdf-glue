// Browser test for PDF Glue. It opens the page in the system Chrome, adds sample files,
// clicks the main button, and looks at what would have been downloaded.
//
// How to run (from the project folder):
//   python3 -m http.server 8123 &
//   NODE_PATH=/workspace/pdf-glue-test/node_modules node tests/browser-test.js
//
// To test the single-file version instead (after python3 build.py), run with:
//   PAGE=dist/pdf-combiner.html NODE_PATH=... node tests/browser-test.js
//
// To test the single-file version opened straight from disk (a file:// address, no server), run:
//   FILE=1 PAGE=dist/pdf-combiner.html NODE_PATH=... node tests/browser-test.js
//
// Needs: puppeteer-core, Chrome at /usr/bin/google-chrome, and the sample files below.

const puppeteer = require("puppeteer-core");

const SAMPLES = process.env.SAMPLES || "/workspace/pdf-glue-test";
const PAGE = process.env.PAGE || "index.html";
// With FILE=1 the page is opened straight from disk (file://), the way it is when double-clicked
const URL = process.env.FILE
  ? "file://" + require("path").resolve(__dirname, "..", PAGE)
  : "http://localhost:" + (process.env.PORT || 8123) + "/" + PAGE;

let failures = 0;
function check(ok, message) {
  console.log((ok ? "PASS  " : "FAIL  ") + message);
  if (!ok) failures++;
}

// Instead of really downloading, the page remembers each download here (name, bytes, type)
const CAPTURE = () => {
  window.__downloads = [];
  const realCreate = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => {
    const link = realCreate(blob);
    window.__blobs = window.__blobs || {};
    window.__blobs[link] = blob;
    return link;
  };
  HTMLAnchorElement.prototype.click = function () {
    const blob = window.__blobs[this.href];
    blob.arrayBuffer().then((buffer) => {
      window.__downloads.push({ name: this.download, size: blob.size, type: blob.type, bytes: Array.from(new Uint8Array(buffer)) });
    });
  };
};

async function run(page, files, settings, password) {
  await page.reload();
  await page.evaluate(CAPTURE);
  const input = await page.$("#fileInput");
  await input.uploadFile(...files.map((name) => SAMPLES + "/" + name));
  await page.waitForFunction(() => !document.querySelector("#fileList li .extra")?.textContent.includes("Unlocking") && document.querySelectorAll("#fileList li").length > 0);
  if (password) {
    await page.type('input[type="password"]', password);
    await page.click("li .extra button");
    await page.waitForFunction(() => document.querySelector("#fileList li .extra input.pages"));
  }
  for (const [id, value] of Object.entries(settings)) await page.select("#" + id, value);
  await page.click("#combineButton");
  await page.waitForFunction(() => /^(Done|Nothing|Something)/.test(document.getElementById("status").textContent), { timeout: 60000 });
  await page.waitForFunction(() => window.__downloads.length > 0 || document.getElementById("status").className === "error", { timeout: 10000 }).catch(() => {});
  const status = await page.$eval("#status", (element) => element.textContent);
  const downloads = await page.evaluate(() => window.__downloads);
  return { status, downloads };
}

// Read the names inside a .zip (the file list at the end of the zip is easy to scan for names)
function zipNames(bytes) {
  const names = [];
  const buffer = Buffer.from(bytes);
  for (let i = 0; i + 30 < buffer.length; i++) {
    if (buffer.readUInt32LE(i) === 0x04034b50) {
      const nameLength = buffer.readUInt16LE(i + 26);
      const extraLength = buffer.readUInt16LE(i + 28);
      const size = buffer.readUInt32LE(i + 18);
      names.push(buffer.toString("utf8", i + 30, i + 30 + nameLength));
      i += 30 + nameLength + extraLength + size - 1;
    }
  }
  return names;
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox"] });
  const page = await browser.newPage();
  page.on("pageerror", (error) => console.log("page error:", error.message));
  await page.goto(URL);

  // PDF -> PNG: 3 pages, so a zip with 3 PNG files
  let r = await run(page, ["sample-text.pdf"], { outputFormat: "png" });
  let names = r.downloads[0] ? zipNames(r.downloads[0].bytes) : [];
  check(r.downloads.length === 1 && names.length === 3 && names.every((n) => n.endsWith(".png")), "PDF to PNG gives 3 PNGs in a zip: " + names.join(", "));

  // PDF -> JPG
  r = await run(page, ["sample-text.pdf"], { outputFormat: "jpg" });
  names = r.downloads[0] ? zipNames(r.downloads[0].bytes) : [];
  check(names.length === 3 && names.every((n) => n.endsWith(".jpg")), "PDF to JPG gives 3 JPGs in a zip: " + names.join(", "));

  // Password-protected PDF -> PNG
  r = await run(page, ["locked.pdf"], { outputFormat: "png" }, "pw123");
  check(r.downloads.length === 1, "locked PDF (password pw123) converts after unlocking: " + r.status);

  // Compress a scan: much smaller
  r = await run(page, ["scan.pdf"], { outputFormat: "compress", compressLevel: "balanced" });
  const original = require("fs").statSync(SAMPLES + "/scan.pdf").size;
  check(r.downloads.length === 1 && r.downloads[0].size < original / 3, "scan.pdf compresses a lot: " + original + " -> " + (r.downloads[0] || {}).size);
  console.log("      " + r.status);

  // Compress a tiny text PDF: the original is kept
  r = await run(page, ["sample-text.pdf"], { outputFormat: "compress" });
  const textSize = require("fs").statSync(SAMPLES + "/sample-text.pdf").size;
  check(r.downloads.length === 1 && r.downloads[0].size === textSize && /kept the original/.test(r.status), "sample-text.pdf keeps the original: " + r.status);

  // Compress a password-protected PDF: either the original is kept (still locked),
  // or the output is unlocked and the message says the password protection was removed
  r = await run(page, ["locked.pdf"], { outputFormat: "compress" }, "pw123");
  const lockedBytes = require("fs").readFileSync(SAMPLES + "/locked.pdf");
  const outBytes = r.downloads[0] ? Buffer.from(r.downloads[0].bytes) : Buffer.alloc(0);
  if (outBytes.equals(lockedBytes)) {
    check(/kept the original/.test(r.status) && !/password protection was removed/.test(r.status) && outBytes.includes("/Encrypt"),
      "locked PDF kept as the original stays encrypted: " + r.status);
  } else {
    check(r.downloads.length === 1 && /password protection was removed/.test(r.status) && !outBytes.includes("/Encrypt"),
      "locked PDF compressed to an unlocked file says so: " + r.status);
  }

  // PDF.js must be told not to run code from inside PDFs (CVE-2024-4367). The page is read as text.
  const pageSource = require("fs").readFileSync(require("path").resolve(__dirname, "..", PAGE), "utf8");
  check(/getDocument\(\{[^}]*isEvalSupported:\s*false[^}]*\}\)/.test(pageSource), "getDocument is called with isEvalSupported: false");

  // Combining still works
  r = await run(page, ["sample-text.pdf", "scan.pdf"], { outputFormat: "pdf" });
  check(r.downloads.length === 1 && r.downloads[0].name.endsWith(".pdf") && Buffer.from(r.downloads[0].bytes).toString("latin1", 0, 5) === "%PDF-", "combine still gives one PDF");

  await browser.close();
  console.log(failures === 0 ? "\nAll checks passed." : "\n" + failures + " check(s) failed.");
  process.exit(failures === 0 ? 0 : 1);
})();
