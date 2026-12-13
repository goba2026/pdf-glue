// Regression tests for the usability audit. Each test gets a fresh app.
if (!window.__extraLoaded_auditFixes) {
  window.__extraLoaded_auditFixes = true;

  const byId = (id) => document.getElementById(id);
  const tile = (value) => document.querySelector(`.tile[data-value="${value}"]`);
  function choose(control, value) {
    if (control.type === "checkbox") control.checked = value;
    else control.value = value;
    control.dispatchEvent(new Event("change"));
  }
  async function edit(h) {
    h.rows()[0].querySelector(".sign-fill").click();
    await h.waitFor(() => editor.open && !editorDone.disabled && editPages[0]?.box, "the signing editor");
  }
  async function signature(h) {
    addSignatureButton.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true }));
    await h.waitFor(() => signaturePad.open, "the signature pad");
    showSigWay("type");
    h.type(sigName, "Ada Lovelace");
    byId("sigUse").click();
    await h.waitFor(() => placing === "signature", "a signature ready to place");
  }
  async function done(h) {
    editorDone.click();
    await h.waitFor(() => !editor.open, "the editor to close");
  }
  async function preview(h) {
    h.usePreview();
    const result = await h.run();
    h.ok(!result.isError && !resultPanel.hidden, "expected a preview: " + result.message);
  }
  function stale(h) {
    h.ok(resultPanel.hidden && !currentResult, "the old result was released");
    h.ok(status.textContent.includes("Your files or settings changed. Create the result again."), "next step: " + status.textContent);
    const count = h.downloads.length;
    resultDownload.click();
    h.equal(h.downloads.length, count, "old download no longer works");
  }

  test("audit 1: signing is discoverable and the action describes the actual PDF", async (h) => {
    h.equal(tile("pdf").querySelector(".tile-title").textContent, "Make one PDF", "first tool");
    h.ok(tile("pdf").textContent.includes("sign and fill in a PDF"), "signing description");
    h.ok(document.querySelector(".sign-tip").compareDocumentPosition(dropzone) & Node.DOCUMENT_POSITION_FOLLOWING, "tip before picker");
    await h.add(await h.pdf("letter.pdf", [{}]));
    h.equal(combineButton.textContent, "Create PDF", "one PDF");
    await edit(h);
    await signature(h);
    placeItem("signature", 0, 200, 200);
    await done(h);
    h.equal(combineButton.textContent, "Create signed PDF", "signed PDF");
    h.equal(status.textContent, "Changes applied. Create your PDF to download it.", "download still needed");
    await h.add(await h.pdf("second.pdf", [{}]));
    h.equal(combineButton.textContent, "Combine into one PDF", "multiple files");
  });

  test("audit 2 and 12: a 360px workspace folds its tools and fits enlarged text", async (h) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:360px;height:740px;border:0";
    frame.src = location.href.split("?")[0];
    const ready = new Promise((resolve) => { frame.onload = resolve; });
    document.body.append(frame);
    await ready;
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    const pick = doc.querySelector(".pick-files");
    h.ok(pick.getBoundingClientRect().top < doc.getElementById("formats").getBoundingClientRect().top, "choose before formats");
    const transfer = new DataTransfer();
    transfer.items.add(await h.pdf("a-very-long-document-name-for-a-phone.pdf", [{}, {}]));
    doc.dispatchEvent(new win.DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    await h.waitFor(() => doc.querySelector("input.pages"), "phone file row");
    const change = doc.getElementById("changeTool");
    h.ok(change.offsetWidth && !doc.getElementById("taskTiles").offsetWidth, "compact row");
    change.click();
    h.equal([...doc.querySelectorAll(".tile")].filter((t) => t.offsetWidth).length, 5, "five choices");
    doc.querySelector('.tile[data-value="jpg"]').click();
    h.ok(doc.getElementById("currentTool").textContent.includes("JPG"), "compact choice updated");
    h.ok(!doc.getElementById("taskTiles").offsetWidth, "folded after picking");
    doc.documentElement.style.fontSize = "22px";
    doc.querySelector("input.pages").focus();
    h.ok(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth, "no sideways scrolling");
    h.ok(change.offsetHeight >= 44 && doc.getElementById("combineButton").offsetHeight >= 44, "touch targets");
    frame.remove();
  });

  test("audit 3: Done never discards a pending signature, text or date", async (h) => {
    await h.add(await h.pdf("letter.pdf", [{}]));
    await edit(h);
    await signature(h);
    for (const kind of ["signature", "text", "date"]) {
      if (kind === "text") { addTextButton.click(); h.type(itemText, "Do not lose me"); }
      if (kind === "date") addDateButton.click();
      editorDone.click();
      h.ok(editor.open && placing === kind && !byId("cancelPlacement").hidden, "still placing " + kind);
      h.ok(editorMessage.textContent.includes("place"), "explains placement");
      if (kind === "text") h.equal(itemText.value, "Do not lose me", "text retained");
      byId("cancelPlacement").click();
      h.ok(!placing && !editItems.length, "explicitly cancelled");
    }
    await done(h);
  });

  test("audit 4: a broken file blocks the entire batch and has a visible remedy", async (h) => {
    await h.add(await h.pdf("good.pdf", [{}]), new File(["not a PDF"], "broken.pdf", { type: "application/pdf" }));
    h.ok(combineButton.disabled && status.classList.contains("error"), "blocked before processing");
    h.ok(status.textContent.includes("broken.pdf") && status.textContent.includes("Remove"), "named remedy");
    byId("fixProblem").click();
    h.equal(document.activeElement.getAttribute("aria-label"), "Remove", "bad row in reach");
    await combineToPdf();
    h.equal(h.downloads.length, 0, "no partial download");
    h.clickRowButton(1, "Remove");
    h.ok(!combineButton.disabled, "ready once corrected");
    await h.runOk();
  });

  test("audit 4: an early click waits; redraw, undo and another click cannot alter a job", async (h) => {
    const a = await h.pdf("a.pdf", [{}]);
    const b = await h.pdf("b.pdf", [{}]);
    await h.add(b);
    h.clickRowButton(0, "Remove");
    let release;
    const wait = new Promise((resolve) => { release = resolve; });
    const read = a.arrayBuffer.bind(a);
    a.arrayBuffer = async () => { await wait; return read(); };
    addFiles([a]);
    combineButton.click();
    showList();
    h.ok(jobRunning && combineButton.disabled && outputName.disabled, "busy across redraw");
    combineButton.click();
    undoRemove();
    addFiles([b]);
    clearButton.click();
    h.equal(h.names(), ["a.pdf"], "list frozen");
    release();
    await h.waitFor(() => !jobRunning, "job to finish");
    h.equal(h.downloads.length, 1, "only one download");
    h.ok(!outputName.disabled && !combineButton.disabled, "ready again");
  });

  test("audit 4 and 6: locked inputs need unlocking and their protection does not carry over", async (h) => {
    const source = await h.pdf("private.pdf", [{}]);
    const locked = await lockPdf(await h.bytes(source), "test-password");
    await h.add(new File([locked], "private.pdf", { type: "application/pdf" }));
    h.ok(combineButton.disabled && status.textContent.includes("private.pdf"), "locked file named");
    await h.unlock(0, "wrong");
    h.ok(combineButton.disabled && status.textContent.includes("wrong"), "wrong password still blocks");
    await h.unlock(0, "test-password");
    h.ok(!combineButton.disabled && !byId("protectionNote").hidden, "warning before creating");
    byId("openLock").click();
    h.ok(pdfOptions.open && document.activeElement === lockCheckbox, "link opens the lock choice");
    choose(lockCheckbox, true);
    h.type(lockPasswordBox, "new-password");
    h.ok(byId("protectionNote").hidden, "protected result");
    h.output("png");
    h.ok(!byId("protectionNote").hidden && byId("protectionText").textContent.includes("pictures"), "picture warning");
  });

  test("audit 5: redraws and unchanged controls preserve the preview; real changes close it", async (h) => {
    await h.add(await h.pdf("z.pdf", [{}, {}]));
    await preview(h);
    showList();
    pdfOptions.open = true;
    h.type(outputName, outputName.value);
    h.rows()[0].querySelector(".choose-pages").click();
    pageViewDone.click();
    h.ok(!resultPanel.hidden, "no change on redraw, disclosure or unchanged pages");
    h.type(outputName, "renamed"); stale(h);
    await preview(h);
    h.type(h.pagesBox(0), "2"); stale(h);
    await preview(h);
    h.clickRowButton(0, "Turn 90° clockwise"); stale(h);
    await preview(h);
    choose(pageNumbersSelect, "center"); stale(h);
    await preview(h);
    await h.add(await h.pdf("a.pdf", [{}])); stale(h);
    await preview(h);
    sortButton.click(); stale(h);
    await preview(h);
    h.clickRowButton(0, "Remove"); stale(h);
    await preview(h);
    h.output("jpg"); stale(h);
  });

  test("audit 5: applying edits or an individual page turn invalidates a preview", async (h) => {
    await h.add(await h.pdf("doc.pdf", [{}, {}]));
    await preview(h);
    await edit(h);
    await done(h);
    h.ok(!resultPanel.hidden, "untouched editor keeps preview");
    await edit(h);
    addTextButton.click(); h.type(itemText, "Approved"); placeItem("text", 0, 60, 60);
    await done(h); stale(h);
    await preview(h);
    h.rows()[0].querySelector(".choose-pages").click();
    turnPage(1); pageViewDone.click(); stale(h);
  });

  test("audit 7: show only useful settings without forgetting hidden values", async (h) => {
    choose(pageSizeSelect, "a4");
    await h.add(await h.pdf("one.pdf", [{}]));
    h.ok(pageSizeRow.hidden && sortButton.hidden, "PDF-only and one row");
    await h.add(await h.redBluePicture("photo.png", 40, 20));
    h.ok(!pageSizeRow.hidden && !sortButton.hidden, "mixed batch");
    h.equal(pageSizeSelect.value, "a4", "size kept");
    h.output("jpg");
    h.ok(!sharpnessRow.hidden, "PDF will be converted");
    h.clickRowButton(0, "Remove");
    h.ok(sharpnessRow.hidden && sortButton.hidden, "picture only");
    h.output("split");
    h.ok(splitModeRow.hidden && !pageSizeRow.hidden, "pictures do not need split choices");
  });

  test("audit 8: Strong is never restored, and reset clears output choices only", async (h) => {
    choose(compressSelect, "strong");
    choose(pageNumbersSelect, "right");
    h.ok(pdfOptionsSummary.textContent.includes("Strong: pages become pictures"), "honest summary");
    h.ok(compressHint.textContent.includes("fillable"), "form warning");
    h.ok(JSON.parse(localStorage.getItem(SETTINGS_KEY)).compressSelect !== "strong", "Strong not saved");
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ compressSelect: "strong", pageSizeSelect: "a4" }));
    restoreSettings();
    h.equal(compressSelect.value, "off", "old Strong preference ignored");
    h.equal(pageSizeSelect.value, "a4", "safe choice restored");
    await h.add(await h.pdf("one.pdf", [{}]));
    h.type(outputName, "private-name");
    h.type(watermarkBox, "DRAFT");
    choose(lockCheckbox, true); h.type(lockPasswordBox, "secret"); lockShowButton.click();
    choose(qualityRange, "68"); choose(bookmarksCheckbox, false);
    h.type(splitRanges, "1");
    byId("resetOutputSettings").click();
    h.equal(localStorage.getItem(SETTINGS_KEY), null, "preferences forgotten");
    h.equal([outputFormat.value, pageSizeSelect.value, pageNumbersSelect.value, qualityRange.value, qualityValue.textContent], ["pdf", "letter", "off", "92", "92%"], "initial choices");
    h.equal([outputName.value, watermarkBox.value, splitRanges.value, lockPasswordBox.value, lockPasswordBox.type], ["combined", "", "", "", "password"], "private fields cleared");
    h.ok(!skipPreview.checked && !lockCheckbox.checked && bookmarksCheckbox.checked, "checkbox defaults");
    h.equal(h.names(), ["one.pdf"], "document kept");
  });

  test("audit 9: Cancel, Escape and Start over protect changes but not untouched sessions", async (h) => {
    await h.add(await h.pdf("letter.pdf", [{}]));
    const original = window.confirm;
    let prompts = 0;
    window.confirm = () => { prompts++; return false; };
    try {
      await edit(h);
      byId("editorCancel").click();
      h.ok(!editor.open && prompts === 0, "untouched editor closes directly");
      await edit(h);
      addTextButton.click(); h.type(itemText, "Keep this"); placeItem("text", 0, 80, 80);
      byId("editorClear").click();
      byId("editorCancel").click();
      editor.dispatchEvent(new Event("cancel", { cancelable: true }));
      h.ok(editor.open && editItems.length === 1 && prompts === 3, "all three actions protected");
      window.confirm = () => true;
      byId("editorClear").click();
      h.equal(editItems.length, 0, "confirmed reset");
      await done(h);
    } finally { window.confirm = original; }
  });

  test("audit 9: signing a form says the answers will be made permanent, and unticking keeps them editable", async (h) => {
    const doc = await PDFLib.PDFDocument.create();
    const page = doc.addPage([400, 400]);
    doc.getForm().createTextField("Name").addToPage(page, { x: 20, y: 300, width: 160, height: 30 });
    await h.add(new File([await doc.save()], "form.pdf", { type: "application/pdf" }));
    await edit(h);
    h.type(editFields[0].inputs[0], "Ada");
    await signature(h); placeItem("signature", 0, 200, 200);
    h.ok(flattenBox.checked, "signing ticks the permanent box");
    h.ok(editorMessage.textContent.includes("made permanent") && editorMessage.classList.contains("warning"), "and says so: " + editorMessage.textContent);
    flattenBox.click(); // you choose to keep them editable
    await done(h);
    const output = await PDFLib.PDFDocument.load(await h.bytes((await h.runOk()).blob));
    h.equal(output.getForm().getTextField("Name").getText(), "Ada", "answer still editable");
  });

  test("audit 10: page errors are visible, relevant and clear when corrected", async (h) => {
    await h.add(await h.pdf("three.pdf", [{}, {}, {}]));
    let box = h.pagesBox(0);
    box.focus();
    const help = byId(box.getAttribute("aria-describedby"));
    h.ok(help.textContent.includes("1, 3") && help.getClientRects().length, "example on focus");
    h.type(box, "4");
    h.ok(help.textContent.includes("3 pages") && box.getAttribute("aria-invalid") === "true", "actual reason");
    h.type(box, "1, 3");
    h.ok(!box.classList.contains("invalid") && !help.classList.contains("wrong"), "corrected");
    h.output("split"); choose(splitModeSelect, "ranges");
    h.ok(h.rows()[0].textContent.includes("Pages to include"), "two different choices");
    h.type(splitRanges, "1-5");
    h.ok(byId("splitError").textContent.includes("three.pdf"), "actual PDF checked");
    h.type(splitRanges, "1, 3");
    h.equal(byId("splitError").textContent, "", "split error cleared");
  });

  test("audit 11: single JPG, PNG and PDF use Save as; multiple results keep ZIP member names", async (h) => {
    h.output("jpg");
    h.equal(outputExtension.textContent, "", "no promised extension yet");
    await h.add(await h.pdf("report.pdf", [{ size: [80, 90] }, { size: [80, 90] }]));
    h.ok(outputHint.textContent.includes("2 JPG pictures"), "ZIP contents");
    h.equal(document.querySelector('label[for="outputName"]').textContent, "ZIP file name", "ZIP label");
    h.type(outputName, "my-copy");
    const zip = await h.runOk();
    h.equal(zip.name, "my-copy.zip", "ZIP name");
    h.equal(Object.keys(await h.unzip(zip.blob)).sort(), ["report-page-1.jpg", "report-page-2.jpg"], "automatic member names");
    h.type(h.pagesBox(0), "2");
    for (const mode of ["jpg", "png", "split"]) {
      h.output(mode);
      const ending = mode === "split" ? ".pdf" : "." + mode;
      h.equal(outputExtension.textContent, ending, "actual single extension");
      h.equal((await h.runOk()).name, "my-copy" + ending, "typed name used");
    }
    h.type(h.pagesBox(0), "");
    choose(splitModeSelect, "every");
    h.equal(outputExtension.textContent, ".pdf", "one group of two");
    choose(splitModeSelect, "ranges"); h.type(splitRanges, "1, 2");
    h.equal(outputExtension.textContent, ".zip", "two range groups");
    h.type(splitRanges, "1-2");
    await preview(h);
    h.equal(resultName.textContent, "my-copy.pdf", "preview name matches");
  });

  test("audit 13: first scan respects the selected output and explains missing corners", async (h) => {
    tile("png").click();
    const photo = await h.picture("paper.png", 120, 160, (c, w, height) => { c.fillStyle = "white"; c.fillRect(0, 0, w, height); });
    scanPhotos([photo]);
    await h.waitFor(() => scanEditor.dataset.step === "corners", "scan corners");
    h.ok(scanHint.textContent.includes("darker surface"), "preparation tip");
    scanWholeButton.click(); scanNextButton.click(); scanDoneButton.click();
    await h.waitFor(() => !scanEditor.open && selectedFiles.length === 1, "finished scan");
    await h.settle();
    h.equal(outputFormat.value, "png", "tool kept");
    h.ok(status.textContent.includes("Convert to PNG"), "correct next action");
    h.ok((await h.runOk()).name.endsWith(".png"), "actual PNG");
  });

  test("audit 14: individual turns and exclusions agree with the signed output", async (h) => {
    await h.add(await h.pdf("turned.pdf", [{ size: [300, 400] }, { size: [300, 400], rotate: 90 }]));
    h.clickRowButton(0, "Turn 90° clockwise");
    h.rows()[0].querySelector(".choose-pages").click();
    viewCards[0].querySelector("input").click(); turnPage(1); pageViewDone.click();
    await edit(h);
    h.equal(editPages[1].view.rotation, 270, "original + file + page turn");
    h.ok(editPages[0].box.classList.contains("left-out") && editorPages.textContent.includes("Left out"), "left-out page marked");
    await signature(h); placeItem("signature", 0, 100, 100);
    const original = window.confirm;
    let warned = false;
    window.confirm = () => { warned = true; return false; };
    try { editorDone.click(); } finally { window.confirm = original; }
    h.ok(warned && editor.open, "warn before accepting excluded edits");
    removeItem(editItems[0]);
    startPlacing("signature", false); placeItem("signature", 1, 110, 75);
    await done(h);
    const result = await h.runOk();
    h.equal((await h.pdfInfo(result.blob)).rotations, [270], "only the chosen turned page");
    const reader = await loadPdfJs();
    const loading = reader.getDocument({ data: await h.bytes(result.blob), BinaryDataFactory: HelperFiles, useWorkerFetch: false, verbosity: 0 });
    try {
      const page = await (await loading.promise).getPage(1);
      const canvas = await drawPdfPage(page, page.rotate, 1);
      const picture = await h.image(await new Promise((resolve) => canvas.toBlob(resolve)));
      h.ok(picture.darkPixels(0.05, 0.10, 0.45, 0.30) > 20, "signature at the selected screen position");
    } finally { await loading.destroy(); }
    h.type(h.pagesBox(0), "1");
    h.equal(combineButton.textContent, "Create PDF", "no misleading signed label");
    await edit(h);
    h.ok(editPages[1].box.classList.contains("left-out") && editItems.length === 1, "edit retained after reselecting");
    byId("editorCancel").click();
  });

  test("audit 15: row actions retain focus, announce moves, and Ctrl+Z undoes sorting", async (h) => {
    await h.add(await h.pdf("c.pdf", [{}]), await h.pdf("b.pdf", [{}]), await h.pdf("a.pdf", [{}]));
    const action = (i, name) => h.rows()[i].querySelector(`button[aria-label="${name}"]`);
    // Focus and click are the browser's result of Tab then Enter on a native button.
    action(0, "Move down").focus(); document.activeElement.click();
    h.ok(document.activeElement === action(1, "Move down"), "focus follows file");
    h.ok(byId("listNews").textContent.includes("position 2 of 3"), "position announced");
    action(1, "Turn 90° clockwise").focus(); document.activeElement.click(); showList();
    h.ok(document.activeElement === action(1, "Turn 90° clockwise"), "turn focus survives redraw");
    const before = h.names();
    sortButton.focus(); sortButton.click();
    h.equal(h.names(), ["a.pdf", "b.pdf", "c.pdf"], "sorted");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    h.equal(h.names(), before, "keyboard undo restores order");
    h.equal(fileInfo.get(selectedFiles[1]).rotation, 90, "turn preserved");
    action(1, "Remove").focus(); document.activeElement.click();
    h.ok(h.rows()[1].contains(document.activeElement), "focus moves to neighbor");
    h.clickRowButton(1, "Remove"); h.clickRowButton(0, "Remove");
    h.ok(document.activeElement === dropzone, "back to picker");
  });
}
