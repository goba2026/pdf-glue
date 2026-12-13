// Tests for features working TOGETHER (each feature also has its own test file).
if (!window.__extraLoaded_together) {
  window.__extraLoaded_together = true;

  const RED = [255, 0, 0], BLUE = [0, 0, 255];
  const tileFor = (doc, value) => doc.querySelector(`.tile[data-value="${value}"]`);

  // Wait until row `index` shows a real thumbnail picture
  async function waitForThumbnail(h, index) {
    for (let i = 0; i < 200; i++) {
      const thumb = h.rows()[index]?.querySelector("img.thumb");
      if (thumb) return thumb;
      await h.sleep(50);
    }
    throw new Error("No thumbnail appeared for row " + index);
  }

  test("together: every Output choice has a tile, including One long picture", async (h) => {
    for (const option of outputFormat.options) h.ok(tileFor(document, option.value), "no tile for " + option.value);
    h.equal(tileFor(document, "long").querySelector(".tile-title").textContent, "One long picture", "long picture tile title");
    tileFor(document, "long").click();
    h.equal(outputFormat.value, "long", "clicking the tile picks One long picture");
    h.equal(combineButton.textContent, "Make one long picture", "main button text");
  });

  test("together: a remembered choice is highlighted on the right tile next visit", async (h) => {
    tileFor(document, "long").click();
    longFormatSelect.value = "png";
    longFormatSelect.dispatchEvent(new Event("change"));
    // Come back later (a second copy of the app in a frame)
    const frame = document.createElement("iframe");
    frame.src = location.href.split("?")[0];
    document.body.append(frame);
    await new Promise((resolve) => { frame.onload = resolve; });
    const again = frame.contentDocument;
    h.equal(again.getElementById("outputFormat").value, "long", "remembered output");
    h.equal(tileFor(again, "long").getAttribute("aria-checked"), "true", "the One long picture tile is highlighted");
    h.equal(tileFor(again, "pdf").getAttribute("aria-checked"), "false", "the Combine tile is not");
    h.equal(again.getElementById("longFormatSelect").value, "png", "remembered picture type");
    h.equal(again.getElementById("outputExtension").textContent, ".png", "Save as ending");
  });

  test("together: a WebP picture and a PDF page go into one long picture", async (h) => {
    const webp = await h.picture("photo.webp", 200, 100, (c) => { c.fillStyle = "#ff0000"; c.fillRect(0, 0, 200, 100); }, "image/webp");
    await h.add(webp, await h.pdf("doc.pdf", [{ size: [200, 100], color: [0, 0, 1] }]));
    tileFor(document, "long").click();
    longFormatSelect.value = "png";
    longFormatSelect.dispatchEvent(new Event("change"));
    const result = await h.runOk();
    h.ok(result.name.endsWith(".png"), "PNG file name, got " + result.name);
    const picture = await h.image(result.blob);
    h.color(picture.pixel(0.5, 0.1), RED, "the WebP picture at the top");
    h.color(picture.pixel(0.5, 0.55), BLUE, "the PDF page's blue bar below it");
  });

  test("together: Undo brings back a PDF's thumbnail and its chosen pages", async (h) => {
    await h.add(await h.pdf("three.pdf", [{ size: [101, 100] }, { size: [102, 100] }, { size: [103, 100] }]));
    await waitForThumbnail(h, 0);
    h.type(h.pagesBox(0), "3, 1");
    h.clickRowButton(0, "Remove");
    h.equal(h.names(), [], "removed");
    document.getElementById("undoButton").click();
    h.equal(h.names(), ["three.pdf"], "back after Undo");
    await waitForThumbnail(h, 0);
    h.equal(h.pagesBox(0).value, "3, 1", "the Pages box choice came back");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).sizes, [[103, 100], [101, 100]], "pages 3 then 1");
  });

  test("together: a pasted screenshot goes into the PDF and gets a sensible name", async (h) => {
    const shot = await h.picture("image.png", 300, 200, (c) => { c.fillStyle = "#0000ff"; c.fillRect(0, 0, 300, 200); });
    const transfer = new DataTransfer();
    transfer.items.add(shot);
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    await h.settle();
    h.equal(h.names(), ["Pasted image 1.png"], "name in the list");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).count, 1, "pages in the PDF");
  });

  test("single file: tiles, thumbnails and one long picture work together", async (h) => {
    await h.add(await h.pdf("doc.pdf", [{ size: [200, 100], color: [1, 0, 0] }, { size: [200, 100], color: [0, 0, 1] }]));
    await waitForThumbnail(h, 0);
    tileFor(document, "long").click();
    const picture = await h.image((await h.runOk()).blob);
    h.color(picture.pixel(0.5, 0.03), RED, "page 1 bar at the top");
    h.ok(picture.height > picture.width, "the pages are stacked, so the picture is tall");
  }, { page: "single" });

  // ---------- Batch 2: signing, PDF options, page turns, split by ranges, preview, the app ----------

  // Change a control the way a person would (so the page notices)
  function choose(control, value) {
    if (control.type === "checkbox") control.checked = value;
    else control.value = value;
    control.dispatchEvent(new Event(control.type === "text" || control.type === "password" ? "input" : "change"));
  }
  async function until(h, check, what) {
    for (let i = 0; i < 200; i++) {
      if (check()) return;
      await h.sleep(50);
    }
    throw new Error("Timed out waiting for " + what);
  }
  // Open the "Sign / fill in…" window for row 0, type a signature and put it in the middle of page 1
  async function signFirstFile(h) {
    h.rows()[0].querySelector("button.sign-fill").click();
    await until(h, () => !editorDone.disabled && editPages.length > 0 && editPages[0].box, "the editor");
    addSignatureButton.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    showSigWay("type");
    h.type(sigName, "Ada Lovelace");
    document.getElementById("sigUse").click();
    await until(h, () => placing === "signature", "placing the signature");
    stopPlacing();
    addSignatureButton.click(); // the keyboard way: puts it in the middle of what you can see
    await until(h, () => editItems.length === 1, "the signature to be placed");
    editorDone.click();
    await until(h, () => !editor.open, "the window to close");
  }
  // Open a (maybe locked) PDF with pdf.js; call .done() afterwards
  async function openWithPdfJs(h, blob, password) {
    const pdfjs = await loadPdfJs();
    const loading = pdfjs.getDocument({ data: (await h.bytes(blob)).slice(), password,
      BinaryDataFactory: HelperFiles, useWorkerFetch: false, verbosity: 0 });
    const pdf = await loading.promise;
    pdf.done = () => loading.destroy();
    return pdf;
  }
  // How many dark pixels a PDF page has when drawn
  async function darkPixelsOn(pdf, number) {
    const page = await pdf.getPage(number);
    const canvas = await drawPdfPage(page, page.rotate, 1);
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 300) dark++;
    return dark;
  }
  async function wordsOn(pdf, number) {
    const content = await (await pdf.getPage(number)).getTextContent();
    return content.items.map((item) => item.str).join(" ");
  }

  test("together: a signed PDF with a turned page, page numbers and a password lock", async (h) => {
    await h.add(await h.pdf("contract.pdf", [{ size: [400, 400] }, { size: [400, 300] }]));
    await signFirstFile(h);
    fileInfo.get(selectedFiles[0]).pageTurns = { 1: 90 }; // as if page 2 was turned in the page view
    choose(pageNumbersSelect, "right");
    choose(lockCheckbox, true);
    choose(lockPasswordBox, "pw123");
    const result = await h.runOk();
    h.ok(status.textContent.includes("locked with your password"), "the message says it's locked, got: " + status.textContent);

    const doc = await PDFLib.PDFDocument.load(await h.bytes(result.blob), { password: "pw123" });
    h.equal(doc.getPageCount(), 2, "both pages");
    h.equal(doc.getPage(1).getRotation().angle, 90, "page 2 is turned");
    const pdf = await openWithPdfJs(h, result.blob, "pw123");
    h.ok(await darkPixelsOn(pdf, 1) > 200, "the signature is on page 1");
    h.ok((await wordsOn(pdf, 1)).includes("1"), "page 1 is numbered, got: " + await wordsOn(pdf, 1));
    h.ok((await wordsOn(pdf, 2)).includes("2"), "page 2 is numbered, got: " + await wordsOn(pdf, 2));
    await pdf.done();
  });

  test("together: split by ranges, with every file locked", async (h) => {
    await h.add(await h.pdf("five.pdf", [{}, {}, {}, {}, {}]));
    choose(outputFormat, "split");
    choose(splitModeSelect, "ranges");
    splitRanges.value = "1-2, 3-5";
    splitRanges.dispatchEvent(new Event("input"));
    choose(lockCheckbox, true);
    choose(lockPasswordBox, "pw");
    const files = await h.unzip((await h.runOk()).blob);
    const names = Object.keys(files).sort();
    h.equal(names.length, 2, "two files, got: " + names.join(", "));
    const counts = [];
    for (const name of names) {
      let refused = false;
      try { await PDFLib.PDFDocument.load(files[name]); } catch (error) { refused = true; }
      h.ok(refused, name + " needs the password");
      counts.push((await PDFLib.PDFDocument.load(files[name], { password: "pw" })).getPageCount());
    }
    h.equal(counts, [2, 3], "pages in each file");
  });

  test("together: the preview shows a signature, and explains a locked result", async (h) => {
    await h.add(await h.pdf("letter.pdf", [{ size: [400, 400] }]));
    await signFirstFile(h);
    h.usePreview();
    let result = await h.run();
    h.ok(!result.isError && !resultPanel.hidden, "the preview panel shows, got: " + result.message);
    await h.waitFor(() => resultPreview.querySelector("img.result-page"), "the page picture");
    const page = await h.image(await (await fetch(resultPreview.querySelector("img.result-page").src)).blob());
    h.ok(page.darkPixels(0, 0, 1, 1) > 50, "the signature shows in the preview");

    choose(lockCheckbox, true);
    choose(lockPasswordBox, "pw");
    result = await h.run();
    h.ok(!result.isError, "worked, got: " + result.message);
    await h.waitFor(() => /locked with your password/.test(resultPreview.textContent), "the locked note in the preview");
    h.ok(status.textContent.includes("locked with your password"), "the status says it too, got: " + status.textContent);
    h.equal(result.downloads.length, 0, "nothing downloads until you click Download");
  });

  test("together: every remembered setting exists, and the offline copy has every script", async (h) => {
    for (const id of REMEMBERED_SETTINGS) h.ok(document.getElementById(id), "no control with the id " + id);
    const sw = await (await fetch("sw.js", { cache: "no-store" })).text();
    for (const script of document.querySelectorAll("script[src]")) {
      const src = script.getAttribute("src");
      h.ok(sw.includes('"' + src + '"'), src + " is missing from the offline list in sw.js (run python3 build.py)");
    }
  });
}
