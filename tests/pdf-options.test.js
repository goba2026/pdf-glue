// Tests for the "More options" for PDF results (js/pdf-options.js): make smaller, lock with a password,
// bookmarks, page numbers, watermark, and same page size. Results are checked by opening them again
// with pdf-lib and with pdf.js (the same reader Firefox uses).
if (!window.__extraLoaded_pdfOptions) {
  window.__extraLoaded_pdfOptions = true;

  // ---------- Helpers just for these tests ----------

  // Change a control the way a person would (so the page notices)
  function choose(control, value) {
    if (control.type === "checkbox") control.checked = value;
    else control.value = value;
    control.dispatchEvent(new Event(control.type === "text" || control.type === "password" ? "input" : "change"));
  }

  // Open a PDF with pdf.js. Remember to call .done() on the result, to close it.
  async function readWithPdfJs(h, blobOrBytes, password) {
    const pdfjs = await loadPdfJs();
    const data = (await h.bytes(blobOrBytes)).slice(); // pdf.js takes the bytes away, so give it a copy
    const loading = pdfjs.getDocument({ data, password, BinaryDataFactory: HelperFiles, useWorkerFetch: false, verbosity: 0 });
    const pdf = await loading.promise;
    pdf.done = () => loading.destroy();
    return pdf;
  }

  // The words on each page, as pdf.js reads them (what you could select and copy)
  async function pageWords(pdf) {
    const words = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      words.push(content.items.map((item) => item.str).join(" ").replace(/\s+/g, " ").trim());
    }
    return words;
  }

  // Where a piece of text sits on the page as you see it, and which way it points.
  // x and y go from 0 to 1 (y from the top); angle is in degrees, 0 = upright, counterclockwise.
  async function findText(pdf, pageNumber, text) {
    const pdfjs = await loadPdfJs();
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    const item = (await page.getTextContent()).items.find((one) => one.str === text);
    if (!item) return null;
    const [a, b, , , x, y] = pdfjs.Util.transform(viewport.transform, item.transform);
    return { x: x / viewport.width, y: y / viewport.height, angle: (Math.atan2(-b, a) * 180) / Math.PI,
      pageWidth: viewport.width, pageHeight: viewport.height };
  }

  // How many pixels in a box (fractions of the page as you see it) aren't white
  async function inkInBox(pdf, pageNumber, x, y, w, hh) {
    const page = await pdf.getPage(pageNumber);
    const canvas = await drawPdfPage(page, page.rotate, 1);
    const data = canvas.getContext("2d").getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height),
      Math.max(1, Math.floor(w * canvas.width)), Math.max(1, Math.floor(hh * canvas.height))).data;
    let ink = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) ink++;
    return ink;
  }

  // A photo-like JPG: smooth colors with fine noise, which is how real photos behave
  async function photoJpg(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, "#3a7bd5");
    gradient.addColorStop(0.5, "#f2c94c");
    gradient.addColorStop(1, "#6fcf97");
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height);
    let seed = 7;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (seed * 16807) % 2147483647;
      const noise = (seed % 60) - 30;
      pixels.data[i] += noise;
      pixels.data[i + 1] += noise;
      pixels.data[i + 2] += noise;
    }
    context.putImageData(pixels, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.95));
    return new Uint8Array(await blob.arrayBuffer());
  }

  // A two-page PDF with one big photo: small on page 1 (4 inches wide), big on page 2 (7.5 inches wide),
  // plus a line of text on each page
  async function photoPdf(name) {
    const doc = await PDFLib.PDFDocument.create();
    const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    const photo = await doc.embedJpg(await photoJpg(2400, 1600));
    const one = doc.addPage([612, 792]);
    one.drawImage(photo, { x: 72, y: 400, width: 288, height: 192 });
    one.drawText("Holiday photos", { x: 72, y: 700, size: 24, font });
    const two = doc.addPage([612, 792]);
    two.drawImage(photo, { x: 36, y: 200, width: 540, height: 360 });
    two.drawText("The beach", { x: 72, y: 700, size: 24, font });
    return new File([await doc.save()], name, { type: "application/pdf" });
  }

  // The width and height of every picture inside a PDF
  async function pictureSizes(h, blobOrBytes, password) {
    const doc = await PDFLib.PDFDocument.load(await h.bytes(blobOrBytes), { password });
    const sizes = [];
    for (const [, object] of doc.context.enumerateIndirectObjects()) {
      const dict = object.dict;
      if (object instanceof PDFLib.PDFRawStream && String(dict.lookup(PDFLib.PDFName.of("Subtype"))) === "/Image") {
        sizes.push([dict.lookup(PDFLib.PDFName.of("Width")).asNumber(), dict.lookup(PDFLib.PDFName.of("Height")).asNumber()]);
      }
    }
    return sizes;
  }

  // The bookmarks: [title, page number] for each
  async function bookmarks(pdf) {
    const outline = (await pdf.getOutline()) || [];
    const result = [];
    for (const item of outline) result.push([item.title, (await pdf.getPageIndex(item.dest[0])) + 1]);
    return result;
  }

  // ---------- Showing the options ----------

  test("pdf options: shown only for PDF results; bookmarks only for One PDF", async (h) => {
    h.ok(!pdfOptions.hidden, "shown for One PDF");
    h.ok(!pdfOptions.open, "folded away at the start");
    h.ok(!bookmarksRow.hidden, "bookmarks for One PDF");
    h.output("split");
    h.ok(!pdfOptions.hidden && bookmarksRow.hidden, "shown for Separate PDFs, without bookmarks");
    for (const mode of ["png", "jpg", "long"]) {
      h.output(mode);
      h.ok(pdfOptions.hidden, "hidden for " + mode);
    }
    h.output("pdf");
    choose(compressSelect, "strong");
    h.ok(compressHint.textContent.includes("no longer be searchable or selectable"), "Strong says text can't be selected, got: " + compressHint.textContent);
    choose(pageNumbersSelect, "right");
    h.ok(!pageNumberStyleSelect.hidden, "the number style shows once numbers are on");
    choose(lockCheckbox, true);
    h.ok(!lockRow.hidden, "the password box shows once Lock is ticked");
    h.ok(pdfOptionsSummary.textContent.includes("pages become pictures") && pdfOptionsSummary.textContent.includes("password"),
      "the folded summary lists what's on, got: " + pdfOptionsSummary.textContent);
    choose(lockPasswordBox, "abc");
    lockShowButton.click();
    h.equal(lockPasswordBox.type, "text", "Show reveals the password");
    lockShowButton.click();
    h.equal(lockPasswordBox.type, "password", "Hide hides it again");
  });

  // ---------- 1. Make smaller ----------

  test("pdf options: Gentle shrinks big photos to the size they're shown, and text stays selectable", async (h) => {
    const original = await photoPdf("photos.pdf");
    await h.add(original);
    choose(compressSelect, "gentle");
    const result = await h.runOk();
    h.ok(result.blob.size < original.size / 3, `should be much smaller: ${original.size} → ${result.blob.size} bytes`);
    // Shown at most 7.5 inches wide; at 150 dots per inch that's 1125 dots wide
    h.equal(await pictureSizes(h, result.blob), [[1125, 750]], "the photo's new size");
    const message = status.textContent;
    h.ok(/^Done! [\d.]+ MB → [\d.]+ KB\./.test(message), "the message gives the sizes, got: " + message);
    const pdf = await readWithPdfJs(h, result.blob);
    h.equal(await pageWords(pdf), ["Holiday photos", "The beach"], "text is still there to select");
    // The photo still looks right (yellow-ish in the middle of the big one on page 2)
    h.ok(await inkInBox(pdf, 2, 0.4, 0.4, 0.2, 0.1) > 500, "the photo is still drawn");
    await pdf.done();
  });

  test("pdf options: Gentle keeps the file as it was when it can't make it smaller", async (h) => {
    const plain = await h.pdf("text.pdf", [{ text: "Just words" }, { text: "More words" }]);
    await h.add(plain);
    const normal = (await h.runOk()).blob;
    choose(compressSelect, "gentle");
    const gentle = (await h.runOk()).blob;
    h.ok(gentle.size <= normal.size, `never bigger: ${normal.size} vs ${gentle.size}`);
    h.ok(status.textContent.startsWith("Done! It was already about as small as it can be"), "explains, got: " + status.textContent);
    h.equal((await h.pdfInfo(gentle)).count, 2, "pages");
  });

  test("pdf options: Gentle leaves sideways phone photos the right way round", async (h) => {
    // A JPG with a hidden "turn me" note, put into a PDF as is: PDF readers ignore the note,
    // so the shrunk photo must ignore it too (red stays on the left)
    const turned = await h.jpegWithOrientation("phone.jpg", 2000, 1000, 6);
    const doc = await PDFLib.PDFDocument.create();
    const photo = await doc.embedJpg(await h.bytes(turned));
    doc.addPage([400, 200]).drawImage(photo, { x: 0, y: 0, width: 400, height: 200 });
    await h.add(new File([await doc.save()], "phone.pdf", { type: "application/pdf" }));
    choose(compressSelect, "gentle");
    const result = await h.runOk();
    const sizes = await pictureSizes(h, result.blob);
    h.ok(sizes.length === 1 && sizes[0][0] < 2000 && sizes[0][0] > sizes[0][1], "shrunk and still wide, got " + JSON.stringify(sizes));
    const pdf = await readWithPdfJs(h, result.blob);
    const page = await pdf.getPage(1);
    const canvas = await drawPdfPage(page, 0, 1);
    const [r, , b] = canvas.getContext("2d").getImageData(50, 100, 1, 1).data;
    h.ok(r > 200 && b < 80, "the left side is still red, got " + [r, b]);
    await pdf.done();
  });

  test("pdf options: Strong turns every page into a picture", async (h) => {
    const original = await photoPdf("photos.pdf");
    await h.add(original, await h.pdf("turned.pdf", [{ text: "Sideways", rotate: 90 }]));
    choose(compressSelect, "strong");
    const result = await h.runOk();
    h.ok(result.blob.size < original.size / 3, `should be much smaller: ${original.size} → ${result.blob.size}`);
    h.ok(status.textContent.includes("→"), "the message gives the sizes, got: " + status.textContent);
    const info = await h.pdfInfo(result.blob);
    h.equal(info.sizes, [[612, 792], [612, 792], [792, 612]], "same page sizes as you see them (the turned page stays wide)");
    h.equal(info.rotations, [0, 0, 0], "pages are drawn the right way up, so they need no turning");
    const pdf = await readWithPdfJs(h, result.blob);
    h.equal(await pageWords(pdf), ["", "", ""], "no selectable text is left");
    const pdfjs = await loadPdfJs();
    for (let n = 1; n <= 3; n++) {
      const operations = await (await pdf.getPage(n)).getOperatorList();
      h.ok(operations.fnArray.includes(pdfjs.OPS.paintImageXObject), "page " + n + " is a picture");
    }
    h.ok(await inkInBox(pdf, 3, 0.45, 0.03, 0.1, 0.2) > 50, "the sideways text is drawn on the turned page");
    await pdf.done();
  });

  // ---------- 2. Lock with a password ----------

  test("pdf options: a locked PDF needs its password, in pdf-lib and in pdf.js", async (h) => {
    await h.add(await h.pdf("a.pdf", [{ text: "Top secret" }]), await h.pdf("b.pdf", [{}, {}]));
    choose(lockCheckbox, true);
    choose(lockPasswordBox, "correct horse");
    const result = await h.runOk();
    h.ok(status.textContent.includes("locked with your password"), "the message says so, got: " + status.textContent);
    const bytes = await h.bytes(result.blob);
    h.ok(!new TextDecoder("latin1").decode(bytes).includes("Top secret"), "the words aren't readable inside the file");

    let refused = "";
    try { await PDFLib.PDFDocument.load(bytes); } catch (error) { refused = error.message; }
    h.ok(refused.includes("encrypted"), "pdf-lib refuses it without a password, got: " + refused);
    let wrong = "";
    try { await PDFLib.PDFDocument.load(bytes, { password: "wrong" }); } catch (error) { wrong = error.message; }
    h.ok(wrong !== "", "pdf-lib refuses a wrong password");
    h.equal((await PDFLib.PDFDocument.load(bytes, { password: "correct horse" })).getPageCount(), 3, "pages with the password");

    let pdfjsRefused = null;
    try { await readWithPdfJs(h, bytes); } catch (error) { pdfjsRefused = error.name; }
    h.equal(pdfjsRefused, "PasswordException", "pdf.js asks for a password");
    const pdf = await readWithPdfJs(h, bytes, "correct horse");
    h.equal((await pageWords(pdf))[0], "Top secret", "the text reads properly with the password");
    await pdf.done();
  });

  test("pdf options: Lock without a password explains and makes nothing", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}]));
    choose(lockCheckbox, true);
    const result = await h.run();
    h.ok(result.isError && result.message.includes("password"), "asks for a password, got: " + result.message);
    h.equal(result.downloads.length, 0, "nothing downloads");
    h.ok(pdfOptions.open, "the options unfold so the password box can be seen");
    h.equal(document.activeElement, lockPasswordBox, "the password box is ready to type in");
  });

  test("pdf options: an unlocked file saved without a lock says so; Separate PDFs can be locked too", async (h) => {
    await h.add(await h.fixture("locked.pdf"));
    await h.unlock(0, "hunter2");
    await h.runOk();
    h.ok(status.textContent.endsWith("Saved without a password."), "says the password is gone, got: " + status.textContent);

    h.output("split");
    choose(lockCheckbox, true);
    choose(lockPasswordBox, "new one");
    const files = await h.unzip((await h.runOk()).blob);
    h.equal(Object.keys(files).length, 2, "two pages, two PDFs");
    for (const bytes of Object.values(files)) {
      let refused = false;
      try { await PDFLib.PDFDocument.load(bytes, { password: "" }); } catch { refused = true; }
      h.ok(refused, "each PDF is locked");
      h.equal((await PDFLib.PDFDocument.load(bytes, { password: "new one" })).getPageCount(), 1, "and opens with the new password");
    }
    h.ok(!status.textContent.includes("without a password"), "no 'without a password' when it is locked");
  });

  // ---------- 3. Bookmarks ----------

  test("pdf options: combining adds a bookmark for each file, pointing at its first page", async (h) => {
    await h.add(await h.pdf("Report 2026.pdf", [{}, {}]), await h.redBluePicture("photo.png", 40, 20),
      await h.pdf("Résumé 日本.pdf", [{}, {}, {}]));
    const pdf = await readWithPdfJs(h, (await h.runOk()).blob);
    h.equal(await bookmarks(pdf), [["Report 2026", 1], ["photo", 3], ["Résumé 日本", 4]], "bookmarks");
    await pdf.done();

    choose(bookmarksCheckbox, false);
    const without = await readWithPdfJs(h, (await h.runOk()).blob);
    h.equal(await bookmarks(without), [], "no bookmarks when unticked");
    await without.done();
  });

  test("pdf options: bookmarks, numbers and the lock survive Strong, and the order is right", async (h) => {
    await h.add(await h.pdf("one.pdf", [{}]), await h.pdf("two.pdf", [{}, {}]));
    choose(compressSelect, "strong");
    choose(pageNumbersSelect, "center");
    choose(lockCheckbox, true);
    choose(lockPasswordBox, "pw");
    const pdf = await readWithPdfJs(h, (await h.runOk()).blob, "pw");
    h.equal(await bookmarks(pdf), [["one", 1], ["two", 2]], "bookmarks after Strong and Lock");
    // The numbers were drawn before the pages became pictures, so they're part of the picture now
    h.ok(await inkInBox(pdf, 3, 0.45, 0.9, 0.1, 0.07) > 10, "the page number is in the picture");
    await pdf.done();
  });

  // ---------- 4. Page numbers and watermark ----------

  test("pdf options: page numbers in both styles and places, upright on turned pages", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}, { rotate: 90 }, { size: [300, 200], color: [0, 0, 0] }]));
    choose(pageNumbersSelect, "center");
    let pdf = await readWithPdfJs(h, (await h.runOk()).blob);
    h.equal(await pageWords(pdf), ["1", "2", "3"], "plain numbers");
    const first = await findText(pdf, 1, "1");
    h.ok(Math.abs(first.x + 0.01 - 0.5) < 0.03 && first.y > 0.9, "page 1: bottom center, got " + JSON.stringify(first));
    await pdf.done();

    choose(pageNumbersSelect, "right");
    choose(pageNumberStyleSelect, "of");
    pdf = await readWithPdfJs(h, (await h.runOk()).blob);
    h.equal(await pageWords(pdf), ["Page 1 of 3", "Page 2 of 3", "Page 3 of 3"], "Page 1 of 3 style");
    const turned = await findText(pdf, 2, "Page 2 of 3");
    h.equal([turned.pageWidth, turned.pageHeight], [792, 612], "page 2 is seen sideways");
    h.ok(Math.abs(turned.angle) < 0.5, "the number is upright on the turned page, angle " + turned.angle);
    h.ok(turned.x > 0.75 && turned.y > 0.9, "and sits at the bottom right as you see it, got " + JSON.stringify(turned));
    // Page 3 has a black bar along the top; the number still gets its own white patch at the bottom
    h.ok(await inkInBox(pdf, 3, 0.7, 0.85, 0.28, 0.12) > 10, "the number is drawn on page 3");
    await pdf.done();
  });

  test("pdf options: the watermark goes corner to corner across the middle, light and upright", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}, { rotate: 270 }]));
    choose(watermarkBox, "  CONFIDENTIAL ");
    const pdf = await readWithPdfJs(h, (await h.runOk()).blob);
    h.equal(await pageWords(pdf), ["CONFIDENTIAL", "CONFIDENTIAL"], "the watermark words on each page");
    for (const [n, width, height] of [[1, 612, 792], [2, 792, 612]]) {
      const mark = await findText(pdf, n, "CONFIDENTIAL");
      const expected = (Math.atan2(height, width) * 180) / Math.PI;
      h.ok(Math.abs(mark.angle - expected) < 1, `page ${n}: slanted ${expected}°, got ${mark.angle}`);
      h.ok(await inkInBox(pdf, n, 0.4, 0.4, 0.2, 0.2) > 100, `page ${n}: drawn across the middle`);
    }
    // It's light: nothing in the middle is darker than pale gray
    const page = await pdf.getPage(1);
    const canvas = await drawPdfPage(page, 0, 1);
    const data = canvas.getContext("2d").getImageData(200, 300, 200, 200).data;
    let darkest = 255;
    for (let i = 0; i < data.length; i += 4) darkest = Math.min(darkest, data[i]);
    h.ok(darkest > 150, "the watermark is light, darkest " + darkest);
    await pdf.done();
  });

  test("pdf options: watermark characters the PDF font can't write are left out, with a warning", async (h) => {
    choose(watermarkBox, "DRAFT 🙂 ✓");
    h.ok(watermarkHint.textContent.includes("left out"), "the hint warns, got: " + watermarkHint.textContent);
    await h.add(await h.pdf("a.pdf", [{}]));
    const pdf = await readWithPdfJs(h, (await h.runOk()).blob);
    h.equal(await pageWords(pdf), ["DRAFT"], "only the letters it can write");
    await pdf.done();
    choose(watermarkBox, "Brouillon – à revoir");
    h.ok(!watermarkHint.textContent.includes("left out"), "accented letters are fine");
  });

  // ---------- 5. Same page size ----------

  test("pdf options: every page Letter or A4, keeping each page's direction and its text", async (h) => {
    // A small wide page with a link in its corner, a big tall page, a Letter page, and a turned page
    const doc = await PDFLib.PDFDocument.create();
    const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    const small = doc.addPage([300, 200]);
    small.drawText("Small", { x: 40, y: 100, size: 24, font });
    small.node.addAnnot(doc.context.register(doc.context.obj({
      Type: "Annot", Subtype: "Link", Rect: [0, 0, 30, 20], Border: [0, 0, 0],
      A: { S: "URI", URI: PDFLib.PDFString.of("https://example.com") },
    })));
    doc.addPage([1000, 1400]).drawText("Big", { x: 40, y: 700, size: 24, font });
    doc.addPage([612, 792]).drawText("Letter", { x: 40, y: 400, size: 24, font });
    const turned = doc.addPage([612, 792]);
    turned.drawText("Turned", { x: 40, y: 400, size: 24, font });
    turned.setRotation(PDFLib.degrees(90));
    await h.add(new File([await doc.save()], "mixed.pdf", { type: "application/pdf" }));

    choose(samePageSizeSelect, "letter");
    const letter = await h.runOk();
    const info = await h.pdfInfo(letter.blob);
    h.equal(info.sizes, [[792, 612], [612, 792], [612, 792], [612, 792]], "Letter pages, wide stays wide");
    h.equal(info.rotations, [0, 0, 0, 90], "the turned page keeps its turn");
    const pdf = await readWithPdfJs(h, letter.blob);
    h.equal(await pageWords(pdf), ["Small", "Big", "Letter", "Turned"], "text is still selectable");
    // The small page grew 2.64 times (792 / 300) and was centered top to bottom: 40 → 105.6 across
    const word = await findText(pdf, 1, "Small");
    h.ok(Math.abs(word.x * 792 - 105.6) < 1, "the small page's text moved with it, x = " + word.x * 792);
    const link = (await (await pdf.getPage(1)).getAnnotations())[0];
    h.equal(link.rect.map(Math.round), [0, 42, 79, 95], "the link moved and grew with the page");
    await pdf.done();

    choose(samePageSizeSelect, "a4");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).sizes, [[842, 595], [595, 842], [595, 842], [595, 842]], "A4 pages");
  });

  test("pdf options: page numbers and the watermark go on the new page size, not the old one", async (h) => {
    // A small PDF page, and a picture on a page its own size (pages made from pictures already have a drawing)
    pageSizeSelect.value = "image";
    await h.add(await h.pdf("small.pdf", [{ size: [300, 200] }]), await h.redBluePicture("photo.png", 300, 200));
    choose(samePageSizeSelect, "a4");
    choose(pageNumbersSelect, "right");
    choose(watermarkBox, "DRAFT");
    const pdf = await readWithPdfJs(h, (await h.runOk()).blob);
    for (const n of [1, 2]) {
      const number = await findText(pdf, n, String(n));
      h.equal([Math.round(number.pageWidth), Math.round(number.pageHeight)], [842, 595], `page ${n}: A4 sideways`);
      h.ok(number.x > 0.9 && number.x < 1 && number.y > 0.9 && number.y < 1, `page ${n}: number in the bottom right corner, got ` + JSON.stringify(number));
      const mark = await findText(pdf, n, "DRAFT");
      h.ok(mark.x > 0.2 && mark.x < 0.5 && mark.y > 0.5 && mark.y < 0.85, `page ${n}: watermark starts left of the middle, got ` + JSON.stringify(mark));
    }
    await pdf.done();
  });

  test("pdf options: everything at once on real test files (scanned, copy-protected, unlocked)", async (h) => {
    await h.add(await h.fixture("scan-fax.pdf"), await h.fixture("copy-protected.pdf"), await h.fixture("locked.pdf"),
      await h.jpegWithOrientation("phone.jpg", 1600, 1200, 6));
    await h.unlock(2, "hunter2");
    choose(compressSelect, "gentle");
    choose(samePageSizeSelect, "a4");
    choose(pageNumbersSelect, "center");
    choose(pageNumberStyleSelect, "of");
    choose(watermarkBox, "COPY");
    choose(lockCheckbox, true);
    choose(lockPasswordBox, "pw");
    const result = await h.runOk();
    h.ok(status.textContent.includes("locked with your password") && !status.textContent.includes("without a password"),
      "message, got: " + status.textContent);
    const pdf = await readWithPdfJs(h, result.blob, "pw");
    const pages = pdf.numPages;
    h.equal(pages, 6, "1 + 2 + 2 pages and the photo");
    const words = await pageWords(pdf);
    for (let n = 1; n <= pages; n++) h.ok(words[n - 1].includes("Page " + n + " of " + pages) && words[n - 1].includes("COPY"), "page " + n + ": " + words[n - 1]);
    h.equal((await bookmarks(pdf)).map(([, page]) => page), [1, 2, 4, 6], "a bookmark for each file");
    await pdf.done();
  });

  // ---------- Remembering ----------

  test("pdf options: choices are remembered, but never the password or watermark", async (h) => {
    choose(compressSelect, "gentle");
    choose(samePageSizeSelect, "a4");
    choose(pageNumbersSelect, "right");
    choose(pageNumberStyleSelect, "of");
    choose(bookmarksCheckbox, false);
    choose(watermarkBox, "SECRETWATERMARK");
    choose(lockCheckbox, true);
    choose(lockPasswordBox, "SECRETPASSWORD");
    const saved = localStorage.getItem("pdfGlueSettings");
    h.ok(!saved.includes("SECRET"), "the password and watermark are never stored: " + saved);
    const stored = JSON.parse(saved);
    h.equal([stored.compressSelect, stored.samePageSizeSelect, stored.pageNumbersSelect, stored.pageNumberStyleSelect, stored.bookmarksCheckbox],
      ["gentle", "a4", "right", "of", false], "what is stored");

    // Come back later (a second copy of the app in a frame)
    const frame = document.createElement("iframe");
    frame.src = location.href.split("?")[0];
    document.body.append(frame);
    await new Promise((resolve) => { frame.onload = resolve; });
    const get = (id) => frame.contentDocument.getElementById(id);
    h.equal([get("compressSelect").value, get("samePageSizeSelect").value, get("pageNumbersSelect").value,
      get("pageNumberStyleSelect").value, get("bookmarksCheckbox").checked], ["gentle", "a4", "right", "of", false], "next visit");
    h.ok(!get("pageNumberStyleSelect").hidden, "the number style shows, since numbers are on");
    h.equal([get("watermarkBox").value, get("lockCheckbox").checked, get("lockPasswordBox").value], ["", false, ""], "no watermark or lock");
    h.equal(get("pdfOptionsSummary").textContent, "(smaller, A4 pages, page numbers)", "the folded summary");
    frame.remove();
  });

  // ---------- The single-file version ----------

  test("single file: Strong, Gentle, numbers and the lock work when opened from a folder", async (h) => {
    await h.add(await photoPdf("photos.pdf"));
    choose(compressSelect, "strong");
    choose(pageNumbersSelect, "center");
    choose(lockCheckbox, true);
    choose(lockPasswordBox, "pw");
    const strong = await readWithPdfJs(h, (await h.runOk()).blob, "pw");
    h.equal(strong.numPages, 2, "pages");
    h.equal(await pageWords(strong), ["", ""], "pages are pictures");
    await strong.done();
    choose(compressSelect, "gentle");
    choose(lockCheckbox, false);
    const gentle = await readWithPdfJs(h, (await h.runOk()).blob);
    h.equal(await pageWords(gentle), ["Holiday photos 1", "The beach 2"], "text and numbers");
    await gentle.done();
  }, { page: "single" });

  test("index.html from a folder: Strong explains it needs the website", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}]));
    choose(compressSelect, "strong");
    const result = await h.run();
    h.ok(result.isError && result.message.includes("choose Gentle"), "explains, got: " + result.message);
    h.equal(result.downloads.length, 0, "nothing downloads");
  }, { page: "indexFile" });
}
