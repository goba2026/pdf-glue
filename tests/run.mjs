// Automatic tests for PDF Glue.
//
// Run from the project folder:   node tests/run.mjs
//   --only <text>   run only the tests whose name contains <text>
//   --show          show the Chrome window instead of running it hidden
//
// How it works: this starts a tiny web server for the project folder, starts Google Chrome,
// and for each test opens a fresh copy of the app and runs the test from tests/browser-tests.js
// inside it (adding files, clicking buttons, checking the downloads). Nothing is installed.
// Run `python3 build.py` first so the single-file tests use the latest version.

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].toLowerCase() : null;
const show = args.includes("--show");
const TEST_TIMEOUT_MS = 120000;

// ---------- 1. A tiny web server for the project folder ----------

const types = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".pdf": "application/pdf", ".wasm": "application/wasm", ".png": "image/png", ".jpg": "image/jpeg",
  ".json": "application/json", ".txt": "text/plain", ".pfb": "application/octet-stream",
  ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
};
// Two switches the tests can flip (tests/app-preview.test.js), both reset after every test:
//   /__test/offline?on=1   the server stops answering, as if the internet were cut (?on=0 turns it back on)
//   /__test/new-version    sw.js gets an extra line, as if a new version of the app had been published
let offline = false;
let swExtra = "";
const server = http.createServer((request, response) => {
  const address = new URL(request.url, "http://x");
  const urlPath = decodeURIComponent(address.pathname);
  if (urlPath === "/__test/offline" || urlPath === "/__test/new-version") {
    if (urlPath === "/__test/offline") offline = address.searchParams.get("on") === "1";
    else swExtra = "\n// A pretend new version for the tests: " + Date.now() + "\n";
    response.writeHead(200, { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" }).end("ok");
    return;
  }
  if (offline) {
    request.socket.destroy(); // no answer at all, like having no internet
    return;
  }
  const file = path.join(root, urlPath.endsWith("/") ? urlPath + "index.html" : urlPath);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    response.writeHead(404, { "Access-Control-Allow-Origin": "*" }).end("Not found");
    return;
  }
  response.writeHead(200, {
    "Content-Type": types[path.extname(file)] || "application/octet-stream",
    "Access-Control-Allow-Origin": "*", // lets file:// pages (the single-file version) read test files
    "Cache-Control": "no-store",
  });
  if (urlPath === "/sw.js" && swExtra) {
    response.end(fs.readFileSync(file, "utf8") + swExtra);
    return;
  }
  fs.createReadStream(file).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

// ---------- 2. Start Chrome and talk to it ----------

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  ];
  const found = candidates.find((candidate) => candidate && fs.existsSync(candidate));
  if (!found) throw new Error("Google Chrome wasn't found. Set CHROME_PATH to where it is installed.");
  return found;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "pdfglue-tests-"));
const chrome = spawn(findChrome(), [
  ...(show ? [] : ["--headless=new"]),
  "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu", "about:blank",
], { stdio: "ignore" });

const portFile = path.join(profile, "DevToolsActivePort");
for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 100));
const [port, browserPath] = fs.readFileSync(portFile, "utf8").trim().split("\n");
const socket = new WebSocket(`ws://127.0.0.1:${port}${browserPath}`);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });

let nextId = 0;
const waiting = new Map();   // message id -> function to call with the answer
const listeners = new Set(); // functions that see every event
socket.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && waiting.has(message.id)) {
    waiting.get(message.id)(message);
    waiting.delete(message.id);
  } else {
    for (const listener of listeners) listener(message);
  }
};
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, (message) => (message.error ? reject(new Error(method + ": " + message.error.message)) : resolve(message.result)));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}

// Open a fresh tab at `url` and return a way to run code in it
async function openTab(url) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const problems = [];
  const listener = (message) => {
    if (message.sessionId !== sessionId) return;
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      problems.push("Uncaught error in the page: " + (details.exception?.description || details.text));
    }
  };
  listeners.add(listener);
  await send("Runtime.enable", {}, sessionId);
  await send("Page.enable", {}, sessionId);
  const loaded = new Promise((resolve) => {
    const onLoad = (message) => {
      if (message.sessionId === sessionId && message.method === "Page.loadEventFired") {
        listeners.delete(onLoad);
        resolve();
      }
    };
    listeners.add(onLoad);
  });
  await send("Page.navigate", { url }, sessionId);
  await loaded;
  return {
    problems,
    async run(expression) {
      const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      }
      return result.result.value;
    },
    async close() {
      listeners.delete(listener);
      await send("Target.closeTarget", { targetId });
    },
  };
}

// ---------- 3. Run the tests ----------

// browser-tests.js has the helpers and the main tests; each tests/*.test.js file adds more tests
const extraTestFiles = fs.readdirSync(path.join(root, "tests")).filter((name) => name.endsWith(".test.js")).sort();
const testCode = [path.join(root, "tests", "browser-tests.js"), ...extraTestFiles.map((name) => path.join(root, "tests", name))]
  .map((file) => fs.readFileSync(file, "utf8")).join("\n;\n");
const pages = {
  index: `${base}/index.html`,                                            // the website version
  single: pathToFileURL(path.join(root, "dist", "pdf-combiner.html")).href, // single file, double-clicked
  indexFile: pathToFileURL(path.join(root, "index.html")).href,          // index.html opened from the folder
};

// Ask the test file which tests exist
const lister = await openTab(pages.index);
const allTests = await lister.run(testCode + "\n;__T.list()");
await lister.close();
const tests = allTests.filter((test) => !only || test.name.toLowerCase().includes(only));

console.log(`Running ${tests.length} test${tests.length === 1 ? "" : "s"} in Chrome...\n`);
let failed = 0;
const started = Date.now();
for (const test of tests) {
  const t0 = Date.now();
  let error = null;
  let tab = null;
  try {
    tab = await openTab(pages[test.page] + "?test=" + encodeURIComponent(test.name));
    const result = await Promise.race([
      tab.run(testCode + `\n;__T.run(${JSON.stringify(test.name)}, ${JSON.stringify(base)})`),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Took too long (over " + TEST_TIMEOUT_MS / 1000 + "s)")), TEST_TIMEOUT_MS)),
    ]);
    if (!result.ok) error = result.error;
    else if (tab.problems.length) error = tab.problems.join("\n");
  } catch (e) {
    error = e.message;
  } finally {
    offline = false; // the test-server switches (see the top of this file) go back to normal
    swExtra = "";
    // Forget remembered settings (js/settings.js), so the next test starts with the normal ones
    if (tab) await tab.run("try { localStorage.clear(); } catch (e) {}").catch(() => {});
    if (tab) await tab.close().catch(() => {});
  }
  const seconds = ((Date.now() - t0) / 1000).toFixed(1);
  if (error) {
    failed++;
    console.log(`  ✗ ${test.name}  (${seconds}s)\n      ${error.split("\n").join("\n      ")}`);
  } else {
    console.log(`  ✓ ${test.name}  (${seconds}s)`);
  }
}

console.log(`\n${tests.length - failed} passed, ${failed} failed  (${((Date.now() - started) / 1000).toFixed(0)}s)`);
socket.close();
const chromeClosed = new Promise((resolve) => chrome.once("exit", resolve));
chrome.kill();
await Promise.race([chromeClosed, new Promise((resolve) => setTimeout(resolve, 5000))]);
server.close();
try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome's temporary folder; harmless if left */ }
process.exit(failed ? 1 : 0);
