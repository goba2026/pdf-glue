// Tests for PDF thumbnails in the list and the page view (js/pages.js)
if (!window.__extraLoaded_pagesView) {
  window.__extraLoaded_pagesView = true;

  // ---------- Small helpers just for these tests ----------

  // Wait until a row shows a picture (an <img>) instead of the "PDF" box
  async function waitForThumbnail(h, index) {
    for (let i = 0; i < 200; i++) {
      const thumb = h.rows()[index].querySelector("img.thumb");
      if (thumb) return thumb;
      await h.sleep(50);
    }
    throw new Error("Row " + index + " never got a thumbnail");
  }
  // Open the page view from a row's "Choose pages…" button
  function openView(h, index) {
    const button = h.rows()[index].querySelector("button.choose-pages");
    h.ok(button, "row " + index + " has no Choose pages… button");
    button.click();
    h.ok(pageView.open, "the page view should be open");
  }
  // The page numbers in the view, in order; unticked ones are shown in brackets, like "(4)"
  function viewPages() {
    return [...pageGrid.children].map((card) => {
      const number = card.querySelector(".page-name").textContent.trim().replace("Page ", "");
      return card.querySelector("input").checked ? number : "(" + number + ")";
    });
  }
  function card(page) { // the card for a page number (counting from 1, like people do)
    return [...pageGrid.children].find((c) => c.querySelector(".page-name").textContent.trim() === "Page " + page);
  }
  function untick(page) { card(page).querySelector("input").click(); }
  function arrow(page, label) { card(page).querySelector(`button[aria-label="Move page ${page} ${label}"]`).click(); }
  // Wait until every page in the view has its picture
  async function waitForPagePictures(h) {
    for (let i = 0; i < 200; i++) {
      if ([...pageGrid.querySelectorAll("img")].every((img) => !img.hidden)) return;
      await h.sleep(50);
    }
    throw new Error("The page pictures were never drawn");
  }
  // A 5-page PDF whose pages are 100, 101, 102, 103, 104 points wide, so results show which page is which
  async function fivePages(h) {
    return h.pdf("five.pdf", [0, 1, 2, 3, 4].map((i) => ({ size: [100 + i, 100] })));
  }
  const widths = async (h) => (await h.pdfInfo((await h.runOk()).blob)).sizes.map(([w]) => w - 99); // page numbers

  // ---------- Thumbnails in the list ----------

  test("pages view: PDF rows get a picture of page 1, which turns with ↻", async (h) => {
    await h.add(await h.pdf("red.pdf", [{ color: [1, 0, 0] }, { color: [0, 0, 1] }]));
    const thumb = await waitForThumbnail(h, 0);
    const picture = await h.image(await (await fetch(thumb.src)).blob());
    h.ok(Math.max(picture.width, picture.height) <= 88, "the thumbnail should be small, got " + picture.width + "×" + picture.height);
    h.color(picture.pixel(0.5, 0.03), [255, 0, 0], "the red bar at the top of page 1");
    h.color(picture.pixel(0.5, 0.6), [255, 255, 255], "the white page");
    h.clickRowButton(0, "Turn 90° clockwise");
    h.equal(h.rows()[0].querySelector("img.thumb").style.transform, "rotate(90deg)", "turn shown on the thumbnail");
  });

  test("pages view: a locked PDF keeps the PDF box until it's unlocked", async (h) => {
    await h.add(await h.fixture("locked.pdf"));
    await h.sleep(300);
    h.equal(h.rows()[0].querySelector(".thumb").textContent, "PDF", "the plain PDF box");
    h.ok(!h.rows()[0].querySelector("button.choose-pages"), "no Choose pages… button while locked");
    await h.unlock(0, "hunter2");
    await waitForThumbnail(h, 0);
    openView(h, 0);
    h.equal(viewPages(), ["1", "2"], "pages in the view");
    await waitForPagePictures(h);
    untick(1);
    pageViewDone.click();
    h.equal(h.pagesBox(0).value, "2", "Pages box after Done");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).count, 1, "pages in the result");
  });

  // ---------- The page view ----------

  test("pages view: untick and reorder pages, then Done writes the Pages box", async (h) => {
    await h.add(await fivePages(h));
    openView(h, 0);
    h.equal(viewPages(), ["1", "2", "3", "4", "5"], "all pages at first");
    h.equal(document.activeElement, card(1).querySelector("input"), "focus starts on the first page");
    untick(2);
    arrow(5, "earlier");
    arrow(5, "earlier");           // 1, (2), 5, 3, 4
    arrow(1, "later");             // (2), 1, 5, 3, 4
    h.equal(viewPages(), ["(2)", "1", "5", "3", "4"], "after unticking and moving");
    h.equal(document.activeElement.getAttribute("aria-label"), "Move page 1 later", "focus stays on the arrow");
    h.ok(pageViewSummary.textContent.includes("4 of 5"), "summary, got: " + pageViewSummary.textContent);
    pageViewDone.click();
    h.ok(!pageView.open, "Done closes the view");
    h.equal(h.pagesBox(0).value, "1, 5, 3-4", "Pages box");
    h.equal(await widths(h), [1, 5, 3, 4], "pages in the combined PDF");
    h.output("split");
    const names = Object.keys(await h.unzip((await h.runOk()).blob));
    h.equal(names, ["five-page-1.pdf", "five-page-5.pdf", "five-page-3.pdf", "five-page-4.pdf"], "split files");
  });

  test("pages view: drag and drop moves a page", async (h) => {
    await h.add(await fivePages(h));
    openView(h, 0);
    const drag = (from, to) => {
      const transfer = new DataTransfer();
      card(from).dispatchEvent(new DragEvent("dragstart", { dataTransfer: transfer, bubbles: true }));
      card(to).dispatchEvent(new DragEvent("dragover", { dataTransfer: transfer, bubbles: true, cancelable: true }));
      card(to).dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
      card(from).dispatchEvent(new DragEvent("dragend", { dataTransfer: transfer, bubbles: true }));
    };
    drag(4, 1); // earlier: goes before page 1
    h.equal(viewPages(), ["4", "1", "2", "3", "5"], "after dragging page 4 onto page 1");
    drag(1, 3); // later: goes after page 3
    h.equal(viewPages(), ["4", "2", "3", "1", "5"], "after dragging page 1 onto page 3");
    pageViewDone.click();
    h.equal(h.pagesBox(0).value, "4, 2-3, 1, 5", "Pages box");
    h.equal(await widths(h), [4, 2, 3, 1, 5], "pages in the combined PDF");
  });

  test("pages view: opens with the Pages box choice; Cancel and Escape change nothing", async (h) => {
    await h.add(await fivePages(h));
    h.type(h.pagesBox(0), "3, 1-2, 5");
    openView(h, 0);
    h.equal(viewPages(), ["3", "(4)", "1", "2", "5"], "the box's pages, with page 4 unticked after page 3");
    untick(1);
    arrow(5, "earlier");
    pageViewCancel.click();
    h.ok(!pageView.open, "Cancel closes the view");
    h.equal(h.pagesBox(0).value, "3, 1-2, 5", "Pages box after Cancel");
    await h.sleep(50); // the browser tidies up just after closing
    h.equal(pageGrid.children.length, 0, "the view is emptied when closed");

    openView(h, 0);
    h.equal(viewPages(), ["3", "(4)", "1", "2", "5"], "the same again after Cancel");
    untick(3);
    pageView.requestClose ? pageView.requestClose() : pageView.close(); // what pressing Escape does
    await h.sleep(50);
    h.ok(!pageView.open, "Escape closes the view");
    h.equal(h.pagesBox(0).value, "3, 1-2, 5", "Pages box after Escape");
    h.equal(document.activeElement, h.rows()[0].querySelector("button.choose-pages"), "focus goes back to the button");
  });

  test("pages view: Use all, in order; nothing ticked isn't allowed; all pages in order empties the box", async (h) => {
    await h.add(await h.pdf("three.pdf", [{}, {}, {}]));
    h.type(h.pagesBox(0), "3, 1");
    openView(h, 0);
    for (const page of [1, 3]) untick(page);
    pageViewDone.click();
    h.ok(pageView.open, "the view stays open with nothing ticked");
    h.ok(pageViewSummary.classList.contains("error") && pageViewSummary.textContent.includes("Tick at least one"),
      "should explain, got: " + pageViewSummary.textContent);
    pageViewReset.click();
    h.equal(viewPages(), ["1", "2", "3"], "after Use all, in order");
    pageViewDone.click();
    h.equal(h.pagesBox(0).value, "", "an empty Pages box means all pages");
  });

  test("pages view: a Pages box that doesn't make sense starts with every page and says so", async (h) => {
    await h.add(await h.pdf("three.pdf", [{}, {}, {}]));
    h.type(h.pagesBox(0), "9");
    openView(h, 0);
    h.equal(viewPages(), ["1", "2", "3"], "every page");
    h.ok(!pageViewWarning.hidden && pageViewWarning.textContent.includes("didn't make sense"), "should explain");
    pageViewCancel.click();
    h.type(h.pagesBox(0), "2, 2");
    openView(h, 0);
    h.ok(pageViewWarning.textContent.includes("more than once"), "should mention pages used twice");
  });

  test("pages view: page pictures are drawn, turned with ↻, and PNG output follows the choice", async (h) => {
    await h.add(await h.pdf("doc.pdf", [{ size: [300, 100], color: [1, 0, 0] }, { size: [300, 100] }, { size: [300, 100] }]));
    h.clickRowButton(0, "Turn 90° clockwise");
    openView(h, 0);
    await waitForPagePictures(h);
    const picture = await h.image(await (await fetch(card(1).querySelector("img").src)).blob());
    h.equal([picture.width, picture.height], [80, 240], "a small picture, turned like the row");
    h.color(picture.pixel(0.95, 0.5), [255, 0, 0], "the top bar is on the right after turning");
    untick(2);
    arrow(3, "earlier");
    arrow(3, "earlier");
    pageViewDone.click();
    h.output("png");
    const names = Object.keys(await h.unzip((await h.runOk()).blob));
    h.equal(names, ["doc-page-3.png", "doc-page-1.png"], "pictures made");
  });

  // ---------- Other versions of the page ----------

  test("single file: PDF thumbnails and page pictures work", async (h) => {
    await h.add(await h.pdf("a.pdf", [{ color: [0, 0, 1] }, {}]));
    await waitForThumbnail(h, 0);
    openView(h, 0);
    await waitForPagePictures(h);
    untick(1);
    pageViewDone.click();
    h.equal((await h.pdfInfo((await h.runOk()).blob)).count, 1, "pages in the result");
  }, { page: "single" });

  test("index.html from a folder: PDFs keep the PDF box and the page view works with numbers", async (h) => {
    await h.add(await fivePages(h));
    await h.sleep(500);
    h.equal(h.rows()[0].querySelector(".thumb").textContent, "PDF", "the plain PDF box");
    openView(h, 0);
    for (let i = 0; i < 100 && pageViewWarning.hidden; i++) await h.sleep(50);
    h.ok(pageViewWarning.textContent.includes("opened straight from a folder"), "should explain, got: " + pageViewWarning.textContent);
    untick(1);
    arrow(5, "earlier");
    pageViewDone.click();
    h.equal(h.pagesBox(0).value, "2-3, 5, 4", "Pages box");
    h.equal(await widths(h), [2, 3, 5, 4], "pages in the combined PDF");
  }, { page: "indexFile" });
}
