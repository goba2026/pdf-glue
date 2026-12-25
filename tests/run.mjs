// Automatic tests for PDF Glue.
//
// Run from the project folder:   node tests/run.mjs
//   --only <text>   run only the tests whose name contains <text> (several: "text1|text2")
//   --show          show the Chrome window instead of running it hidden
//   --jobs <n>      how many copies of Chrome share the work (normally up to 4; 1 = one test at a time)
//
// How it works: this starts a tiny web server for the project folder, starts Google Chrome,
// and for each test opens a fresh copy of the app and runs the test from tests/browser-tests.js
// inside it (adding files, clicking buttons, checking the downloads). Nothing is installed.
// Run `python3 build.py` first so the single-file tests use the latest version.

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].toLowerCase() : null;
const show = args.includes("--show");
const TEST_TIMEOUT_MS = 120000;

// ---------- 0. Share the tests between several copies of Chrome ----------

// The tests don't depend on each other, so this script starts itself a few times and each copy
// ("part") runs its own share: part 1 of 4 runs tests 1, 5, 9..., part 2 runs tests 2, 6, 10...
// Every part has its own web server and its own Chrome, so they can't disturb each other.
const part = args.includes("--part") ? args[args.indexOf("--part") + 1].split("/").map(Number) : null; // [2, 4] = part 2 of 4
const jobs = args.includes("--jobs") ? Math.max(1, Number(args[args.indexOf("--jobs") + 1]) || 1)
  : show ? 1 : Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));

if (!part && jobs > 1) {
  const started = Date.now();
  const totals = await Promise.all(Array.from({ length: jobs }, (_, i) => runPart(i + 1)));
  const passed = totals.reduce((sum, t) => sum + t.passed, 0);
  let failed = totals.reduce((sum, t) => sum + t.failed, 0);
  // Every test must be accounted for: a part that crashed must never look like a pass
  const expected = Math.max(...totals.map((t) => t.total));
  const missing = expected - passed - failed;
  if (missing > 0) console.log(`\n  ✗ ${missing} test${missing === 1 ? "" : "s"} never finished`);
  const stopped = totals.some((t) => t.code !== 0 && t.failed === 0);
  console.log(`\n${passed} passed, ${failed} failed  (${((Date.now() - started) / 1000).toFixed(0)}s)`);
  process.exit(failed || missing || stopped ? 1 : 0);
}

// Run one part, showing its results as they arrive, and return its totals
function runPart(number) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...args, "--part", `${number}/${jobs}`],
      { stdio: ["ignore", "pipe", "inherit", "ipc"] }); // "ipc": lets a part notice when this script is gone
    const result = { passed: 0, failed: 0, total: 0, code: null };
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      const start = line.match(/^Running \d+ of (\d+) tests? in Chrome/);
      const end = line.match(/^(\d+) passed, (\d+) failed/);
      if (start) result.total = Number(start[1]);
      else if (end) [result.passed, result.failed] = [Number(end[1]), Number(end[2])];
      else if (line) console.log(line);
    });
    child.on("close", (code) => {
      if (code !== 0 && result.failed === 0) console.log(`  ✗ part ${number} of ${jobs} stopped early`);
      resolve({ ...result, code });
    });
  });
}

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

// Chrome gets slow and eventually stops answering after opening and closing a hundred or so heavy
// test pages in a row, so we start a fresh Chrome every CHROME_RESTART_EVERY tests.
const CHROME_RESTART_EVERY = 40;
let chrome = null;    // the running Chrome program
let chromeGone = false; // true when Chrome closed by itself (a crash, or something else closed it)
let profile = null;   // its temporary settings folder
let socket = null;    // the connection we use to control it
let nextId = 0;
const waiting = new Map();   // message id -> function to call with the answer
const listeners = new Set(); // functions that see every event

async function startChrome() {
  chromeGone = false;
  profile = fs.mkdtempSync(path.join(os.tmpdir(), "pdfglue-tests-"));
  chrome = spawn(findChrome(), [
    ...(show ? [] : ["--headless=new"]),
    "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-gpu", "about:blank",
  ], { stdio: "ignore" });
  // If Chrome closes in the middle of a test, fail that test now instead of waiting a minute for an answer
  const thisChrome = chrome;
  chrome.once("exit", () => {
    if (chrome !== thisChrome) return; // an older Chrome that took long to close
    chromeGone = true;
    for (const answer of waiting.values()) answer({ error: { message: "Chrome closed unexpectedly" } });
    waiting.clear();
  });
  const portFile = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 100));
  const [port, browserPath] = fs.readFileSync(portFile, "utf8").trim().split("\n");
  socket = new WebSocket(`ws://127.0.0.1:${port}${browserPath}`);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && waiting.has(message.id)) {
      waiting.get(message.id)(message);
      waiting.delete(message.id);
    } else {
      for (const listener of listeners) listener(message);
    }
  };
}

async function stopChrome() {
  socket.close();
  waiting.clear();
  listeners.clear();
  const closed = chromeGone ? null : new Promise((resolve) => chrome.once("exit", resolve));
  chrome.kill();
  await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 5000))]);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome's temporary folder; harmless if left */ }
}

// Send one command to Chrome and wait (at most 60 seconds) for its answer
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    if (chromeGone) return reject(new Error(method + ": Chrome closed unexpectedly"));
    const id = ++nextId;
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error(method + ": Chrome didn't answer within 60s"));
    }, 60000);
    waiting.set(id, (message) => {
      clearTimeout(timer);
      if (message.error) reject(new Error(method + ": " + message.error.message));
      else resolve(message.result);
    });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}

// If this script is stopped early (Ctrl+C, or the main script is gone), close Chrome too instead of leaving it running
function closeAndExit() {
  chrome?.kill();
  process.exit(1);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, closeAndExit);
if (part) process.on("disconnect", closeAndExit);

await startChrome();

// Give up on a step that takes longer than `ms`, so one stuck page can't stop the whole run
function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(what + " took too long (over " + ms / 1000 + "s)")), ms); }),
  ]).finally(() => clearTimeout(timer));
}

// Open a fresh tab at `url` and return a way to run code in it
async function openTab(url) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const problems = [];
  const listener = (message) => {
    if (message.sessionId !== sessionId) return;
    if (message.method === "Page.javascriptDialogOpening") {
      // An alert/confirm/prompt box would freeze the page forever in a hidden browser: report it and close it
      problems.push(`The page opened a ${message.params.type} box: "${message.params.message}"`);
      send("Page.handleJavaScriptDialog", { accept: false }, sessionId).catch(() => {});
    }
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
// --only "a|b" runs tests whose name contains a OR b
const chosen = allTests.filter((test) => !only || only.split("|").some((text) => test.name.toLowerCase().includes(text)));
const tests = part ? chosen.filter((_, i) => i % part[1] === part[0] - 1) : chosen;

console.log(`Running ${tests.length} of ${chosen.length} test${chosen.length === 1 ? "" : "s"} in Chrome...\n`);
let failed = 0;
const started = Date.now();
for (const [number, test] of tests.entries()) {
  if (chromeGone || (number > 0 && number % CHROME_RESTART_EVERY === 0)) {
    await stopChrome();
    await startChrome();
  }
  const t0 = Date.now();
  let error = null;
  let tab = null;
  try {
    tab = await withTimeout(openTab(pages[test.page] + "?test=" + encodeURIComponent(test.name)), 30000, "Opening the page");
    const result = await withTimeout(
      tab.run(testCode + `\n;__T.run(${JSON.stringify(test.name)}, ${JSON.stringify(base)})`), TEST_TIMEOUT_MS, "The test");
    if (!result.ok) error = result.error;
    else if (tab.problems.length) error = tab.problems.join("\n");
  } catch (e) {
    error = e.message;
  } finally {
    offline = false; // the test-server switches (see the top of this file) go back to normal
    swExtra = "";
    // Forget remembered settings (js/settings.js), so the next test starts with the normal ones
    if (tab) await withTimeout(tab.run("try { localStorage.clear(); } catch (e) {}"), 5000, "Clearing").catch(() => {});
    if (tab) await withTimeout(tab.close(), 5000, "Closing the tab").catch(() => {});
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
await stopChrome();
server.close();
process.exit(failed ? 1 : 0);
