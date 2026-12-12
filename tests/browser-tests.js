// The tests themselves. tests/run.mjs runs each one in a fresh copy of the app inside Chrome.
//
// Add a test with:   test("what it checks", async (h) => { ... });
// Tests for a new feature can go in their own file, tests/<feature>.test.js (run.mjs loads every *.test.js).
// Wrap such a file in   if (!window.__extraLoaded_<feature>) { window.__extraLoaded_<feature> = true; ... }
// Optional third argument { page: "single" } runs it in the single-file version opened from a folder,
// { page: "indexFile" } in index.html opened straight from the folder. The default is the website version.
// `h` (helpers, below) adds files, clicks the main button, reads the downloads and checks results.
//
// This file is evaluated once per test, so it guards against defining things twice.

if (!window.__T) {
  const tests = [];
  const test = (name, fn, options = {}) => tests.push({ name, fn, page: options.page || "index" });
  window.test = test; // so tests/*.test.js files can add tests too
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---------- Helpers available to every test as `h` ----------

  function makeHelpers(base) {
    // Catch downloads instead of saving them: remember each blob, and stop the link "click"
    const blobs = new Map();
    const downloads = [];
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { const url = createObjectURL(blob); blobs.set(url, blob); return url; };
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) { downloads.push({ name: this.download, blob: blobs.get(this.href) }); return; }
      return realClick.call(this);
    };

    // Results download straight away, like before the preview panel existed.
    // Tests of the preview itself call h.usePreview() to see the panel instead.
    skipPreview.checked = true;

    const h = {
      sleep,
      downloads,
      base, // the test server's address, like http://127.0.0.1:12345
      usePreview() { skipPreview.checked = false; },
      // Wait (up to `seconds`) until check() is true; fail with a message naming `what` if it never is
      async waitFor(check, what, seconds = 10) {
        for (let i = 0; i < seconds * 20; i++) {
          if (await check()) return;
          await sleep(50);
        }
        throw new Error("Gave up waiting for " + what);
      },

      // --- Checks. Each one stops the test with a clear message if it fails. ---
      ok(condition, message) { if (!condition) throw new Error(message); },
      equal(actual, expected, what) {
        const a = JSON.stringify(actual), e = JSON.stringify(expected);
        if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
      },
      // Is a color close to the expected [r, g, b]? (JPG blurs colors a little)
      color(actual, expected, what, tolerance = 40) {
        const close = expected.every((value, i) => Math.abs(actual[i] - value) <= tolerance);
        if (!close) throw new Error(`${what}: expected a color near ${expected}, got ${actual.slice(0, 3)}`);
      },

      // --- Making test files ---
      // pages: [{ size: [width, height] in points, color: [r,g,b] 0-1 for a bar along the TOP, text, rotate }]
      async pdf(name, pages) {
        const doc = await PDFLib.PDFDocument.create();
        const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
        for (const spec of pages) {
          const [w, hgt] = spec.size || [612, 792];
          const page = doc.addPage([w, hgt]);
          if (spec.color) page.drawRectangle({ x: 0, y: hgt - hgt / 8, width: w, height: hgt / 8, color: PDFLib.rgb(...spec.color) });
          if (spec.text) page.drawText(spec.text, { x: 40, y: hgt / 2, size: 24, font });
          if (spec.rotate) page.setRotation(PDFLib.degrees(spec.rotate));
        }
        return new File([await doc.save()], name, { type: "application/pdf" });
      },
      // A picture made with a canvas. draw(context, width, height) paints it.
      async picture(name, width, height, draw, type = "image/png") {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        draw(canvas.getContext("2d"), width, height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.95));
        return new File([blob], name, { type });
      },
      // Left half red, right half blue: handy for checking which way a picture ends up turned
      async redBluePicture(name, width, height, type = "image/png") {
        return h.picture(name, width, height, (c, w, hh) => {
          c.fillStyle = "#ff0000"; c.fillRect(0, 0, w / 2, hh);
          c.fillStyle = "#0000ff"; c.fillRect(w / 2, 0, w / 2, hh);
        }, type);
      },
      // A JPG with a hidden "turn me" note (EXIF orientation), like phone photos have
      async jpegWithOrientation(name, width, height, orientation) {
        const plain = new Uint8Array(await (await h.redBluePicture(name, width, height, "image/jpeg")).arrayBuffer());
        const exif = [0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // APP1 "Exif"
          0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01,               // TIFF header, 1 entry
          0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation
          0x00, 0x00, 0x00, 0x00];
        const bytes = new Uint8Array([...plain.slice(0, 2), ...exif, ...plain.slice(2)]);
        return new File([bytes], name, { type: "image/jpeg" });
      },
      // A file from tests/fixtures (see the README there)
      async fixture(name, type = "application/pdf") {
        const response = await fetch(`${base}/tests/fixtures/${name}`);
        if (!response.ok) throw new Error("Missing test file " + name);
        return new File([await response.arrayBuffer()], name, { type });
      },

      // --- Using the app ---
      // Drop files on the page, then wait until every file has been checked
      async add(...files) {
        const transfer = new DataTransfer();
        for (const file of files) transfer.items.add(file);
        document.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
        await h.settle();
      },
      // Wait until no file says "checking"
      async settle() {
        for (let i = 0; i < 200; i++) {
          await sleep(50);
          if (![...fileInfo.values()].some((info) => info.state === "checking")) return;
        }
        throw new Error("Files were still being checked after 10 seconds");
      },
      output(value) {
        outputFormat.value = value;
        outputFormat.dispatchEvent(new Event("change"));
      },
      // Click the main button and wait for it to finish. Returns the message and what was downloaded.
      async run() {
        downloads.length = 0;
        combineButton.click();
        await sleep(30);
        for (let i = 0; i < 1800 && /^(Working|Getting)/.test(status.textContent); i++) await sleep(50);
        return { message: status.textContent, isError: status.classList.contains("error"), downloads: [...downloads] };
      },
      // Run, and fail the test unless it worked and downloaded exactly one file
      async runOk() {
        const result = await h.run();
        h.ok(!result.isError, "Expected success, but got: " + result.message);
        h.equal(result.downloads.length, 1, "number of downloads");
        return result.downloads[0];
      },
      rows() { return [...fileList.querySelectorAll("li.draggable")]; },
      names() { return h.rows().map((row) => row.querySelector(".name").textContent); },
      // Click a row's button by its label ("Move up", "Move down", "Turn 90° clockwise", "Remove")
      clickRowButton(index, label) {
        const button = h.rows()[index].querySelector(`button[aria-label="${label}"]`);
        h.ok(button, `Row ${index} has no "${label}" button`);
        button.click();
      },
      // Type into a box (the page listens for "input", like when you type)
      type(box, text) {
        box.value = text;
        box.dispatchEvent(new Event("input", { bubbles: true }));
      },
      pagesBox(index) { return h.rows()[index].querySelector("input.pages"); },
      passwordBox(index) { return h.rows()[index].querySelector('input[type="password"]'); },
      async unlock(index, password) {
        h.type(h.passwordBox(index), password);
        h.rows()[index].querySelector(".extra button").click();
        await h.settle();
      },

      // --- Reading results ---
      async bytes(blobOrBytes) {
        return blobOrBytes instanceof Uint8Array ? blobOrBytes : new Uint8Array(await blobOrBytes.arrayBuffer());
      },
      async unzip(blob) { return fflate.unzipSync(await h.bytes(blob)); },
      // Page count, sizes (as [w, h], rounded) and turns of a PDF
      async pdfInfo(blobOrBytes) {
        const doc = await PDFLib.PDFDocument.load(await h.bytes(blobOrBytes));
        const pages = doc.getPages();
        return {
          count: pages.length,
          sizes: pages.map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]),
          rotations: pages.map((p) => p.getRotation().angle),
        };
      },
      // Size of a picture, and pixel(x, y) where x and y go from 0 to 1 across the picture
      async image(blobOrBytes) {
        const bitmap = await createImageBitmap(new Blob([await h.bytes(blobOrBytes)]));
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext("2d");
        context.drawImage(bitmap, 0, 0);
        return {
          width: bitmap.width,
          height: bitmap.height,
          pixel(x, y) {
            const px = Math.min(bitmap.width - 1, Math.floor(x * bitmap.width));
            const py = Math.min(bitmap.height - 1, Math.floor(y * bitmap.height));
            return [...context.getImageData(px, py, 1, 1).data];
          },
          // How many pixels darker than 128 are in a box (x, y, width, height as fractions)
          darkPixels(x, y, w, hh) {
            const data = context.getImageData(Math.floor(x * bitmap.width), Math.floor(y * bitmap.height),
              Math.max(1, Math.floor(w * bitmap.width)), Math.max(1, Math.floor(hh * bitmap.height))).data;
            let dark = 0;
            for (let i = 0; i < data.length; i += 4) if (data[i] < 128 && data[i + 1] < 128 && data[i + 2] < 128) dark++;
            return dark;
          },
        };
      },
    };
    return h;
  }

  window.__T = {
    list: () => tests.map(({ name, page }) => ({ name, page })),
    async run(name, base) {
      const found = tests.find((t) => t.name === name);
      if (!found) return { ok: false, error: "No test called " + name };
      try {
        await found.fn(makeHelpers(base));
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    },
  };

  const RED = [255, 0, 0], BLUE = [0, 0, 255], GREEN = [0, 153, 0], WHITE = [255, 255, 255], BLACK = [0, 0, 0];

  // ---------- The page itself ----------

  test("page starts with an empty list and the Combine button", async (h) => {
    h.ok(fileList.textContent.includes("No files yet"), "the empty-list hint is missing");
    h.equal(combineButton.textContent, "Combine into one PDF", "main button text");
    h.equal(status.textContent, "", "status message");
  });

  test("files that aren't PDF, JPG or PNG are skipped with a message", async (h) => {
    await h.add(new File(["hello"], "notes.txt", { type: "text/plain" }), await h.pdf("a.pdf", [{}]));
    h.equal(h.names(), ["a.pdf"], "files in the list");
    h.ok(status.textContent.includes("notes.txt"), "the message should name the skipped file, got: " + status.textContent);
  });

  // ---------- The list ----------

  test("sort, move, remove and clear the list", async (h) => {
    await h.add(await h.pdf("b.pdf", [{}]), await h.pdf("file10.pdf", [{}]), await h.pdf("a.pdf", [{}]), await h.pdf("file2.pdf", [{}]));
    sortButton.click();
    h.equal(h.names(), ["a.pdf", "b.pdf", "file2.pdf", "file10.pdf"], "after Sort A–Z (numbers in order)");
    h.clickRowButton(0, "Move down");
    h.equal(h.names(), ["b.pdf", "a.pdf", "file2.pdf", "file10.pdf"], "after moving a.pdf down");
    h.clickRowButton(3, "Move up");
    h.equal(h.names(), ["b.pdf", "a.pdf", "file10.pdf", "file2.pdf"], "after moving file10.pdf up");
    h.clickRowButton(1, "Remove");
    h.equal(h.names(), ["b.pdf", "file10.pdf", "file2.pdf"], "after removing a.pdf");
    clearButton.click();
    h.equal(h.names(), [], "after Clear all");
    h.ok(fileList.textContent.includes("No files yet"), "the empty-list hint should come back");
  });

  test("the list shows page counts for PDFs", async (h) => {
    await h.add(await h.pdf("three.pdf", [{}, {}, {}]));
    h.ok(h.rows()[0].querySelector(".size").textContent.includes("3 pages"), "row should say 3 pages");
  });

  // ---------- One PDF ----------

  test("combine PDFs and a picture into one PDF", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}, {}]), await h.redBluePicture("wide.png", 400, 200), await h.pdf("b.pdf", [{ size: [300, 300] }]));
    const result = await h.runOk();
    h.equal(result.name, "combined.pdf", "file name");
    const info = await h.pdfInfo(result.blob);
    h.equal(info.count, 4, "page count");
    h.equal(info.sizes, [[612, 792], [612, 792], [792, 612], [300, 300]], "page sizes (the wide picture gets a sideways Letter page)");
  });

  test("page size choice for pictures: A4 and same size as the picture", async (h) => {
    await h.add(await h.redBluePicture("tall.png", 200, 400));
    pageSizeSelect.value = "a4";
    h.equal((await h.pdfInfo((await h.runOk()).blob)).sizes, [[595, 842]], "A4 page");
    pageSizeSelect.value = "image";
    h.equal((await h.pdfInfo((await h.runOk()).blob)).sizes, [[200, 400]], "page the size of the picture");
  });

  test("the Save as name is used and cleaned up", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}]));
    outputName.value = 'My: "report".pdf';
    h.equal((await h.runOk()).name, "My report.pdf", "file name");
  });

  test("page ranges pick and order pages; bad ranges are refused", async (h) => {
    const colors = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [0, 1, 1]];
    await h.add(await h.pdf("five.pdf", colors.map((color, i) => ({ color, size: [100 + i, 100] }))));
    h.type(h.pagesBox(0), "5, 2-3");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).sizes, [[104, 100], [101, 100], [102, 100]], "pages 5, 2, 3");
    h.type(h.pagesBox(0), "9");
    h.ok(h.pagesBox(0).classList.contains("invalid"), "the box should turn red for page 9 of 5");
    const result = await h.run();
    h.ok(result.isError && result.message.includes("9"), "should explain the bad range, got: " + result.message);
    h.equal(result.downloads.length, 0, "nothing should download");
  });

  test("the turn button turns PDF pages", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}]));
    h.clickRowButton(0, "Turn 90° clockwise");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).rotations, [90], "page turn after one click");
    for (let i = 0; i < 3; i++) h.clickRowButton(0, "Turn 90° clockwise");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).rotations, [0], "page turn after four clicks");
  });

  // ---------- Separate PDFs ----------

  test("split into separate PDFs gives one file per page and per picture", async (h) => {
    await h.add(await h.pdf("report.pdf", [{}, {}, {}]), await h.redBluePicture("photo.png", 40, 20));
    h.output("split");
    h.equal(combineButton.textContent, "Split into separate PDFs", "main button text");
    const result = await h.runOk();
    h.equal(result.name, "combined.zip", "zip name");
    const files = await h.unzip(result.blob);
    h.equal(Object.keys(files), ["report-page-1.pdf", "report-page-2.pdf", "report-page-3.pdf", "photo.pdf"], "files in the zip");
    h.equal((await h.pdfInfo(files["report-page-2.pdf"])).count, 1, "each split PDF has one page");
  });

  // ---------- Pictures ----------

  test("pictures convert to PNG and JPG; same names get (2)", async (h) => {
    const seeThrough = await h.picture("clear.png", 20, 20, () => {}); // fully transparent
    await h.add(seeThrough, await h.redBluePicture("photo.png", 40, 20), await h.redBluePicture("photo.jpg", 40, 20, "image/jpeg"));
    h.output("jpg");
    const files = await h.unzip((await h.runOk()).blob);
    h.equal(Object.keys(files), ["clear.jpg", "photo.jpg", "photo (2).jpg"], "files in the zip");
    h.color((await h.image(files["clear.jpg"])).pixel(0.5, 0.5), WHITE, "a see-through picture gets a white background as JPG");
    h.output("png");
    const pngs = await h.unzip((await h.runOk()).blob);
    const photo = await h.image(pngs["photo.png"]);
    h.equal([photo.width, photo.height], [40, 20], "PNG size");
    h.color(photo.pixel(0.1, 0.5), RED, "left side");
  });

  test("the JPG quality slider changes the file size", async (h) => {
    await h.add(await h.picture("noise.png", 300, 300, (c) => {
      for (let i = 0; i < 3000; i++) { c.fillStyle = `hsl(${i * 37 % 360},80%,50%)`; c.fillRect((i * 53) % 300, (i * 97) % 300, 7, 7); }
    }));
    h.output("jpg");
    qualityRange.value = "50";
    const small = (await h.runOk()).blob.size;
    qualityRange.value = "100";
    const big = (await h.runOk()).blob.size;
    h.ok(big > small * 1.5, `quality 100 (${big} bytes) should be much bigger than quality 50 (${small} bytes)`);
  });

  test("sideways phone photos are straightened", async (h) => {
    // Stored 40x20 with red on the left; the hidden note says "turn 90° clockwise" -> 20x40, red on top
    await h.add(await h.jpegWithOrientation("phone.jpg", 40, 20, 6));
    h.output("png");
    const picture = await h.image((await h.runOk()).blob);
    h.equal([picture.width, picture.height], [20, 40], "size after straightening");
    h.color(picture.pixel(0.5, 0.1), RED, "top");
    h.color(picture.pixel(0.5, 0.9), BLUE, "bottom");
  });

  test("the turn button turns pictures clockwise", async (h) => {
    await h.add(await h.redBluePicture("photo.png", 40, 20));
    h.clickRowButton(0, "Turn 90° clockwise");
    h.output("png");
    const picture = await h.image((await h.runOk()).blob);
    h.equal([picture.width, picture.height], [20, 40], "size after turning");
    h.color(picture.pixel(0.5, 0.1), RED, "left side ends up on top");
  });

  // ---------- Passwords ----------

  test("copy-protected PDFs open without asking for a password", async (h) => {
    await h.add(await h.fixture("copy-protected.pdf"));
    h.equal(fileInfo.get(selectedFiles[0]).state, "ok", "file state");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).count, 2, "pages in the result");
  });

  test("locked PDFs ask for a password, refuse a wrong one, and work with the right one", async (h) => {
    await h.add(await h.fixture("locked.pdf"));
    h.ok(h.passwordBox(0), "there should be a password box");
    const refused = await h.run();
    h.ok(refused.isError && refused.message.includes("password"), "should explain it's locked, got: " + refused.message);
    await h.unlock(0, "nope");
    h.ok(h.rows()[0].textContent.includes("Wrong password"), "should say the password is wrong");
    await h.unlock(0, "hunter2");
    h.equal(fileInfo.get(selectedFiles[0]).state, "ok", "state after the right password");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).count, 2, "pages in the result");
  });

  // ---------- PDF pages to pictures ----------

  test("PDF pages become JPGs the right size and the right way up", async (h) => {
    await h.add(await h.pdf("doc.pdf", [
      { color: [1, 0, 0] },                                      // Letter, red bar on top
      { size: [841.89, 595.28], color: [0, 0, 1] },              // A4 sideways, blue bar on top
      { color: [0, 0.6, 0], rotate: 90 },                        // Letter stored turned 90°: bar ends up on the right
    ]));
    h.output("jpg");
    h.ok(!sharpnessRow.hidden, "the sharpness choice should show");
    const files = await h.unzip((await h.runOk()).blob);
    h.equal(Object.keys(files), ["doc-page-1.jpg", "doc-page-2.jpg", "doc-page-3.jpg"], "files in the zip");
    const [one, two, three] = await Promise.all(Object.values(files).map((bytes) => h.image(bytes)));
    h.equal([one.width, one.height], [1275, 1650], "Letter at Normal sharpness (150 dpi)");
    h.color(one.pixel(0.5, 0.03), RED, "page 1 top");
    h.equal([two.width, two.height], [1753, 1240], "A4 sideways");
    h.color(two.pixel(0.5, 0.03), BLUE, "page 2 top");
    h.equal([three.width, three.height], [1650, 1275], "turned page");
    h.color(three.pixel(0.97, 0.5), GREEN, "page 3 right side");
  });

  test("High sharpness doubles the size; page ranges and turning apply", async (h) => {
    await h.add(await h.pdf("doc.pdf", [{ size: [200, 100] }, { size: [300, 100], color: [1, 0, 0] }]));
    h.type(h.pagesBox(0), "2");
    h.clickRowButton(0, "Turn 90° clockwise");
    h.output("png");
    sharpnessSelect.value = "300";
    const result = await h.runOk();
    h.equal(result.name, "doc-page-2.png", "a single picture downloads with its own name");
    const picture = await h.image(result.blob);
    h.equal([picture.width, picture.height], [416, 1250], "300x100 page at 300 dpi, turned");
    h.color(picture.pixel(0.97, 0.5), RED, "the top bar is on the right after turning");
    h.equal(picture.pixel(0.1, 0.5)[3], 255, "PNG is not see-through");
  });

  test("scanned (fax-style) pages draw properly", async (h) => {
    await h.add(await h.fixture("scan-fax.pdf"));
    h.output("jpg");
    const picture = await h.image((await h.runOk()).blob);
    h.equal([picture.width, picture.height], [1200, 600], "size");
    h.color(picture.pixel(0.5, 0.25), BLACK, "the black bar");
    h.color(picture.pixel(0.5, 0.05), WHITE, "the white margin");
  });

  test("form checkboxes keep their tick", async (h) => {
    const doc = await PDFLib.PDFDocument.create();
    const page = doc.addPage([300, 200]);
    const box = doc.getForm().createCheckBox("agree");
    box.addToPage(page, { x: 50, y: 80, width: 60, height: 60 });
    box.check();
    await h.add(new File([await doc.save()], "form.pdf", { type: "application/pdf" }));
    h.output("png");
    const picture = await h.image((await h.runOk()).blob);
    // inside the box: from 55 to 105 across, 65 to 115 down (of 300 x 200)
    h.ok(picture.darkPixels(55 / 300, 65 / 200, 50 / 300, 50 / 200) > 100, "the tick is missing");
  });

  test("copy-protected and locked PDFs convert to pictures", async (h) => {
    await h.add(await h.fixture("copy-protected.pdf"), await h.fixture("locked.pdf"));
    h.output("jpg");
    const refused = await h.run();
    h.ok(refused.isError && refused.message.includes("locked.pdf"), "should refuse while locked, got: " + refused.message);
    await h.unlock(1, "hunter2");
    const files = await h.unzip((await h.runOk()).blob);
    h.equal(Object.keys(files).length, 4, "pictures in the zip");
  });

  // ---------- The single-file version ----------

  test("single file: combining works when opened from a folder", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}, {}]), await h.redBluePicture("p.png", 40, 20));
    h.equal((await h.pdfInfo((await h.runOk()).blob)).count, 3, "pages");
  }, { page: "single" });

  test("single file: PDF pages (even scanned ones) become pictures", async (h) => {
    await h.add(await h.fixture("scan-fax.pdf"));
    h.output("jpg");
    const picture = await h.image((await h.runOk()).blob);
    h.color(picture.pixel(0.5, 0.25), BLACK, "the black bar");
  }, { page: "single" });

  test("index.html opened from the folder explains that PDF to picture needs the website", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}]));
    h.output("jpg");
    const result = await h.run();
    h.ok(result.isError && result.message.includes("single-file version"), "should explain, got: " + result.message);
  }, { page: "indexFile" });
}
