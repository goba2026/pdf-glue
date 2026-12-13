// Tests for the page tools: turning single pages in the page view, and the ways to split PDFs
// ("Split each PDF": one file per page, every few pages, or by page ranges).
if (!window.__extraLoaded_pageTools) {
  window.__extraLoaded_pageTools = true;

  const RED = [255, 0, 0], BLUE = [0, 0, 255], WHITE = [255, 255, 255];

  // ---------- Small helpers just for these tests ----------

  function openView(h, index) {
    h.rows()[index].querySelector("button.choose-pages").click();
    h.ok(pageView.open, "the page view should be open");
  }
  function card(page) { // the card for a page number (counting from 1, like people do)
    return [...pageGrid.children].find((c) => c.querySelector(".page-name").textContent.trim() === "Page " + page);
  }
  function turnButton(page) { return card(page).querySelector(`button[aria-label="Turn page ${page} 90° clockwise"]`); }
  function turn(page, times = 1) {
    for (let i = 0; i < times; i++) turnButton(page).click();
  }
  function turnNote(page) { // what the little note over the picture says, or "" when it's hidden
    const note = card(page).querySelector(".page-turn-note");
    return note.hidden ? "" : note.textContent;
  }
  function sizeText(h, index) { return h.rows()[index].querySelector(".size").textContent; }
  async function waitForThumbnail(h, index) {
    for (let i = 0; i < 200; i++) {
      const thumb = h.rows()[index].querySelector("img.thumb");
      if (thumb) return thumb;
      await h.sleep(50);
    }
    throw new Error("Row " + index + " never got a thumbnail");
  }
  // A 5-page PDF whose pages are 100, 101, 102, 103, 104 points wide, so results show which page is which
  async function fivePages(h) {
    return h.pdf("five.pdf", [0, 1, 2, 3, 4].map((i) => ({ size: [100 + i, 100] })));
  }
  // Pick how "Separate PDFs" splits, like choosing it on the page
  function splitBy(how, value) {
    splitModeSelect.value = how;
    splitModeSelect.dispatchEvent(new Event("change"));
    if (how === "every") {
      splitEvery.value = value;
      splitEvery.dispatchEvent(new Event("input"));
      splitEvery.dispatchEvent(new Event("change"));
    }
    if (how === "ranges") {
      splitRanges.value = value;
      splitRanges.dispatchEvent(new Event("input"));
    }
  }
  // Split, and give back { file name: [page numbers inside, worked out from the widths] }
  async function splitResult(h) {
    const files = await h.unzip((await h.runOk()).blob);
    const pages = {};
    for (const [name, bytes] of Object.entries(files)) {
      pages[name] = (await h.pdfInfo(bytes)).sizes.map(([w]) => w - 99);
    }
    return pages;
  }

  // ---------- Turning single pages ----------

  test("page tools: ↻ turns single pages in the page view, and One PDF gets the turns", async (h) => {
    await h.add(await h.pdf("three.pdf", [{}, {}, {}]));
    openView(h, 0);
    turn(2);
    h.equal(document.activeElement, turnButton(2), "focus stays on the ↻ button (keyboard friendly)");
    turn(3, 2);
    h.equal([turnNote(1), turnNote(2), turnNote(3)], ["", "↻ 90°", "↻ 180°"], "notes over the pictures");
    h.equal(card(2).querySelector(".page-picture img").style.transform, "rotate(90deg)", "page 2's picture is turned");
    h.ok(pageViewSummary.textContent.includes("2 pages turned"), "summary, got: " + pageViewSummary.textContent);
    turn(1, 4); // four quarter turns: back to how it was
    h.equal(turnNote(1), "", "page 1 turned all the way round has no note");
    pageViewDone.click();
    h.equal(fileInfo.get(selectedFiles[0]).pageTurns, { 1: 90, 2: 180 }, "turns stored for the file (pages counted from 0)");
    h.ok(sizeText(h, 0).includes("2 pages turned"), "the row says so, got: " + sizeText(h, 0));
    h.equal(h.pagesBox(0).value, "", "turning doesn't change the Pages box");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).rotations, [0, 90, 180], "turns in the combined PDF");
  });

  test("page tools: page turns add to the row's ↻ and to turns saved in the PDF (One PDF and Separate PDFs)", async (h) => {
    // Page 1 is already saved turned 90° inside the PDF; page 2 isn't
    await h.add(await h.pdf("saved.pdf", [{ rotate: 90, size: [100, 100] }, { size: [101, 100] }]));
    openView(h, 0);
    turn(1);
    pageViewDone.click();
    h.equal((await h.pdfInfo((await h.runOk()).blob)).rotations, [180, 0], "saved 90 + page 90");
    h.clickRowButton(0, "Turn 90° clockwise");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).rotations, [270, 90], "saved 90 + page 90 + row 90, and row 90");
    h.output("split");
    const files = await h.unzip((await h.runOk()).blob);
    h.equal(Object.keys(files), ["saved-page-1.pdf", "saved-page-2.pdf"], "split files");
    h.equal((await h.pdfInfo(files["saved-page-1.pdf"])).rotations, [270], "page 1 on its own");
    h.equal((await h.pdfInfo(files["saved-page-2.pdf"])).rotations, [90], "page 2 on its own");
  });

  test("page tools: PNG pictures follow page turns, the row's ↻ and saved turns", async (h) => {
    // Wide pages with a colored bar along the top: red on page 1, blue on page 2
    await h.add(await h.pdf("bars.pdf", [{ size: [300, 100], color: [1, 0, 0] }, { size: [300, 100], color: [0, 0, 1], rotate: 90 }]));
    openView(h, 0);
    turn(1);
    pageViewDone.click();
    h.output("png");
    let files = await h.unzip((await h.runOk()).blob);
    let page1 = await h.image(files["bars-page-1.png"]);
    let page2 = await h.image(files["bars-page-2.png"]);
    h.ok(page1.height > page1.width, "page 1 turned on its side, got " + page1.width + "×" + page1.height);
    h.color(page1.pixel(0.95, 0.5), RED, "page 1's top bar is on the right");
    h.color(page1.pixel(0.05, 0.5), WHITE, "and not on the left");
    h.ok(page2.height > page2.width, "page 2 keeps its saved turn");
    h.color(page2.pixel(0.95, 0.5), BLUE, "page 2's top bar is on the right (saved turn)");

    h.clickRowButton(0, "Turn 90° clockwise"); // now page 1 is 180°, page 2 is 90 (saved) + 90 = 180°
    files = await h.unzip((await h.runOk()).blob);
    page1 = await h.image(files["bars-page-1.png"]);
    page2 = await h.image(files["bars-page-2.png"]);
    h.ok(page1.width > page1.height, "page 1 upside down is wide again");
    h.color(page1.pixel(0.5, 0.97), RED, "page 1's top bar is at the bottom");
    h.ok(page2.width > page2.height, "page 2 upside down is wide");
    h.color(page2.pixel(0.5, 0.97), BLUE, "page 2's top bar is at the bottom");
  });

  test("page tools: the long picture follows page turns", async (h) => {
    await h.add(await h.pdf("bars.pdf", [{ size: [300, 100], color: [1, 0, 0] }, { size: [300, 100], color: [0, 0, 1] }]));
    openView(h, 0);
    turn(1);
    pageViewDone.click();
    h.output("long");
    longFormatSelect.value = "png";
    longFormatSelect.dispatchEvent(new Event("change"));
    const picture = await h.image((await h.runOk()).blob);
    // Page 1 is now tall and stretched to the full width: its red bar runs down the right side
    h.color(picture.pixel(0.97, 0.4), RED, "page 1's top bar is on the right");
    h.color(picture.pixel(0.03, 0.4), WHITE, "and not on the left");
    // Page 2 (not turned) is the last piece, as wide as the picture and a third as tall: blue bar on top
    const page2Height = picture.width / 3;
    const page2Top = picture.height - page2Height;
    h.color(picture.pixel(0.5, (page2Top + page2Height * 0.05) / picture.height), BLUE, "page 2's bar is at its top");
  });

  test("page tools: Cancel forgets page turns; Done, the row thumbnail and Undo keep them", async (h) => {
    await h.add(await h.pdf("doc.pdf", [{ color: [1, 0, 0] }, {}]));
    await waitForThumbnail(h, 0);
    openView(h, 0);
    turn(1);
    turn(2);
    pageViewCancel.click();
    h.equal(fileInfo.get(selectedFiles[0]).pageTurns, {}, "nothing stored after Cancel");
    h.ok(!sizeText(h, 0).includes("turned"), "the row doesn't mention turns, got: " + sizeText(h, 0));
    h.equal(h.rows()[0].querySelector("img.thumb").style.transform, "rotate(0deg)", "thumbnail not turned");

    openView(h, 0);
    h.equal([turnNote(1), turnNote(2)], ["", ""], "the view starts without the cancelled turns");
    turn(1);
    pageViewDone.click();
    h.equal(h.rows()[0].querySelector("img.thumb").style.transform, "rotate(90deg)", "thumbnail shows page 1's turn");
    h.ok(sizeText(h, 0).includes("1 page turned"), "the row says so, got: " + sizeText(h, 0));
    h.clickRowButton(0, "Turn 90° clockwise");
    h.equal(h.rows()[0].querySelector("img.thumb").style.transform, "rotate(180deg)", "thumbnail adds the row's turn");

    h.clickRowButton(0, "Remove");
    h.equal(h.names(), [], "removed");
    document.getElementById("undoButton").click();
    h.equal(h.names(), ["doc.pdf"], "back after Undo");
    h.ok(sizeText(h, 0).includes("1 page turned"), "the turn came back too, got: " + sizeText(h, 0));
    h.equal((await h.pdfInfo((await h.runOk()).blob)).rotations, [180, 90], "turns in the result after Undo");
    openView(h, 0);
    h.equal([turnNote(1), turnNote(2)], ["↻ 90°", ""], "the view shows the saved turn");
  });

  test("page tools: a page left out keeps its turn, and the leave-out note shows", async (h) => {
    await h.add(await h.pdf("three.pdf", [{}, {}, {}]));
    openView(h, 0);
    turn(2);
    card(2).querySelector("input").click(); // untick page 2
    h.ok(card(2).classList.contains("left-out"), "page 2 is marked left out");
    h.equal(getComputedStyle(card(2).querySelector(".page-left-out-note")).display, "block", "the Left out note shows");
    h.equal(getComputedStyle(card(1).querySelector(".page-left-out-note")).display, "none", "used pages have no note");
    pageViewDone.click();
    h.equal(h.pagesBox(0).value, "1, 3", "Pages box");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).rotations, [0, 0], "the left-out page isn't in the result");
  });

  // ---------- Splitting ----------

  test("page tools: Split each PDF shows only for Separate PDFs, with the right box for each choice", async (h) => {
    h.output("pdf");
    h.ok(splitModeRow.hidden, "hidden for One PDF");
    h.output("split");
    h.ok(!splitModeRow.hidden, "shown for Separate PDFs");
    h.equal(splitModeSelect.value, "pages", "One file per page is the normal choice");
    h.ok(splitEveryRow.hidden && splitRangesRow.hidden, "no extra boxes for One file per page");
    splitBy("every", "2");
    h.ok(!splitEveryRow.hidden && splitRangesRow.hidden, "the number box for Every few pages");
    splitBy("ranges", "");
    h.ok(splitEveryRow.hidden && !splitRangesRow.hidden, "the ranges box for By page ranges");
    h.ok(splitHint.textContent.includes("original page numbers"), "the hint says which page numbers, got: " + splitHint.textContent);
    h.output("png");
    h.ok(splitModeRow.hidden, "hidden for PNG");
  });

  test("page tools: split every N pages, after the Pages box; pictures stay one PDF each", async (h) => {
    await h.add(await fivePages(h), await h.redBluePicture("photo.png", 40, 20));
    h.output("split");
    splitBy("every", "2");
    h.equal(await splitResult(h), {
      "five-pages-1-2.pdf": [1, 2], "five-pages-3-4.pdf": [3, 4], "five-page-5.pdf": [5], "photo.pdf": [693],
    }, "files and their pages (photo.pdf is one sideways Letter page)");
    h.type(h.pagesBox(0), "5, 1-3");
    h.equal(await splitResult(h), {
      "five-pages-5,1.pdf": [5, 1], "five-pages-2-3.pdf": [2, 3], "photo.pdf": [693],
    }, "groups of 2 of the chosen pages, in their order");
    splitBy("every", "10");
    h.equal(Object.keys(await splitResult(h)), ["five-pages-5,1-3.pdf", "photo.pdf"], "one group when N is big");
  });

  test("page tools: split by ranges uses the original page numbers and the Pages box", async (h) => {
    await h.add(await fivePages(h));
    h.output("split");
    splitBy("ranges", "1-2, 3-");
    h.equal(await splitResult(h), { "five-pages-1-2.pdf": [1, 2], "five-pages-3-5.pdf": [3, 4, 5] }, "two ranges");
    splitBy("ranges", "4, 1-3, 2-3");
    h.equal(await splitResult(h), {
      "five-page-4.pdf": [4], "five-pages-1-3.pdf": [1, 2, 3], "five-pages-2-3.pdf": [2, 3],
    }, "ranges in any order, and pages may be used twice");
    h.type(h.pagesBox(0), "1, 3-5"); // page 2 left out
    splitBy("ranges", "1-2, 3-4, 5");
    h.equal(await splitResult(h), {
      "five-page-1.pdf": [1], "five-pages-3-4.pdf": [3, 4], "five-page-5.pdf": [5],
    }, "the left-out page 2 isn't used");
    splitBy("pages");
    h.equal(Object.keys(await splitResult(h)), ["five-page-1.pdf", "five-page-3.pdf", "five-page-4.pdf", "five-page-5.pdf"],
      "One file per page still works as before");
  });

  test("page tools: split file names get a 0 in front for long PDFs so they sort nicely", async (h) => {
    await h.add(await h.pdf("long.pdf", [...Array(12)].map(() => ({}))));
    h.output("split");
    splitBy("ranges", "1-9, 10-");
    h.equal(Object.keys(await splitResult(h)), ["long-pages-01-09.pdf", "long-pages-10-12.pdf"], "file names");
  });

  test("page tools: bad split choices are refused with a clear message", async (h) => {
    await h.add(await fivePages(h));
    h.output("split");
    const refused = async (what, expectedText) => {
      const result = await h.run();
      h.ok(result.isError && result.message.includes(expectedText),
        what + ": should explain (with \"" + expectedText + "\"), got: " + result.message);
      h.equal(result.downloads.length, 0, what + ": nothing should download");
    };
    splitBy("ranges", "");
    await refused("empty ranges", "Type the page ranges");
    splitBy("ranges", "1-2, abc");
    h.ok(splitRanges.classList.contains("invalid"), "the ranges box turns red for abc");
    await refused("abc", '"abc" isn\'t a page or range');
    splitBy("ranges", "1-2, 4-9");
    h.ok(splitRanges.classList.contains("invalid"), "4-9 doesn't fit a 5-page PDF, so the box turns red straight away");
    await refused("4-9 of 5 pages", "five.pdf: In the Ranges box, \"4-9\" doesn't fit this PDF, which has 5 pages.");
    splitBy("ranges", "3-1");
    await refused("backwards range", '"3-1" isn\'t a page or range');
    h.type(h.pagesBox(0), "4-5");
    splitBy("ranges", "1-2");
    await refused("no chosen pages in the ranges", "None of the pages chosen");
    splitBy("every", "0");
    await refused("every 0 pages", "whole number");
    splitBy("every", "1.5");
    await refused("every 1.5 pages", "whole number");
  });

  test("page tools: the split choice and N are remembered, the ranges are not", async (h) => {
    h.output("split");
    splitBy("every", "3");
    splitRanges.value = "1-2";
    splitRanges.dispatchEvent(new Event("input"));
    const saved = JSON.parse(localStorage.getItem("pdfGlueSettings"));
    h.equal([saved.splitModeSelect, saved.splitEvery], ["every", "3"], "stored");
    h.ok(!("splitRanges" in saved), "the ranges aren't stored");
    h.ok(!JSON.stringify(saved).includes("1-2"), "the ranges text isn't anywhere in storage");
  });

  // ---------- The single-file version ----------

  test("single file: page turns and split by ranges work", async (h) => {
    await h.add(await fivePages(h));
    openView(h, 0);
    turn(3);
    pageViewDone.click();
    h.output("split");
    splitBy("ranges", "1-2, 3-");
    const files = await h.unzip((await h.runOk()).blob);
    h.equal(Object.keys(files), ["five-pages-1-2.pdf", "five-pages-3-5.pdf"], "file names");
    h.equal((await h.pdfInfo(files["five-pages-3-5.pdf"])).rotations, [90, 0, 0], "page 3 turned");
  }, { page: "single" });
}
