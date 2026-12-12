// Tests for: WebP/GIF/BMP pictures, pasting with Ctrl+V, remembered settings, and Undo after Remove / Clear all.
if (!window.__extraLoaded_inputsQol) {
  window.__extraLoaded_inputsQol = true;

  const RED = [255, 0, 0], BLUE = [0, 0, 255];

  // ---------- Making WebP, GIF and BMP test pictures ----------

  // WebP: Chrome's canvas can save these itself
  const webp = (h, name, width, height, draw) => h.picture(name, width, height, draw, "image/webp");
  const redBlueWebp = (h, name, width, height) => webp(h, name, width, height, (c, w, hh) => {
    c.fillStyle = "#ff0000"; c.fillRect(0, 0, w / 2, hh);
    c.fillStyle = "#0000ff"; c.fillRect(w / 2, 0, w / 2, hh);
  });

  // BMP, written by hand: left half red, right half blue (24 bits per pixel, rows stored bottom-up)
  function redBlueBmp(name, width, height) {
    const rowSize = Math.ceil((width * 3) / 4) * 4;
    const bytes = new Uint8Array(54 + rowSize * height);
    const view = new DataView(bytes.buffer);
    bytes[0] = 0x42; bytes[1] = 0x4d;                 // "BM"
    view.setUint32(2, bytes.length, true);
    view.setUint32(10, 54, true);                     // where the pixels start
    view.setUint32(14, 40, true);                     // header size
    view.setInt32(18, width, true);
    view.setInt32(22, height, true);
    view.setUint16(26, 1, true);                      // planes
    view.setUint16(28, 24, true);                     // bits per pixel
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = 54 + y * rowSize + x * 3;          // blue, green, red
        if (x < width / 2) bytes[at + 2] = 255; else bytes[at] = 255;
      }
    }
    return new File([bytes], name, { type: "image/bmp" });
  }

  // GIF, written by hand. Colors: 0 red, 1 blue, 2 green, 3 white.
  // frames: one list of color numbers per frame (two or more frames make an animated GIF).
  // The picture data uses a "clear" code before every pixel, which keeps every code 3 bits long.
  function gif(name, width, height, frames) {
    const out = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, width & 255, width >> 8, height & 255, height >> 8,
      0x81, 0, 0,                                     // a color table of 4 colors follows
      255, 0, 0, 0, 0, 255, 0, 153, 0, 255, 255, 255];
    if (frames.length > 1) out.push(0x21, 0xff, 11, ...[..."NETSCAPE2.0"].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0); // loop
    for (const pixels of frames) {
      out.push(0x21, 0xf9, 4, 0, 50, 0, 0, 0);        // half a second per frame
      out.push(0x2c, 0, 0, 0, 0, width & 255, width >> 8, height & 255, height >> 8, 0);
      const codes = [];
      for (const pixel of pixels) codes.push(4, pixel); // clear, pixel
      codes.push(5);                                    // end
      const data = [];
      let buffer = 0, bits = 0;
      for (const code of codes) {
        buffer |= code << bits; bits += 3;
        while (bits >= 8) { data.push(buffer & 255); buffer >>= 8; bits -= 8; }
      }
      if (bits > 0) data.push(buffer & 255);
      out.push(2);                                      // smallest code size
      for (let i = 0; i < data.length; i += 255) {
        const block = data.slice(i, i + 255);
        out.push(block.length, ...block);
      }
      out.push(0);
    }
    out.push(0x3b);
    return new File([new Uint8Array(out)], name, { type: "image/gif" });
  }
  const halves = (width, height, left, right) =>
    Array.from({ length: width * height }, (_, i) => (i % width < width / 2 ? left : right));

  // Does a PDF contain a JPG-compressed picture?
  const hasJpgInside = async (h, blob) => new TextDecoder("latin1").decode(await h.bytes(blob)).includes("/DCTDecode");

  // ---------- 1. WebP, GIF and BMP ----------

  test("WebP, GIF and BMP pictures are accepted and glued into a PDF", async (h) => {
    await h.add(await redBlueWebp(h, "photo.webp", 40, 20), gif("anim.gif", 40, 20, [halves(40, 20, 0, 1)]),
      redBlueBmp("old.bmp", 30, 60), new File(["x"], "photo.heic", { type: "image/heic" }));
    h.equal(h.names(), ["photo.webp", "anim.gif", "old.bmp"], "files in the list");
    h.ok(status.textContent.includes("photo.heic") && status.textContent.includes("WebP"), "HEIC should be skipped with a message, got: " + status.textContent);
    h.equal(selectedFiles.map((file) => fileInfo.get(file).state), ["ok", "ok", "ok"], "every picture could be read");
    h.ok(h.rows().every((row) => row.querySelector("img.thumb")), "every row should have a tiny picture");
    h.ok(h.rows()[2].querySelector(".size").textContent.includes("30×60"), "the BMP's size should show");
    pageSizeSelect.value = "image";
    const info = await h.pdfInfo((await h.runOk()).blob);
    h.equal(info.sizes, [[40, 20], [40, 20], [30, 60]], "one page per picture, each the picture's size");
  });

  test("the file picker offers WebP, GIF and BMP", async (h) => {
    for (const type of ["image/webp", "image/gif", "image/bmp", ".webp", ".gif", ".bmp"]) {
      h.ok(fileInput.accept.includes(type), "the picker should accept " + type);
    }
    h.ok(document.getElementById("dropzone").textContent.includes("WebP, GIF, BMP"), "the drop area should mention the new types");
  });

  test("a solid WebP goes into the PDF as a JPG; see-through WebP and GIF stay sharp (PNG)", async (h) => {
    await h.add(await redBlueWebp(h, "solid.webp", 40, 20));
    h.ok(await hasJpgInside(h, (await h.runOk()).blob), "a solid WebP photo should become a (smaller) JPG");
    clearButton.click();
    await h.add(await webp(h, "clear.webp", 40, 20, (c) => { c.fillStyle = "#ff0000"; c.fillRect(0, 0, 20, 20); }));
    h.ok(!(await hasJpgInside(h, (await h.runOk()).blob)), "a see-through WebP should become a PNG");
    clearButton.click();
    await h.add(gif("a.gif", 4, 4, [halves(4, 4, 0, 1)]));
    h.ok(!(await hasJpgInside(h, (await h.runOk()).blob)), "a GIF should become a PNG");
  });

  test("WebP, GIF and BMP convert to PNG and JPG; animated GIFs use the first picture", async (h) => {
    await h.add(await redBlueWebp(h, "w.webp", 40, 20), redBlueBmp("b.bmp", 40, 20),
      gif("anim.gif", 40, 20, [halves(40, 20, 0, 1), halves(40, 20, 2, 2)])); // frame 1 red/blue, frame 2 all green
    h.output("png");
    const pngs = await h.unzip((await h.runOk()).blob);
    h.equal(Object.keys(pngs), ["w.png", "b.png", "anim.png"], "files in the zip");
    for (const name of Object.keys(pngs)) {
      const picture = await h.image(pngs[name]);
      h.equal([picture.width, picture.height], [40, 20], name + " size");
      h.color(picture.pixel(0.1, 0.5), RED, name + " left side");
      h.color(picture.pixel(0.9, 0.5), BLUE, name + " right side");
    }
    h.output("jpg");
    const jpgs = await h.unzip((await h.runOk()).blob);
    h.equal(Object.keys(jpgs), ["w.jpg", "b.jpg", "anim.jpg"], "files in the zip");
    h.color((await h.image(jpgs["anim.jpg"])).pixel(0.1, 0.5), RED, "the GIF's first picture");
  });

  test("turning a WebP turns it in the PDF and as a picture", async (h) => {
    await h.add(await redBlueWebp(h, "w.webp", 40, 20));
    h.clickRowButton(0, "Turn 90° clockwise");
    pageSizeSelect.value = "image";
    h.equal((await h.pdfInfo((await h.runOk()).blob)).sizes, [[20, 40]], "page size after turning");
    h.output("png");
    const picture = await h.image((await h.runOk()).blob);
    h.equal([picture.width, picture.height], [20, 40], "picture size after turning");
    h.color(picture.pixel(0.5, 0.1), RED, "left side ends up on top");
  });

  // ---------- 2. Pasting ----------

  // Paste files the way the browser does when you press Ctrl+V
  async function paste(h, files, target = document.body) {
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    await h.settle();
  }

  test("paste: screenshots are added as Pasted image 1, 2...; copied files keep their names", async (h) => {
    const screenshot = await h.redBluePicture("image.png", 40, 20); // browsers call every pasted screenshot image.png
    await paste(h, [screenshot]);
    await paste(h, [await h.redBluePicture("image.png", 40, 20)]);
    await paste(h, [await h.pdf("report.pdf", [{}]), await h.redBluePicture("holiday.png", 10, 10)]);
    h.equal(h.names(), ["Pasted image 1.png", "Pasted image 2.png", "report.pdf", "holiday.png"], "files in the list");
    h.equal(fileInfo.get(selectedFiles[0]).state, "ok", "the pasted screenshot can be read");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).count, 4, "pages in the combined PDF");
  });

  test("paste: pasting into a text box doesn't add files; pasting just text does nothing", async (h) => {
    outputName.focus();
    await paste(h, [await h.redBluePicture("image.png", 40, 20)], outputName);
    h.equal(h.names(), [], "nothing should be added while typing in Save as");
    outputName.blur();
    const text = new DataTransfer();
    text.setData("text/plain", "hello");
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: text, bubbles: true, cancelable: true }));
    h.equal(h.names(), [], "pasting text adds nothing");
    h.equal(status.textContent, "", "and shows no message");
  });

  test("paste: the drop area mentions pasting", async (h) => {
    h.ok(document.querySelector(".dropzone .desktop-only").textContent.includes("paste"), "the desktop text should mention pasting");
    h.ok(!document.querySelector(".dropzone .touch-only").textContent.includes("paste"), "the phone text shouldn't");
  });

  // ---------- 3. Remembered settings ----------

  // Open the app again in a frame (like coming back later) and return its page
  async function visitAgain(h) {
    const frame = document.createElement("iframe");
    frame.src = location.href.split("?")[0];
    document.body.append(frame);
    await new Promise((resolve) => { frame.onload = resolve; });
    return frame.contentDocument;
  }

  test("settings are remembered for the next visit (but never names or passwords)", async (h) => {
    await h.add(await h.pdf("secret-report.pdf", [{}]));
    outputName.value = "my secret name";
    h.output("jpg");
    const change = (control, value, eventName = "change") => {
      control.value = value;
      control.dispatchEvent(new Event(eventName));
    };
    change(pageSizeSelect, "a4");
    change(sharpnessSelect, "300");
    change(qualityRange, "70", "input");
    const saved = localStorage.getItem("pdfGlueSettings");
    const stored = JSON.parse(saved);
    const picked = (keys) => Object.fromEntries(keys.map((key) => [key, stored[key]])); // other settings are checked in their own tests
    h.equal(picked(["outputFormat", "pageSizeSelect", "qualityRange", "sharpnessSelect", "longFormatSelect"]),
      { outputFormat: "jpg", pageSizeSelect: "a4", qualityRange: "70", sharpnessSelect: "300", longFormatSelect: "jpg" }, "what is stored");
    h.ok(!saved.includes("secret"), "file names and the Save as name must never be stored");

    const again = await visitAgain(h);
    const get = (id) => again.getElementById(id);
    h.equal([get("outputFormat").value, get("pageSizeSelect").value, get("qualityRange").value, get("sharpnessSelect").value],
      ["jpg", "a4", "70", "300"], "settings on the next visit");
    h.equal(get("combineButton").textContent, "Convert to JPG", "the main button matches the remembered output");
    h.ok(!get("qualityRow").hidden && get("pageSizeRow").hidden, "the JPG options show, the page size doesn't");
    h.equal(get("qualityValue").textContent, "70%", "the quality label");
    h.equal(get("outputName").value, "combined", "the Save as name starts fresh");
    h.ok(get("fileList").textContent.includes("No files yet"), "no files are remembered");
  });

  test("settings: a saved choice that no longer exists is ignored", async (h) => {
    localStorage.setItem("pdfGlueSettings", JSON.stringify({ outputFormat: "something-old", pageSizeSelect: "a4", qualityRange: "500" }));
    const again = await visitAgain(h);
    h.equal(again.getElementById("outputFormat").value, "pdf", "unknown output falls back to the normal one");
    h.equal(again.getElementById("pageSizeSelect").value, "a4", "the valid setting is still used");
    h.equal(again.getElementById("qualityRange").value, "100", "the slider keeps within its limits");
    localStorage.setItem("pdfGlueSettings", "{ not sensible");
    const broken = await visitAgain(h);
    h.equal(broken.getElementById("outputFormat").value, "pdf", "a damaged note is ignored");
  });

  test("settings: the page still works when the browser blocks storage", async (h) => {
    Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("blocked", "SecurityError"); } });
    try {
      restoreSettings();
      h.output("png"); // saves, which fails quietly
      h.equal(combineButton.textContent, "Convert to PNG", "the output still changes");
      await h.add(await h.redBluePicture("a.png", 40, 20));
      h.equal((await h.runOk()).name, "a.png", "converting still works");
    } finally {
      delete window.localStorage; // back to the real one
    }
  });

  test("single file: settings are remembered", async (h) => {
    h.output("split");
    h.equal(JSON.parse(localStorage.getItem("pdfGlueSettings")).outputFormat, "split", "stored");
    outputFormat.value = "pdf";
    restoreSettings();
    h.equal(outputFormat.value, "split", "restored");
  }, { page: "single" });

  // ---------- 4. Undo ----------

  const undoBarText = () => document.getElementById("undoMessage").textContent;
  const undoVisible = () => !document.getElementById("undoButton").hidden;

  test("undo puts a removed file back in its place with its password, pages and turn", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}]), await h.fixture("locked.pdf"), await h.pdf("c.pdf", [{}]));
    await h.unlock(1, "hunter2");
    h.type(h.pagesBox(1), "2");
    h.clickRowButton(1, "Turn 90° clockwise");
    const before = fileInfo.get(selectedFiles[1]);

    h.clickRowButton(1, "Remove");
    h.equal(h.names(), ["a.pdf", "c.pdf"], "after removing");
    h.equal(undoBarText(), "Removed locked.pdf", "the bar's message");
    h.ok(undoVisible(), "the Undo button shows");
    const undoButton = document.getElementById("undoButton");
    h.equal([undoButton.tagName, document.getElementById("undoMessage").getAttribute("aria-live")], ["BUTTON", "polite"],
      "Undo is a real button and the message is announced politely");

    undoButton.click();
    h.equal(h.names(), ["a.pdf", "locked.pdf", "c.pdf"], "after Undo");
    const after = fileInfo.get(selectedFiles[1]);
    h.equal([after.state, after.password, after.pageRange, after.rotation], ["ok", "hunter2", "2", 90], "everything it had");
    h.ok(after === before, "it's the very same file information");
    h.equal(h.pagesBox(1).value, "2", "the Pages box is filled in again");
    h.ok(!undoVisible() && undoBarText().includes("is back"), "the bar says it's back, without Undo");
    const pdf = await h.pdfInfo((await h.runOk()).blob);
    h.equal([pdf.count, pdf.rotations[1]], [3, 90], "the restored file is used (page 2 only, turned)");
  });

  test("undo after Clear all brings every file back in order", async (h) => {
    await h.add(await h.pdf("one.pdf", [{}]), await h.redBluePicture("two.png", 40, 20), await h.pdf("three.pdf", [{}]));
    h.clickRowButton(1, "Turn 90° clockwise");
    clearButton.click();
    h.equal(h.names(), [], "after Clear all");
    h.equal(undoBarText(), "Cleared 3 files", "the bar's message");
    document.getElementById("undoButton").click();
    h.equal(h.names(), ["one.pdf", "two.png", "three.pdf"], "after Undo");
    h.ok(h.rows()[1].querySelector("img.thumb"), "the tiny picture is back");
    h.equal(fileInfo.get(selectedFiles[1]).rotation, 90, "the turn is kept");
  });

  test("undo: only the latest removal; Ctrl+Z works, but not while typing", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}]), await h.pdf("b.pdf", [{}]), await h.pdf("c.pdf", [{}]));
    h.clickRowButton(0, "Remove");
    h.clickRowButton(0, "Remove");
    h.equal(undoBarText(), "Removed b.pdf", "the bar shows the latest");
    const ctrlZ = (target) => target.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    outputName.focus();
    ctrlZ(outputName);
    h.equal(h.names(), ["c.pdf"], "Ctrl+Z in a text box leaves the list alone");
    outputName.blur();
    ctrlZ(document.body);
    h.equal(h.names(), ["b.pdf", "c.pdf"], "Ctrl+Z puts back only the latest");
    ctrlZ(document.body);
    h.equal(h.names(), ["b.pdf", "c.pdf"], "a second Ctrl+Z does nothing");
  });

  test("undo: the bar goes away after 8 seconds, and then there's nothing to undo", async (h) => {
    await h.add(await h.pdf("a-very-long-file-name-that-goes-on-and-on-and-on-and-on-and-on-and-on.pdf", [{}]));
    // Catch the timer instead of really waiting 8 seconds
    const realSetTimeout = window.setTimeout;
    const timers = [];
    window.setTimeout = (callback, ms) => { timers.push({ callback, ms }); return 0; };
    try {
      h.clickRowButton(0, "Remove");
    } finally {
      window.setTimeout = realSetTimeout;
    }
    const bar = document.getElementById("undoBar").getBoundingClientRect();
    h.ok(bar.left >= 0 && bar.right <= window.innerWidth, "a long name still fits on the screen");
    h.equal(timers.map((t) => t.ms), [8000], "the bar is set to go away after 8 seconds");
    timers[0].callback();
    h.ok(!undoVisible() && undoBarText() === "", "the bar is gone");
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    h.equal(h.names(), [], "nothing comes back");
  });
}
