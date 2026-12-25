// Tests for the page view drawing only the pages you can see, or nearly (js/pages.js)
if (!window.__extraLoaded_lazyPages) {
  window.__extraLoaded_lazyPages = true;

  const longPdf = (h, name, pages) => h.pdf(name, Array.from({ length: pages }, () => ({ color: [1, 0, 0] })));
  const openPages = (h, index) => h.rows()[index].querySelector("button.choose-pages").click();
  const hasPicture = (page) => !viewCards[page].querySelector("img").hidden; // pages counted from 0
  const picturesDrawn = () => viewCards.filter((card, page) => hasPicture(page)).length;
  // Wait until no new picture has appeared for a while; returns how many there are
  async function drawingDone(h) {
    for (let before = -1; before !== picturesDrawn();) {
      before = picturesDrawn();
      await h.sleep(700);
    }
    return picturesDrawn();
  }

  test("lazy pages: a long PDF draws only the pages near the ones you see, and the rest when you get there", async (h) => {
    await h.add(await longPdf(h, "long.pdf", 80));
    openPages(h, 0);
    await h.waitFor(() => hasPicture(0), "the first page");
    const atFirst = await drawingDone(h);
    h.ok(atFirst < 50, "pages far away shouldn't be drawn, got " + atFirst + " of 80");
    h.ok(!hasPicture(79), "the last page shouldn't be drawn yet");
    pageGrid.scrollTop = pageGrid.scrollHeight; // jump to the end
    await h.waitFor(() => hasPicture(79), "the last page after scrolling there");
    h.ok(await drawingDone(h) < 80, "the pages in between are skipped");
    h.ok(!hasPicture(40), "a page in the middle shouldn't be drawn yet");
    movePageTo(40, 79); // a page from the middle moves to the end, where you're looking
    await h.waitFor(() => hasPicture(40), "a page that was moved into sight");
  });

  test("lazy pages: a page that can't be drawn gives a warning, and the others are still drawn", async (h) => {
    const drawSmall = drawPageSmall;
    window.drawPageSmall = (page, ...rest) =>
      page.pageNumber === 2 || page.pageNumber === 4 ? Promise.reject(new Error("broken page")) : drawSmall(page, ...rest);
    await h.add(await longPdf(h, "five.pdf", 5));
    openPages(h, 0);
    await h.waitFor(() => hasPicture(0) && hasPicture(2) && hasPicture(4), "the pages that can be drawn");
    h.ok(!hasPicture(1) && !hasPicture(3), "the broken pages keep their blank paper");
    h.ok(!pageViewWarning.hidden, "there should be a warning");
    h.equal(pageViewWarning.textContent.split("couldn't be drawn").length - 1, 1, "times it's said");
    viewCards[1].querySelector("input").click();
    pageViewDone.click();
    h.equal(h.pagesBox(0).value, "1, 3-5", "Pages box: a page without a picture can still be left out");
  });

  test("lazy pages: the PDF is closed however the view is closed", async (h) => {
    await h.add(await longPdf(h, "a.pdf", 30), await longPdf(h, "b.pdf", 3));
    await h.waitFor(() => h.rows().every((row) => row.querySelector("img.thumb")), "the thumbnails");
    const isClosed = () => h.waitFor(() => sharedWorker.openPdfs === 0, "the PDF to be closed");
    await isClosed();
    const waysOut = {
      "Done": () => pageViewDone.click(),
      "Cancel": () => pageViewCancel.click(),
      "Escape": () => pageView.requestClose ? pageView.requestClose() : pageView.close(),
    };
    for (const [name, close] of Object.entries(waysOut)) {
      openPages(h, 0);
      await h.waitFor(() => hasPicture(0), "the first page, before " + name);
      h.equal(sharedWorker.openPdfs, 1, "PDFs open while the view is open");
      close();
      await isClosed();
      h.ok(viewObserver === null && closeViewPdf === null, "nothing should be left after " + name);
    }

    // Closed at every kind of awkward moment: straight away, and while it's still opening or drawing
    for (const wait of [0, 1, 5, 20, 60]) {
      openPages(h, 0);
      if (wait) await h.sleep(wait);
      pageViewCancel.click();
      await h.sleep(10);
    }
    await isClosed();

    // Another file opened straight on top: its own pictures appear, and only its PDF is open
    openPageView(selectedFiles[0]);
    openPageView(selectedFiles[1]);
    await h.waitFor(() => viewCards.length === 3 && picturesDrawn() === 3, "the second file's pictures");
    await h.waitFor(() => sharedWorker.openPdfs === 1, "the first file's PDF to be closed");
    h.equal(pageGrid.children.length, 3, "cards in the view");
    h.ok(pageViewWarning.hidden, "no warning, got: " + pageViewWarning.textContent);
    pageViewCancel.click();
    await isClosed();
  });

  test("lazy pages: if the PDF can't be opened, the view says so and lets go of it", async (h) => {
    await h.add(await longPdf(h, "a.pdf", 3));
    await h.waitFor(() => h.rows()[0].querySelector("img.thumb"), "the thumbnail");
    window.pdfBytesFor = async () => new Uint8Array([1, 2, 3]); // not a PDF
    openPages(h, 0);
    await h.waitFor(() => !pageViewWarning.hidden, "a warning");
    h.ok(pageViewWarning.textContent.includes("couldn't be drawn"), "should explain, got: " + pageViewWarning.textContent);
    await h.waitFor(() => sharedWorker.openPdfs === 0, "the PDF to be closed");
  });
}
