// Tests for signing PDFs and filling in their forms (js/edits.js, js/editor.js, js/signature.js)
if (!window.__extraLoaded_signForms) {
  window.__extraLoaded_signForms = true;

  // ---------- Small helpers just for these tests ----------

  const wait = async (h, check, what) => {
    for (let i = 0; i < 200; i++) {
      if (check()) return;
      await h.sleep(50);
    }
    throw new Error("Timed out waiting for " + what);
  };

  // A plain white PDF page (no text, so any dark pixels in a result are our signature)
  const blankPdf = (h, name = "blank.pdf", spec = {}) => h.pdf(name, [{ size: [400, 400], ...spec }]);

  // Click "Sign / fill in…" in a row and wait until the window is ready
  async function openEditorFor(h, index = 0) {
    const button = h.rows()[index].querySelector("button.sign-fill");
    h.ok(button, "row " + index + " has no Sign / fill in… button");
    button.click();
    h.ok(editor.open, "the sign / fill in window should be open");
    await wait(h, () => !editorDone.disabled && editPages.length > 0 && editPages[0].box, "the editor to be ready");
  }

  // Click a button the way a mouse does (a click "count" of 1, so it isn't treated as the keyboard)
  const mouseClick = (button) => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));

  // Click (or tap) a page at a spot given as fractions of its width and height
  function clickPage(index, fx, fy) {
    const box = editPages[index].box;
    const r = box.getBoundingClientRect();
    box.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1, clientX: r.left + fx * r.width, clientY: r.top + fy * r.height }));
  }

  // Pointer events (mouse, finger or pen) at a screen position
  const pointer = (type, target, x, y) => target.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, button: 0, isPrimary: true, pointerType: "mouse",
  }));

  // Draw on the signature pad through a list of [x, y] points (fractions of the drawing area)
  function drawOnPad(points) {
    const r = sigCanvas.getBoundingClientRect();
    const at = ([fx, fy]) => [r.left + fx * r.width, r.top + fy * r.height];
    pointer("pointerdown", sigCanvas, ...at(points[0]));
    for (const point of points.slice(1)) pointer("pointermove", sigCanvas, ...at(point));
    pointer("pointerup", window, ...at(points[points.length - 1]));
  }

  // Make a signature by drawing a thick zigzag, and get ready to place it
  async function drawSignature(h) {
    mouseClick(currentSignature ? changeSignatureButton : addSignatureButton); // a new one, even if there's one already
    h.ok(signaturePad.open, "the signature window should open");
    showSigWay("draw");
    for (let i = 0; i < 4; i++) drawOnPad([[0.1, 0.5 + i * 0.03], [0.3, 0.3 + i * 0.03], [0.5, 0.7 + i * 0.03], [0.7, 0.3 + i * 0.03], [0.9, 0.5 + i * 0.03]]);
    document.getElementById("sigUse").click();
    await wait(h, () => placing === "signature", "placing the signature");
  }

  // Make a signature by typing a name
  async function typeSignature(h, name) {
    mouseClick(currentSignature ? changeSignatureButton : addSignatureButton);
    showSigWay("type");
    h.type(sigName, name);
    document.getElementById("sigUse").click();
    await wait(h, () => placing === "signature", "placing the signature");
  }

  // Where the dark ink is in a picture: how many dark pixels, and the box around them (as fractions)
  async function inkIn(h, blob, isInk = (r, g, b) => r < 110 && g < 110 && b < 160) {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let count = 0, left = 1, top = 1, right = 0, bottom = 0;
    for (let y = 0; y < bitmap.height; y++) {
      for (let x = 0; x < bitmap.width; x++) {
        const i = (y * bitmap.width + x) * 4;
        if (data[i + 3] > 128 && isInk(data[i], data[i + 1], data[i + 2])) {
          count++;
          left = Math.min(left, x / bitmap.width);
          right = Math.max(right, x / bitmap.width);
          top = Math.min(top, y / bitmap.height);
          bottom = Math.max(bottom, y / bitmap.height);
        }
      }
    }
    return { count, left, top, right, bottom, middleX: (left + right) / 2, middleY: (top + bottom) / 2 };
  }
  const near = (h, actual, expected, what, tolerance = 0.03) =>
    h.ok(Math.abs(actual - expected) <= tolerance, what + ": expected about " + expected.toFixed(3) + ", got " + actual.toFixed(3));

  // Make PNG pictures and return the first one
  async function pngOutput(h) {
    h.output("png");
    return (await h.runOk()).blob;
  }

  // Draw page 1 of a PDF (a blob) as a picture, with pdf.js
  async function drawPdf(blob) {
    const pdfjs = await loadPdfJs();
    const loading = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), BinaryDataFactory: HelperFiles, useWorkerFetch: false, verbosity: 0 });
    const pdf = await loading.promise;
    const page = await pdf.getPage(1);
    const canvas = await drawPdfPage(page, page.rotate, 1.5);
    const picture = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    await loading.destroy();
    return picture;
  }

  // A PDF with a fillable form: a text box (already says "Paris"), a tick box, round buttons and a list
  async function formPdf(name = "form.pdf") {
    const doc = await PDFLib.PDFDocument.create();
    const page = doc.addPage([400, 400]);
    const form = doc.getForm();
    form.createTextField("name").addToPage(page, { x: 40, y: 330, width: 200, height: 24 });
    const city = form.createTextField("city");
    city.setText("Paris");
    city.addToPage(page, { x: 40, y: 290, width: 200, height: 24 });
    form.createCheckBox("agree").addToPage(page, { x: 40, y: 250, width: 18, height: 18 });
    const color = form.createRadioGroup("color");
    color.addOptionToPage("red", page, { x: 40, y: 210, width: 18, height: 18 });
    color.addOptionToPage("blue", page, { x: 100, y: 210, width: 18, height: 18 });
    const size = form.createDropdown("size");
    size.addOptions(["Small", "Large"]);
    size.addToPage(page, { x: 40, y: 160, width: 120, height: 24 });
    return new File([await doc.save()], name, { type: "application/pdf" });
  }
  // The editor's input for a field (the first place it shows up)
  const fieldInput = (name, which = 0) => editFields.find((field) => field.name === name).inputs[which];

  // ---------- Signatures ----------

  test("sign: a drawn signature lands where you click, in the PNG output", async (h) => {
    await h.add(await blankPdf(h));
    await openEditorFor(h);
    await drawSignature(h);
    clickPage(0, 0.3, 0.25);
    h.equal(editItems.length, 1, "items on the page");
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    h.ok(h.rows()[0].querySelector(".edits-note").textContent.includes("Signed"), "the row should say it's signed");
    const ink = await inkIn(h, await pngOutput(h));
    h.ok(ink.count > 100, "the signature should be in the picture, found " + ink.count + " dark pixels");
    near(h, ink.middleX, 0.3, "middle of the signature, across");
    near(h, ink.middleY, 0.25, "middle of the signature, down");
  });

  test("sign: a typed signature, placed with the keyboard, goes in the middle of the page", async (h) => {
    await h.add(await blankPdf(h));
    await openEditorFor(h);
    // Enter in the name box uses the signature, and is stopped there (so it can't also "press" the
    // Signature button that gets the focus back, which would open the window again)
    mouseClick(addSignatureButton);
    showSigWay("type");
    h.type(sigName, "Ada Lovelace");
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    sigName.dispatchEvent(enter);
    h.ok(enter.defaultPrevented && !signaturePad.open, "Enter used the signature and was stopped there");
    await wait(h, () => placing === "signature", "placing the signature");
    h.ok(currentSignature && currentSignature.aspect > 2, "a typed name makes a wide picture");
    // The keyboard way: pressing Enter on the Signature button (a click with no mouse) places it right
    // away, in the middle of the part of the page you can see
    stopPlacing();
    const spot = spotInView();
    addSignatureButton.click();
    await wait(h, () => editItems.length === 1, "the signature to be placed");
    h.equal(document.activeElement, editItems[0].element, "the placed signature gets the keyboard focus");
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    const ink = await inkIn(h, await pngOutput(h));
    h.ok(ink.count > 100, "the typed signature should be in the picture");
    near(h, ink.middleX, spot.x / 400, "across", 0.05);
    near(h, ink.middleY, spot.y / 400, "down", 0.05);
  });

  test("sign: text and date boxes", async (h) => {
    await h.add(await blankPdf(h));
    await openEditorFor(h);
    mouseClick(addTextButton);
    h.ok(!itemTextRow.hidden, "the Text box shows");
    h.type(itemText, "AL");
    clickPage(0, 0.1, 0.1);
    mouseClick(addDateButton);
    h.equal(itemText.value, new Date().toLocaleDateString(), "the date starts as today");
    editorPages.scrollTop = editorPages.scrollHeight; // look at the bottom of the page
    const spot = spotInView();
    itemText.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); // Enter: in the middle of what you see
    h.equal(editItems.map((item) => item.kind), ["text", "date"], "items on the page");
    // Changing a selected text box's words
    editItems[0].element.focus();
    h.equal(itemText.value, "AL", "the selected text box's words show in the Text box");
    const oldWidth = editItems[0].width;
    h.type(itemText, "Ada Lovelace");
    h.ok(editItems[0].width > oldWidth * 2, "longer words make a wider box");
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    h.ok(h.rows()[0].textContent.includes("2 text boxes"), "the row note counts the text boxes");
    const ink = await inkIn(h, await pngOutput(h));
    near(h, ink.left, 0.1, "the text starts where you clicked", 0.03);
    near(h, ink.top, 0.1 - 0.02, "the text's top", 0.03);
    near(h, ink.bottom, spot.y / 400 + 0.02, "the date is in the middle of what you could see", 0.03);
  });

  test("sign: drag to move, drag the corner to resize, keyboard nudges and Delete", async (h) => {
    await h.add(await blankPdf(h));
    await openEditorFor(h);
    await drawSignature(h);
    clickPage(0, 0.3, 0.3);
    const item = editItems[0];
    const startWidth = item.width;
    const box = () => item.element.getBoundingClientRect();
    const pixelsPerPoint = editPages[0].box.getBoundingClientRect().width / 400;
    // Move it 100 points right and 100 points down
    let r = box();
    pointer("pointerdown", item.element, r.left + r.width / 2, r.top + r.height / 2);
    pointer("pointermove", window, r.left + r.width / 2 + 100 * pixelsPerPoint, r.top + r.height / 2 + 100 * pixelsPerPoint);
    pointer("pointerup", window, 0, 0);
    near(h, item.x / 400, 0.55, "after moving, across", 0.01);
    near(h, item.y / 400, 0.55, "after moving, down", 0.01);
    // Make it 1.5 times as wide with the corner handle; its top-left corner stays put
    r = box();
    const corner = item.element.querySelector(".placed-resize");
    pointer("pointerdown", corner, r.right, r.bottom);
    pointer("pointermove", window, r.right + startWidth * 0.5 * pixelsPerPoint, r.bottom);
    pointer("pointerup", window, 0, 0);
    near(h, item.width / startWidth, 1.5, "how much wider it got", 0.02);
    near(h, (box().left - r.left), 0, "the left edge stays put", 1);
    // Keyboard: Shift+arrow moves 10 points
    const x = item.x;
    item.element.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }));
    near(h, x - item.x, 10, "Shift+← moves 10 points", 0.01);
    const expected = { x: item.x / 400, y: item.y / 400, width: item.width / 400 };
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    const ink = await inkIn(h, await pngOutput(h));
    near(h, ink.middleX, expected.x, "moved signature, across");
    near(h, ink.middleY, expected.y, "moved signature, down");
    near(h, ink.right - ink.left, expected.width * 0.9, "resized signature's width", 0.06); // ink is a bit narrower than its box

    // Delete removes it
    await openEditorFor(h);
    h.equal(editItems.length, 1, "the signature is back when the window opens again");
    editItems[0].element.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    h.equal(editItems.length, 0, "Delete removes it");
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    h.ok(!h.rows()[0].querySelector(".edits-note"), "no note in the row once everything is removed");
    h.ok(!fileInfo.get(selectedFiles[0]).edits, "no edits are kept");
  });

  test("sign: a picture of a signature, with its white background made see-through", async (h) => {
    await h.add(await blankPdf(h));
    await openEditorFor(h);
    mouseClick(addSignatureButton);
    showSigWay("picture");
    // A black bar on a white background
    const picture = await h.picture("sig.png", 200, 100, (c, w, hh) => {
      c.fillStyle = "#fff"; c.fillRect(0, 0, w, hh);
      c.fillStyle = "#000"; c.fillRect(50, 40, 100, 20);
    });
    const transfer = new DataTransfer();
    transfer.items.add(picture);
    sigFile.files = transfer.files;
    sigFile.dispatchEvent(new Event("change"));
    await wait(h, () => !sigPreview.hidden, "the picture preview");
    document.getElementById("sigUse").click();
    await wait(h, () => placing === "signature", "placing the signature");
    // The white was cut away: the picture is just the bar (plus a small margin), and its corners are see-through
    const result = await h.image(await (await fetch(currentSignature.picture)).blob());
    h.ok(result.width < 120 && result.height < 40, "trimmed to the bar, got " + result.width + "×" + result.height);
    h.equal(result.pixel(0, 0)[3], 0, "a see-through corner");
    h.ok(result.pixel(0.5, 0.5)[3] > 200, "the bar itself shows");
    signaturePad.close();
    editor.close();
  });

  test("sign: Remember my signature keeps it on this device until you forget it", async (h) => {
    await h.add(await blankPdf(h));
    await openEditorFor(h);
    mouseClick(addSignatureButton);
    showSigWay("type");
    h.type(sigName, "Ada");
    h.ok(!sigRemember.checked, "not remembered unless you tick the box");
    sigRemember.checked = true;
    document.getElementById("sigUse").click();
    await wait(h, () => placing === "signature", "placing the signature");
    h.ok(localStorage.getItem("pdfGlueSignature").startsWith("data:image/png"), "saved in this browser");
    document.getElementById("editorCancel").click();

    // Next time it's ready to use straight away
    await openEditorFor(h);
    h.ok(!addSignatureButton.querySelector("img").hidden, "the Signature button shows the saved signature");
    mouseClick(addSignatureButton);
    h.equal(placing, "signature", "ready to place without making a new one");
    // Forget it
    changeSignatureButton.click();
    h.ok(!sigSaved.hidden, "the saved signature is offered");
    document.getElementById("sigForget").click();
    h.equal(localStorage.getItem("pdfGlueSignature"), null, "forgotten");
    h.ok(sigSaved.hidden && !sigRemember.checked, "no saved signature shown any more");
    signaturePad.close();
    editor.close();
  });

  // ---------- Forms ----------

  test("forms: fields show filled in, answers can be left editable or made permanent", async (h) => {
    await h.add(await formPdf());
    await openEditorFor(h);
    h.equal(editFields.map((field) => field.name), ["name", "city", "agree", "color", "size"], "fields found");
    h.ok(!flattenRow.hidden && !flattenBox.checked, "the permanent box shows, unticked");
    h.equal(fieldInput("city").value, "Paris", "a field starts with its current answer");
    h.type(fieldInput("name"), "Ada Lovelace");
    fieldInput("agree").click();
    fieldInput("color", 1).click();
    fieldInput("size").value = "Large";
    fieldInput("size").dispatchEvent(new Event("change"));
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    h.ok(h.rows()[0].textContent.includes("4 fields filled"), "the row note, got: " + h.rows()[0].textContent);

    // Left editable: the result still has a form, with the answers in it
    let doc = await PDFLib.PDFDocument.load(await h.bytes((await h.runOk()).blob));
    let form = doc.getForm();
    h.equal(form.getTextField("name").getText(), "Ada Lovelace", "name");
    h.equal(form.getTextField("city").getText(), "Paris", "city (unchanged)");
    h.ok(form.getCheckBox("agree").isChecked(), "the tick box is ticked");
    h.equal(form.getRadioGroup("color").getSelected(), "blue", "the round button");
    h.equal(form.getDropdown("size").getSelected(), ["Large"], "the list");
    // ...and the fields still work in the result (you can change an answer)
    form.getTextField("name").setText("Grace");
    await doc.save();

    // Open it again: the answers are still there. Make them permanent.
    await openEditorFor(h);
    h.equal(fieldInput("name").value, "Ada Lovelace", "the answer is still there");
    h.ok(fieldInput("color", 1).checked && !fieldInput("color", 0).checked, "the round buttons");
    flattenBox.click();
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    doc = await PDFLib.PDFDocument.load(await h.bytes((await h.runOk()).blob));
    h.equal(doc.getForm().getFields().length, 0, "a permanent form has no fields left");
    const ink = await inkIn(h, await drawPdf(new Blob([await doc.save()])));
    h.ok(ink.count > 50 && ink.top < 0.25, "the answers are drawn on the page");
  });

  test("forms: signing makes the answers permanent unless you choose otherwise", async (h) => {
    await h.add(await formPdf());
    await openEditorFor(h);
    await typeSignature(h, "Ada");
    clickPage(0, 0.7, 0.8);
    h.ok(flattenBox.checked, "signing ticks the permanent box");
    flattenBox.click(); // you can still untick it
    await drawSignature(h);
    clickPage(0, 0.7, 0.9);
    h.ok(!flattenBox.checked, "once you've chosen, signing again doesn't change it");
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    const doc = await PDFLib.PDFDocument.load(await h.bytes((await h.runOk()).blob));
    h.equal(doc.getForm().getFields().length, 5, "the form stays fillable");
  });

  test("forms: combining two filled-in forms keeps both fillable", async (h) => {
    await h.add(await formPdf("one.pdf"), await h.pdf("plain.pdf", [{}]));
    await openEditorFor(h, 0);
    h.type(fieldInput("name"), "Ada");
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    const doc = await PDFLib.PDFDocument.load(await h.bytes((await h.runOk()).blob));
    h.equal(doc.getPageCount(), 2, "pages");
    h.equal(doc.getForm().getTextField("name").getText(), "Ada", "the answer, still in a working field");
    h.equal(doc.getForm().getFields().length, 5, "every field came along");
    // Separate PDFs: the form's page keeps its fields too
    h.output("split");
    const zip = await h.unzip((await h.runOk()).blob);
    const first = await PDFLib.PDFDocument.load(zip[Object.keys(zip).sort()[0]]);
    h.equal(first.getForm().getTextField("name").getText(), "Ada", "in the separate PDF");
  });

  test("forms: answers a form can't show get a friendly message, and the window stays open", async (h) => {
    await h.add(await formPdf());
    await openEditorFor(h);
    h.type(fieldInput("name"), "王小明");
    editorDone.click();
    await wait(h, () => editorMessage.textContent !== "", "a message");
    h.ok(editor.open, "the window stays open so you can fix it");
    h.ok(editorMessage.textContent.includes("Text box"), "suggests a Text box instead, got: " + editorMessage.textContent);
    h.ok(!fileInfo.get(selectedFiles[0]).edits, "nothing was saved");
    editor.close();
  });

  // ---------- Turned pages ----------

  test("sign: placing on a page that's turned in the PDF (/Rotate 90)", async (h) => {
    // A portrait page (200 wide, 400 tall) that the PDF itself turns a quarter, so it shows as landscape
    await h.add(await h.pdf("turned.pdf", [{ size: [200, 400], rotate: 90 }]));
    await openEditorFor(h);
    h.ok(editPages[0].view.width > editPages[0].view.height, "the page shows landscape, as it's turned");
    // A red-left, blue-right picture shows which way up it ends up
    mouseClick(addSignatureButton);
    showSigWay("picture");
    const transfer = new DataTransfer();
    transfer.items.add(await h.redBluePicture("rb.png", 200, 100));
    sigFile.files = transfer.files;
    sigFile.dispatchEvent(new Event("change"));
    await wait(h, () => !sigPreview.hidden, "the picture preview");
    document.getElementById("sigUse").click();
    await wait(h, () => placing === "signature", "placing the signature");
    clickPage(0, 0.25, 0.3);
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    const picture = await pngOutput(h);
    const red = await inkIn(h, picture, (r, g, b) => r > 200 && g < 60 && b < 60);
    const blue = await inkIn(h, picture, (r, g, b) => b > 200 && r < 60 && g < 60);
    h.ok(red.count > 100 && blue.count > 100, "both colors are in the picture");
    near(h, (red.left + blue.right) / 2, 0.25, "across");
    near(h, (red.middleY + blue.middleY) / 2, 0.3, "down");
    h.ok(red.middleX < blue.middleX && Math.abs(red.middleY - blue.middleY) < 0.02, "upright: red on the left, blue on the right");
  });

  test("sign: placing on a page you turned with ↻, and turning after signing", async (h) => {
    await h.add(await h.pdf("plain.pdf", [{ size: [200, 400] }]));
    h.clickRowButton(0, "Turn 90° clockwise");
    await openEditorFor(h);
    h.ok(editPages[0].view.width > editPages[0].view.height, "the window shows the page turned, like the result");
    await typeSignature(h, "Ada Lovelace");
    clickPage(0, 0.3, 0.3);
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    let ink = await inkIn(h, await pngOutput(h));
    near(h, ink.middleX, 0.3, "across");
    near(h, ink.middleY, 0.3, "down");
    h.ok(ink.right - ink.left > (ink.bottom - ink.top) * 1.5, "the signature is upright (wider than tall)");

    // Turn it back: the signature turns with the page (it's stuck on the paper)
    for (let i = 0; i < 3; i++) h.clickRowButton(0, "Turn 90° clockwise");
    ink = await inkIn(h, await pngOutput(h));
    h.ok(ink.bottom - ink.top > (ink.right - ink.left) * 1.5, "now it runs up the page (taller than wide)");
    near(h, ink.middleX, 0.3, "across, after turning back");
    near(h, ink.middleY, 0.7, "down, after turning back");
    // In the window it shows turned too, and still moves the way you drag it
    await openEditorFor(h);
    h.equal(editItems[0].turn, 270, "shown turned a quarter to the left");
    editItems[0].element.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", shiftKey: true, bubbles: true }));
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    const moved = await inkIn(h, await pngOutput(h));
    near(h, ink.middleY - moved.middleY, 10 / 400, "moved up 10 points", 0.01);
  });

  // ---------- Every output, the thumbnail, Cancel, Undo ----------

  test("sign: edits show in One PDF, PNG and the row's thumbnail", async (h) => {
    await h.add(await blankPdf(h, "a.pdf"), await blankPdf(h, "b.pdf"));
    await wait(h, () => h.rows()[0].querySelector("img.thumb"), "the first thumbnail");
    const before = h.rows()[0].querySelector("img.thumb").src;
    await openEditorFor(h, 0);
    await drawSignature(h);
    clickPage(0, 0.25, 0.25);
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    // The thumbnail is drawn again, with the signature
    await wait(h, () => h.rows()[0].querySelector("img.thumb").src !== before, "a new thumbnail");
    // (a tiny picture makes the thin lines pale, so any gray counts here)
    const thumb = await inkIn(h, await (await fetch(h.rows()[0].querySelector("img.thumb").src)).blob(), (r) => r < 225);
    h.ok(thumb.count > 5, "the signature is in the thumbnail");
    near(h, thumb.middleX, 0.25, "thumbnail: across", 0.06);
    // One PDF: page 1 is signed, page 2 (the other file) isn't
    const combined = (await h.runOk()).blob;
    h.equal((await h.pdfInfo(combined)).count, 2, "pages in One PDF");
    const ink = await inkIn(h, await drawPdf(combined));
    near(h, ink.middleX, 0.25, "One PDF: across");
    near(h, ink.middleY, 0.25, "One PDF: down");
    // PNG: two pictures, the signed one first
    h.output("png");
    const zip = await h.unzip((await h.runOk()).blob);
    const names = Object.keys(zip).sort();
    h.ok((await inkIn(h, new Blob([zip[names[0]]]))).count > 100, "a.png has the signature");
    h.equal((await inkIn(h, new Blob([zip[names[1]]]))).count, 0, "b.png doesn't");
    // One long picture and Separate PDFs work too
    h.output("long");
    h.ok((await inkIn(h, (await h.runOk()).blob)).count > 100, "the long picture has the signature");
    h.output("split");
    h.equal(Object.keys(await h.unzip((await h.runOk()).blob)).length, 2, "separate PDFs");
  });

  test("sign: Cancel and Escape change nothing; Escape while placing only stops placing", async (h) => {
    await h.add(await formPdf());
    await openEditorFor(h);
    await drawSignature(h);
    clickPage(0, 0.5, 0.5);
    h.type(fieldInput("name"), "Ada");
    // Cancel asks first, because there's work to lose. Saying no keeps the window open...
    const realConfirm = window.confirm;
    window.confirm = () => false;
    document.getElementById("editorCancel").click();
    h.ok(editor.open && editItems.length === 1, "answering no keeps your work");
    // ...and saying yes throws the changes away
    window.confirm = () => true;
    document.getElementById("editorCancel").click();
    window.confirm = realConfirm;
    h.ok(!editor.open, "closed");
    await h.sleep(20); // the window tidies up just after it closes
    h.ok(!fileInfo.get(selectedFiles[0]).edits, "no edits kept");
    h.ok(!h.rows()[0].querySelector(".edits-note"), "no note in the row");
    h.equal(document.activeElement, h.rows()[0].querySelector("button.sign-fill"), "focus goes back to the row's button");

    await openEditorFor(h);
    h.equal(editItems.length, 0, "nothing on the page");
    h.equal(fieldInput("name").value, "", "the answer was forgotten");
    mouseClick(addSignatureButton); // a signature from before is ready to place
    h.equal(placing, "signature", "placing");
    editor.requestClose(); // like pressing Escape
    h.ok(editor.open && placing === null, "Escape stopped placing but the window is still open");
    editor.requestClose();
    h.ok(!editor.open, "a second Escape closes it");
    h.ok(!fileInfo.get(selectedFiles[0]).edits, "still no edits");
  });

  test("sign: Remove and Undo keep a file's signature", async (h) => {
    await h.add(await blankPdf(h));
    await openEditorFor(h);
    await typeSignature(h, "Ada");
    clickPage(0, 0.5, 0.5);
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    h.clickRowButton(0, "Remove");
    undoButton.click();
    h.ok(h.rows()[0].querySelector(".edits-note"), "the note is back");
    h.ok((await inkIn(h, await pngOutput(h))).count > 100, "and so is the signature");
  });

  // ---------- Passwords ----------

  test("sign: a locked PDF can be signed once unlocked, and the result needs no password", async (h) => {
    await h.add(await h.fixture("locked.pdf"));
    h.ok(!h.rows()[0].querySelector("button.sign-fill"), "no Sign / fill in… button while locked");
    await h.unlock(0, "hunter2");
    await openEditorFor(h);
    h.equal(editPages.length, 2, "both pages show");
    await typeSignature(h, "Ada");
    clickPage(1, 0.5, 0.8);
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    const edited = await pdfBytesFor(selectedFiles[0]);
    const doc = await PDFLib.PDFDocument.load(edited); // no password given
    h.equal(doc.getPageCount(), 2, "the edited PDF opens without the password");
    const combined = await h.runOk();
    h.equal((await h.pdfInfo(combined.blob)).count, 2, "One PDF has both pages");
    h.output("png");
    const zip = await h.unzip((await h.runOk()).blob);
    const page2 = zip[Object.keys(zip).sort()[1]];
    const ink = await inkIn(h, new Blob([page2]), (r, g, b) => r < 110 && g < 110 && b < 160);
    h.ok(ink.bottom > 0.75, "the signature is low on page 2");
  });

  test("sign: a copy-protected PDF (no password needed) can be signed", async (h) => {
    await h.add(await h.fixture("copy-protected.pdf"));
    await openEditorFor(h);
    await typeSignature(h, "Ada");
    clickPage(0, 0.5, 0.8);
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).count, 2, "One PDF works");
  });

  // ---------- The single-file version ----------

  test("single file: signing and filling in work when opened from a folder", async (h) => {
    await h.add(await formPdf());
    await openEditorFor(h);
    h.type(fieldInput("name"), "Ada");
    await typeSignature(h, "Ada Lovelace");
    clickPage(0, 0.6, 0.85);
    editorDone.click();
    await wait(h, () => !editor.open, "the window to close");
    const ink = await inkIn(h, await pngOutput(h));
    h.ok(ink.bottom > 0.8, "the signature is in the picture");
    h.ok(ink.top < 0.2, "so is the answer (made permanent when signing)");
  }, { page: "single" });

  test("index.html from a folder: the sign window explains it needs the website or single file", async (h) => {
    await h.add(await blankPdf(h));
    h.rows()[0].querySelector("button.sign-fill").click();
    await wait(h, () => editorHint.classList.contains("warning"), "an explanation");
    h.ok(editorHint.textContent.includes("single-file version"), "explains, got: " + editorHint.textContent);
    h.ok(addSignatureButton.disabled, "the add buttons stay off");
    editor.close();
  }, { page: "indexFile" });
}
