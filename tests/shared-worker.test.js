// Tests for the one background worker that draws all the small pictures of PDF pages (js/pdfs.js)
if (!window.__extraLoaded_sharedWorker) {
  window.__extraLoaded_sharedWorker = true;

  // Count the background workers the page starts from now on, and which of them were stopped
  function watchWorkers() {
    const workers = { started: 0, stopped: 0 };
    window.Worker = class extends Worker {
      constructor(...args) { super(...args); workers.started++; }
      terminate() { workers.stopped++; super.terminate(); }
    };
    return workers;
  }
  const hasThumb = (h, name) => Boolean(h.rows()[h.names().indexOf(name)].querySelector("img.thumb"));
  // Let `seconds` go by for the shared worker without really waiting; it gets time to answer in between
  async function letTimePass(h, shared, seconds) {
    clearInterval(shared.clock); // only our seconds count
    for (let i = 0; i < seconds; i++) {
      checkSharedWorker(shared);
      for (let tries = 0; tries < 2000 && sharedWorker === shared && shared.silentSeconds > 0; tries++) await h.sleep(1);
    }
  }

  // Thumbnails, the page view and the .zip preview, all with one worker
  async function everySmallPicture(h) {
    const workers = watchWorkers();
    await h.add(...await Promise.all(["a.pdf", "b.pdf", "c.pdf"].map((name) => h.pdf(name, [{ color: [1, 0, 0] }, {}]))));
    await h.waitFor(() => ["a.pdf", "b.pdf", "c.pdf"].every((name) => hasThumb(h, name)), "the thumbnails");
    h.rows()[0].querySelector("button.choose-pages").click();
    await h.waitFor(() => [...pageGrid.querySelectorAll("img")].every((img) => !img.hidden), "the page pictures");
    pageViewCancel.click();
    h.usePreview();
    h.output("split");
    h.ok(!(await h.run()).isError, "the split should work");
    await h.waitFor(() => resultPreview.querySelectorAll(".thumb canvas").length === 6, "the pictures in the .zip preview");
    await h.waitFor(() => sharedWorker.openPdfs === 0, "every PDF to be closed");
    return workers;
  }
  test("shared worker: thumbnails, the page view and the .zip preview use the same one", async (h) => {
    h.equal(await everySmallPicture(h), { started: 1, stopped: 0 }, "background workers");
  });
  // Chrome doesn't allow a background worker in a file opened by double-clicking. pdf.js notices, stops the
  // one it tried to start, and does the work in the page itself from then on. That is shared too.
  test("single file: every small picture is drawn, after trying to start a worker only once", async (h) => {
    h.equal((await everySmallPicture(h)).started, 1, "background workers");
  }, { page: "single" });

  // The single file on a website does get a real worker, from a temporary (blob:) address
  test("shared worker: works in the single-file version on a website", async (h) => {
    const frame = document.createElement("iframe");
    frame.src = h.base + "/dist/pdf-combiner.html";
    const loaded = new Promise((resolve) => frame.addEventListener("load", resolve));
    document.body.append(frame);
    await loaded;
    const app = frame.contentWindow;
    app.started = [];
    app.eval(`window.Worker = class extends Worker { constructor(...args) { super(...args); started.push(String(args[0])); } };`);
    app.files = [await h.pdf("a.pdf", [{}]), await h.pdf("b.pdf", [{}])];
    app.eval("addFiles(files.map((file) => new File([file], file.name, { type: file.type })))");
    await h.waitFor(() => app.document.querySelectorAll("#fileList img.thumb").length === 2, "the thumbnails");
    h.equal(app.started.length, 1, "background workers");
    h.ok(app.started[0].startsWith("blob:"), "its address, got: " + app.started[0]);
    h.ok(app.eval("sharedWorker.worker.port instanceof Worker"), "it should be a real background worker");
  });

  async function stopsAndStarts(h) {
    const file = await h.pdf("a.pdf", [{}, {}]);
    let pages = 0;
    let finish;
    const using = withPdfInSharedWorker(new Uint8Array(await file.arrayBuffer()), "", async (pdf) => {
      await new Promise((resolve) => { finish = resolve; });
      pages = (await pdf.getPage(2)).pageNumber; // still working after all that time?
    });
    await h.waitFor(() => finish, "the PDF to open");
    const shared = sharedWorker;
    await letTimePass(h, shared, 2 * WORKER_IDLE_SECONDS + WORKER_SILENT_SECONDS);
    h.ok(sharedWorker === shared && !shared.worker.destroyed, "it shouldn't be stopped while a PDF is open");
    finish();
    await using;
    h.equal(pages, 2, "the page read after a long wait");

    await letTimePass(h, shared, WORKER_IDLE_SECONDS - 1);
    h.ok(!shared.worker.destroyed, "it should wait a while before stopping");
    await letTimePass(h, shared, 1);
    h.ok(sharedWorker === null && shared.worker.destroyed, "it should be stopped when nothing needs it");

    await h.add(file);
    await h.waitFor(() => hasThumb(h, "a.pdf"), "a thumbnail from a new worker");
  }
  test("shared worker: stays while a PDF is open, stops when it isn't needed, and starts again", stopsAndStarts);
  test("single file: the shared worker stays, stops and starts again too", stopsAndStarts, { page: "single" });

  test("shared worker: after a crash, waiting work stops and later PDFs get a new worker", async (h) => {
    await h.add(await h.pdf("before.pdf", [{}]));
    await h.waitFor(() => hasThumb(h, "before.pdf"), "the first thumbnail");
    const crashed = sharedWorker;
    crashed.worker.port.terminate(); // like a crash: it never answers again, and nobody is told
    await h.add(await h.pdf("during.pdf", [{}]), await h.pdf("after.pdf", [{}]));
    await h.waitFor(() => crashed.openPdfs === 1, "a PDF to be waiting for the crashed worker");
    for (let i = 0; i <= WORKER_SILENT_SECONDS; i++) checkSharedWorker(crashed);
    await h.waitFor(() => hasThumb(h, "after.pdf"), "a thumbnail from a new worker");
    h.ok(sharedWorker && sharedWorker !== crashed, "there should be a new worker");
    h.equal(crashed.openPdfs, 0, "PDFs still open in the crashed worker");

    // The page view says so if the worker crashes under it
    sharedWorker.worker.port.terminate();
    const second = sharedWorker;
    h.rows()[0].querySelector("button.choose-pages").click();
    await h.waitFor(() => second.openPdfs === 1, "the page view to open its PDF");
    for (let i = 0; i <= WORKER_SILENT_SECONDS; i++) checkSharedWorker(second);
    await h.waitFor(() => !pageViewWarning.hidden, "a warning in the page view");
    h.ok(pageViewWarning.textContent.includes("couldn't be drawn"), "should explain, got: " + pageViewWarning.textContent);
  });

  test("shared worker: a file that can't be read doesn't stop the thumbnails of the others", async (h) => {
    // The check when it's added still works, but reading it again for the thumbnail fails
    const realBytesFor = pdfBytesFor;
    let reads = 0;
    window.pdfBytesFor = (file) =>
      file.name === "broken.pdf" && ++reads > 1 ? Promise.reject(new Error("can't be read")) : realBytesFor(file);
    await h.add(await h.pdf("broken.pdf", [{}]));
    await h.waitFor(() => reads === 2, "the thumbnail to be tried");
    await h.add(await h.pdf("fine.pdf", [{}]));
    await h.waitFor(() => hasThumb(h, "fine.pdf"), "the other file's thumbnail");
    h.ok(!hasThumb(h, "broken.pdf"), "the broken file keeps its PDF box");
  });
}
