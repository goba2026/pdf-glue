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
}
