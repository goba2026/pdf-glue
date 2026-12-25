// Seeing PDF pages: the small picture of page 1 in each PDF's row, and the page view
// (a window showing every page, where you can leave pages out, turn single pages and change their order).
// Both draw pages with pdf.js. If pdf.js can't load (index.html opened straight from a folder),
// rows keep the plain "PDF" box and the page view shows page numbers instead of pictures.
// (All the js/ files share one set of names; index.html loads them in order.)

// ---------- Shared helper ----------

// Draw one pdf.js page on a new canvas, small: its longest side is `longestSide` pixels.
// rotation is how far to turn it (the page's own turn, plus yours if you want that too).
async function drawPageSmall(page, longestSide, rotation) {
  const fullSize = page.getViewport({ scale: 1, rotation });
  const scale = longestSide / Math.max(fullSize.width, fullSize.height);
  const viewport = page.getViewport({ scale, rotation });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  await page.render({ canvasContext: canvas.getContext("2d"), viewport, background: "#ffffff" }).promise;
  page.cleanup(); // let pdf.js forget this page's fonts and pictures
  return canvas;
}

// ---------- 1. A small picture of page 1 in each PDF's row ----------

// Thumbnails are drawn one at a time, after the rows appear, so adding lots of files stays quick
let thumbnailQueue = Promise.resolve();
let thumbnailsUnavailable = false; // becomes true if pdf.js couldn't load

// Called once a PDF has been checked and opens fine (see inspectFile in files.js)
function queuePdfThumbnail(file) {
  thumbnailQueue = thumbnailQueue.then(() => drawPdfThumbnail(file));
}

async function drawPdfThumbnail(file) {
  const info = fileInfo.get(file);
  // Skip it if the file was removed, isn't open yet, or pdf.js can't work here
  if (!info || info.state !== "ok" || thumbnailsUnavailable) return;

  try {
    await loadPdfJs();
  } catch (error) {
    thumbnailsUnavailable = true; // pdf.js didn't load: quietly keep the "PDF" boxes
    return;
  }
  try {
    // pdfBytesFor gives the PDF with your signatures and answers (js/pdfs.js)
    await withPdfInSharedWorker(await pdfBytesFor(file), info.password, async (pdf) => {
      const page = await pdf.getPage(1);
      // 88 pixels is twice the 44-pixel box, so it looks sharp on sharp screens.
      // Only the page's own turn is drawn here; your ↻ turns are shown by the list (like for pictures).
      const canvas = await drawPageSmall(page, 88, page.rotate);
      info.thumb = canvas.toDataURL("image/png");
    });
  } catch (error) {
    // Couldn't draw it (an unusual PDF, or the worker crashed): the row just keeps its "PDF" box
  }
  // Show it, unless the file was removed meanwhile or a row is being dragged
  // (redrawing mid-drag would drop it; the list redraws by itself when the drag ends)
  if (fileInfo.get(file) === info && draggedIndex === null) showList();
}

// ---------- 2. The page view ----------

const pageView = document.getElementById("pageView");
const pageViewTitle = document.getElementById("pageViewTitle");
const pageViewWarning = document.getElementById("pageViewWarning");
const pageGrid = document.getElementById("pageGrid");
const pageViewSummary = document.getElementById("pageViewSummary");
const pageViewReset = document.getElementById("pageViewReset");
const pageViewCancel = document.getElementById("pageViewCancel");
const pageViewDone = document.getElementById("pageViewDone");

// What the page view is showing right now. Pages are counted from 0 (0 is the first page).
let viewFile = null;         // the PDF whose pages are shown
let viewOrder = [];          // every page, in the order you've put them
let viewLeftOut = new Set(); // the pages you've unticked
let viewTurns = {};          // single pages you've turned, like { 2: 90 } (see pageTurns in state.js)
let viewCards = [];          // viewCards[page] is that page's card on screen
let viewDragged = null;      // the page being dragged right now (null when none)
let viewPictureUrls = [];    // the page pictures, to throw away when the view closes
let viewRun = 0;             // goes up whenever the view opens or closes, so old drawing work knows to stop
let viewObserver = null;     // notices which cards are on screen, or nearly (null when none)
let closeViewPdf = null;     // call this to close the PDF the pictures are drawn from (null when none is open)

// Work out where to start from what's in the Pages box.
// The pages you chose come first, in your order; each unchosen page goes back in right after
// the page before it, so "1-3, 5" of 5 pages shows 1, 2, 3, 4 (unticked), 5.
function startingPages(info) {
  const total = info.pages;
  let chosen;
  let warning = "";
  try {
    chosen = parsePageRange(info.pageRange, total);
  } catch (error) {
    chosen = [...Array(total).keys()]; // every page
    warning = "The Pages box didn't make sense, so this starts with every page.";
  }
  const once = [...new Set(chosen)]; // the view shows each page once
  if (once.length < chosen.length) {
    warning = "Your Pages box uses some pages more than once. Here each page shows once, " +
      "so if you click Done each page will be used once.";
  }
  const order = [...once];
  for (let page = 0; page < total; page++) {
    if (!once.includes(page)) order.splice(order.indexOf(page - 1) + 1, 0, page);
  }
  const leftOut = new Set(order.filter((page) => !once.includes(page)));
  return { order, leftOut, warning };
}

// Turn a list of chosen pages (counting from 0) into Pages-box text, like [2, 0, 1, 4] -> "3, 1-2, 5".
// Every page in its normal order gives "" (an empty box means all pages).
function pagesToRangeText(chosen, total) {
  if (chosen.length === total && chosen.every((page, position) => page === position)) return "";
  const parts = [];
  let start = 0; // where the current run of pages in a row (like 4, 5, 6) begins in the list
  for (let i = 1; i <= chosen.length; i++) {
    if (i < chosen.length && chosen[i] === chosen[i - 1] + 1) continue; // the run carries on
    const first = chosen[start] + 1, last = chosen[i - 1] + 1;         // +1: people count from 1
    parts.push(first === last ? String(first) : first + "-" + last);
    start = i;
  }
  return parts.join(", ");
}

// Open the page view for a PDF from the list
function openPageView(file) {
  const info = fileInfo.get(file);
  clearPageView();
  viewFile = file;
  const start = startingPages(info);
  viewOrder = start.order;
  viewLeftOut = start.leftOut;
  viewTurns = { ...(info.pageTurns || {}) }; // a copy, so Cancel can simply forget it
  pageViewWarning.textContent = start.warning;
  pageViewWarning.hidden = start.warning === "";
  pageViewTitle.textContent = "Pages of " + file.name;

  for (let page = 0; page < info.pages; page++) {
    viewCards[page] = makePageCard(page);
    showPageTurn(page);
  }
  showPageOrder();
  pageView.showModal(); // a "modal" window: the rest of the page waits until it's closed
  pageGrid.scrollTop = 0;
  viewCards[viewOrder[0]].querySelector("input").focus(); // start on the first page's tick box
  drawPagePictures(file, viewRun);
}

// Make the card for one page: its picture, a tick box, and ← ↻ → buttons
function makePageCard(page) {
  const card = document.createElement("li");
  card.draggable = true;

  // Clicking anywhere on the picture or the name ticks or unticks the box, because they're in its <label>
  const choice = document.createElement("label");
  choice.className = "page-choice";
  const picture = document.createElement("span");
  picture.className = "page-picture";
  const blank = document.createElement("span");
  blank.className = "page-blank"; // shown until the picture is drawn
  const image = document.createElement("img");
  image.alt = "";
  image.hidden = true;
  image.draggable = false; // drag the whole card, not just the picture
  // Two small notes over the picture: "Left out" (shown while the page is unticked, see the CSS)
  // and how far you've turned the page (shown while it's turned)
  const leftOutNote = document.createElement("span");
  leftOutNote.className = "page-left-out-note";
  leftOutNote.textContent = "Left out";
  const turnNote = document.createElement("span");
  turnNote.className = "page-turn-note";
  turnNote.hidden = true;
  picture.append(blank, image, leftOutNote, turnNote);

  const name = document.createElement("span");
  name.className = "page-name";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.addEventListener("change", () => {
    if (box.checked) viewLeftOut.delete(page);
    else viewLeftOut.add(page);
    showPageOrder();
    box.focus({ preventScroll: true });
  });
  name.append(box, " Page " + (page + 1));
  choice.append(picture, name);

  const moves = document.createElement("div");
  moves.className = "page-moves";
  const earlier = makeButton("←", "Move page " + (page + 1) + " earlier", () => movePage(page, -1));
  const turn = makeButton("↻", "Turn page " + (page + 1) + " 90° clockwise", () => turnPage(page));
  const later = makeButton("→", "Move page " + (page + 1) + " later", () => movePage(page, 1));
  earlier.classList.add("page-earlier");
  later.classList.add("page-later");
  moves.append(earlier, turn, later);
  card.append(choice, moves);

  // Drag and drop, to move a page somewhere else (like the rows in the file list)
  card.addEventListener("dragstart", (event) => {
    viewDragged = page;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", ""); // Firefox needs some data to start a drag
    card.classList.add("dragging");
  });
  card.addEventListener("dragend", () => {
    viewDragged = null;
    for (const each of viewCards) each.classList.remove("dragging", "drop-target"); // tidy up the highlights
  });
  card.addEventListener("dragover", (event) => {
    if (viewDragged === null) return; // ignore anything that isn't one of our pages
    event.preventDefault();
    card.classList.add("drop-target");
  });
  card.addEventListener("dragleave", () => card.classList.remove("drop-target"));
  card.addEventListener("drop", (event) => {
    if (viewDragged === null) return;
    event.preventDefault();
    const dragged = viewDragged;
    viewDragged = null;
    movePageTo(dragged, viewOrder.indexOf(page)); // put it where this card is
  });
  return card;
}

// Put a page at a new position in the order (0 = first). Used by drag and drop.
function movePageTo(page, position) {
  viewOrder.splice(viewOrder.indexOf(page), 1); // take it out...
  viewOrder.splice(position, 0, page);          // ...and put it in the new spot
  showPageOrder("Page " + (page + 1) + " moved to place " + (position + 1) + ".");
}

// Swap a page with its neighbor: direction is -1 (earlier, ←) or 1 (later, →)
function movePage(page, direction) {
  const position = viewOrder.indexOf(page);
  const other = position + direction;
  if (other < 0 || other >= viewOrder.length) return;
  [viewOrder[position], viewOrder[other]] = [viewOrder[other], viewOrder[position]];
  showPageOrder("Page " + (page + 1) + " moved to place " + (other + 1) + ".");

  // Moving the cards around loses the keyboard focus, so put it back on the same arrow
  // (or on the other arrow, if this one can't be used any more because the page reached the end)
  const earlier = viewCards[page].querySelector(".page-earlier");
  const later = viewCards[page].querySelector(".page-later");
  const same = direction < 0 ? earlier : later;
  (same.disabled ? (direction < 0 ? later : earlier) : same).focus();
}

// Put the cards on screen in the current order, and update the ticks, arrows and summary.
// `news` is an optional sentence to start the summary with (like "Page 3 moved to place 1.").
function showPageOrder(news = "") {
  pageGrid.append(...viewOrder.map((page) => viewCards[page])); // moves each card to the end, in order
  viewOrder.forEach((page, position) => {
    const card = viewCards[page];
    const used = !viewLeftOut.has(page);
    card.className = used ? "" : "left-out";
    card.querySelector("input").checked = used;
    card.querySelector(".page-earlier").disabled = position === 0;
    card.querySelector(".page-later").disabled = position === viewOrder.length - 1;
  });
  setViewSummary((news + " " + viewSummaryText()).trim(), false);
}

// The sentence at the bottom of the page view, like "Using 4 of 5 pages. 1 page turned."
function viewSummaryText() {
  const used = viewOrder.length - viewLeftOut.size;
  if (used === 0) return "No pages are ticked. Tick at least one page to use.";
  let summary = "Using " + used + " of " + viewOrder.length + (viewOrder.length === 1 ? " page." : " pages.");
  const turned = Object.keys(viewTurns).length;
  if (turned > 0) summary += " " + turned + (turned === 1 ? " page turned." : " pages turned.");
  return summary;
}

// Turn one page a quarter-turn clockwise (0, 90, 180, 270, then back to 0).
// This only changes the page view; clicking Done keeps it, Cancel forgets it.
function turnPage(page) {
  const turn = ((viewTurns[page] || 0) + 90) % 360;
  if (turn === 0) delete viewTurns[page]; // back to how it was: nothing to remember
  else viewTurns[page] = turn;
  showPageTurn(page);
  const news = turn === 0 ? "Page " + (page + 1) + " is back the way it was." : "Page " + (page + 1) + " turned " + turn + "°.";
  setViewSummary(news + " " + viewSummaryText(), false);
}

// Show a page's turn on its card: the picture is turned, and a small note says how far.
// (The picture was drawn with the whole file's ↻ turn already, so only the page's own turn is added here.)
function showPageTurn(page) {
  const turn = viewTurns[page] || 0;
  const card = viewCards[page];
  const image = card.querySelector(".page-picture img");
  image.style.transform = turn ? "rotate(" + turn + "deg)" : "";
  image.classList.toggle("sideways", turn === 90 || turn === 270); // see the CSS: keeps it inside its box
  const note = card.querySelector(".page-turn-note");
  note.textContent = "↻ " + turn + "°";
  note.hidden = turn === 0;
}

// Show a message at the bottom of the page view; isError makes it red
function setViewSummary(text, isError) {
  pageViewSummary.textContent = text;
  pageViewSummary.className = isError ? "error" : "";
}

// Draw the pictures of the pages, filling in the cards as they're ready.
// `run` says which opening of the view this is for: if the view closes, the drawing stops.
async function drawPagePictures(file, run) {
  const info = fileInfo.get(file);
  try {
    await loadPdfJs();
  } catch (error) {
    if (run === viewRun) {
      showViewWarning("Page pictures can't be shown when index.html is opened straight from a folder " +
        "(use the website or the single-file version for them). You can still choose and order the pages by number.");
    }
    return;
  }
  try {
    await withPdfInSharedWorker(await pdfBytesFor(file), info.password, (pdf) => drawNearbyPages(pdf, info, run));
  } catch (error) {
    if (run === viewRun) showViewWarning(PICTURES_MISSING);
  }
}

const PICTURES_MISSING = "Some page pictures couldn't be drawn, but you can still choose and order the pages.";

// Draw a page when its card is on screen or nearly, one at a time, so a long PDF doesn't draw hundreds of
// pages nobody looks at. This only finishes when the view closes, which keeps the PDF open until then.
function drawNearbyPages(pdf, info, run) {
  if (run !== viewRun) return; // the view closed while the PDF was opening
  const waiting = new Set(); // the nearby pages that have no picture yet
  let drawing = false;
  async function drawWaiting() {
    if (drawing) return; // the loop below is already busy, and will get to the new ones
    drawing = true;
    while (waiting.size > 0 && run === viewRun) {
      const [page] = waiting; // the one that has waited longest
      waiting.delete(page);
      viewObserver.unobserve(viewCards[page]);
      try {
        await drawPagePicture(pdf, page, info, run);
      } catch (error) {
        if (run === viewRun) showViewWarning(PICTURES_MISSING);
      }
    }
    drawing = false;
  }
  viewObserver = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const page = viewCards.indexOf(target);
      if (isIntersecting) waiting.add(page);
      else waiting.delete(page); // scrolled past before its turn came
    }
    drawWaiting();
  }, { root: pageGrid, rootMargin: "400px 0px" });
  for (const card of viewCards) viewObserver.observe(card);
  return new Promise((resolve) => { closeViewPdf = resolve; });
}

// Draw one page's picture and put it on its card
async function drawPagePicture(pdf, page, info, run) {
  const pdfPage = await pdf.getPage(page + 1); // pdf.js counts pages from 1
  // Small pictures (240 pixels on the longest side) save memory; your ↻ turn is included
  const canvas = await drawPageSmall(pdfPage, 240, (pdfPage.rotate + info.rotation) % 360);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  canvas.width = canvas.height = 0; // free the memory straight away
  if (run !== viewRun) return; // the view closed meanwhile
  if (!blob) throw new Error("The browser could not save this page as a picture.");
  const url = URL.createObjectURL(blob);
  viewPictureUrls.push(url);
  const image = viewCards[page].querySelector("img");
  image.src = url;
  image.hidden = false;
  viewCards[page].querySelector(".page-blank").hidden = true;
}

// Add a sentence to the note at the top of the page view (once, even if it's true for several pages)
function showViewWarning(text) {
  if (pageViewWarning.textContent.includes(text)) return;
  pageViewWarning.textContent = (pageViewWarning.textContent + " " + text).trim();
  pageViewWarning.hidden = false;
}

// Forget everything the page view was showing, stop any drawing still going on, and close the PDF
function clearPageView() {
  viewRun++;
  if (viewObserver) viewObserver.disconnect();
  viewObserver = null;
  if (closeViewPdf) closeViewPdf();
  closeViewPdf = null;
  for (const url of viewPictureUrls) URL.revokeObjectURL(url); // let the browser free the pictures
  viewPictureUrls = [];
  viewCards = [];
  viewDragged = null;
  pageGrid.innerHTML = "";
  viewFile = null;
}

// "Use all, in order": tick every page and put them back in their normal order
pageViewReset.addEventListener("click", () => {
  viewOrder = [...viewOrder].sort((a, b) => a - b);
  viewLeftOut = new Set();
  showPageOrder("Back to every page, in order.");
});

// Done: write your choice into the row's Pages box, so every kind of output uses it
pageViewDone.addEventListener("click", () => {
  const chosen = viewOrder.filter((page) => !viewLeftOut.has(page));
  if (chosen.length === 0) {
    setViewSummary("No pages are ticked. Tick at least one page, or click Cancel to keep things as they were.", true);
    return;
  }
  const info = fileInfo.get(viewFile);
  info.pageRange = pagesToRangeText(chosen, info.pages);
  info.pageTurns = { ...viewTurns }; // the pages you turned (every output uses these, see js/pdfs.js)
  showList();
  pageView.close();
});

// Cancel (or the Escape key, which the browser handles for us): close without changing anything,
// so ticks, order and page turns all go back to how they were
pageViewCancel.addEventListener("click", () => pageView.close());

// However the view was closed, tidy up and put the keyboard focus back on the row's button
pageView.addEventListener("close", () => {
  if (pageView.open) return; // it was opened again straight away; nothing to tidy
  const file = viewFile;
  clearPageView();
  const button = [...fileList.querySelectorAll("button.choose-pages")].find((b) => b._file === file);
  if (button) button.focus();
});
