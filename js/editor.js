// The sign / fill in window, opened by "Sign / fill in…" in a PDF's row. It shows the pages one
// under another. You can put signatures, text boxes and dates on them (then drag to move them,
// and drag the corner to resize them), and type into the PDF's own form fields.
// Done saves everything into the file's info.edits (see js/edits.js); Cancel forgets it.
// (All the js/ files share one set of names; index.html loads them in order.)
//
// Sizes and positions here are in "page points" (72 per inch), measured from the TOP-LEFT corner
// of the page as you see it (after any turning). They become PDF positions when you click Done.

const editor = document.getElementById("editor");
const editorTitle = document.getElementById("editorTitle");
const editorPages = document.getElementById("editorPages");
const editorHint = document.getElementById("editorHint");
const editorMessage = document.getElementById("editorMessage");
const addSignatureButton = document.getElementById("addSignature");
const changeSignatureButton = document.getElementById("changeSignature");
const addTextButton = document.getElementById("addText");
const addDateButton = document.getElementById("addDate");
const zoomOutButton = document.getElementById("zoomOut");
const zoomInButton = document.getElementById("zoomIn");
const zoomLabel = document.getElementById("zoomLabel");
const itemTextRow = document.getElementById("itemTextRow");
const itemText = document.getElementById("itemText");
const flattenRow = document.getElementById("flattenRow");
const flattenBox = document.getElementById("flattenBox");
const editorDone = document.getElementById("editorDone");
const cancelPlacement = document.getElementById("cancelPlacement");
const editorClear = document.getElementById("editorClear");
const editorCancel = document.getElementById("editorCancel");

// How much bigger than "fit the width" the pages can be shown
const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3];
// The font for text boxes and dates
const TEXT_FONT = "Helvetica, Arial, sans-serif";

// What the window is showing right now
let editFile = null;          // the PDF being edited
let editRun = 0;              // goes up whenever the window opens or closes, so old work knows to stop
let editLoading = null;       // the PDF opened with pdf.js (to draw its pages)
let editPdfJs = null;         // pdf.js itself
let editPages = [];           // for each page: { page (pdf.js), view (its size and turn), box, picture, drawnWidth }
let editItems = [];           // the signatures, text boxes and dates on the pages (see makeItem)
let editFields = [];          // the PDF's form fields (see readFormFields)
let selectedItem = null;      // the item you clicked last (it shows its handles)
let placing = null;           // what the next click on a page puts there: "signature", "text", "date" or null
let currentSignature = null;  // the signature to put on pages: { picture, aspect (width ÷ height) }
let zoomStep = ZOOMS.indexOf(1);
let flattenTouched = false;   // did you change the "make permanent" box yourself?
let openingEdits = null; // the work present when this editing session began
let savingEdits = false;
let preparingSignature = false;
let pageObserver = null;      // notices pages scrolling into view, to draw them
let drawingQueue = Promise.resolve(); // pages are drawn one at a time
let justDragged = false;      // stops the click at the end of a drag from unselecting the item

// ---------- The button in each PDF's row ----------

// Make the "Sign / fill in…" button for a row (js/list.js puts it next to "Choose pages…")
function makeEditButton(file) {
  const button = document.createElement("button");
  button.className = "small sign-fill";
  button.textContent = "Sign / fill in…";
  button.setAttribute("aria-label", "Sign or fill in " + file.name);
  button._file = file; // so the focus can come back to this button after a redraw
  button._field = "signFill";
  button.addEventListener("click", () => openEditor(file));
  return button;
}

// ---------- Opening ----------

async function openEditor(file) {
  if (jobRunning) return;
  clearEditor();
  const run = editRun;
  const info = fileInfo.get(file);
  editFile = file;
  editorTitle.textContent = "Sign / fill in " + file.name;
  zoomStep = ZOOMS.indexOf(1);
  flattenRow.hidden = true;
  setTools(false); // until the pages are ready
  setHint("Getting the pages ready...");
  editor.showModal();
  editorPages.scrollTop = 0;

  try {
    editPdfJs = await loadPdfJs();
  } catch (error) {
    if (run === editRun) {
      setHint("The pages can't be shown when index.html is opened straight from a folder. " +
        "Please use the website or the single-file version to sign and fill in PDFs.", true);
    }
    return;
  }
  try {
    // The ORIGINAL file is shown: your earlier edits are put back on top, where you can change them
    const data = new Uint8Array(await file.arrayBuffer());
    if (run !== editRun) return; // closed meanwhile
    editLoading = editPdfJs.getDocument({
      data,
      password: info.password || undefined,
      BinaryDataFactory: HelperFiles,
      useWorkerFetch: false,
      verbosity: 0,
    });
    const pdf = await editLoading.promise;
    const included = includedPageIndexes(info);
    for (let index = 0; index < pdf.numPages && run === editRun; index++) {
      const page = await pdf.getPage(index + 1);
      if (run !== editRun) return;
      // This same viewport converts positions back to PDF points in collectEdits.
      const view = page.getViewport({ scale: 1, rotation: (page.rotate + turnForPage(info, index)) % 360 });
      editPages.push({ page, view, included: included.has(index), box: null, picture: null, drawnWidth: 0 });
    }
    if (run !== editRun) return;
    editFields = await readFormFields(file);
    if (run !== editRun) return;
  } catch (error) {
    if (run === editRun) setHint("This PDF couldn't be shown for signing. It may be damaged.", true);
    return;
  }

  // The signature to use: your saved one, or the last one on these pages
  const signatures = (info.edits ? info.edits.items : []).filter((item) => item.kind === "signature");
  const startSignature = savedSignature() || (signatures.length ? signatures[signatures.length - 1].picture : null);
  if (startSignature) await useSignature(startSignature);
  if (run !== editRun) return;

  editPages.forEach((page, index) => makePageBox(page, index));
  for (const field of editFields) makeFieldInputs(field);
  for (const saved of (info.edits ? info.edits.items : [])) restoreItem(saved);

  if (editFields.length > 0) {
    flattenRow.hidden = false;
    flattenBox.checked = info.edits ? info.edits.flatten : false;
    flattenTouched = Boolean(info.edits);
  }
  // Compare only the editable content, not zoom, focus or the selected tool.
  openingEdits = JSON.stringify(collectEdits());
  setTools(true);
  showTools();
  layoutPages();
  setHint(editFields.length > 0
    ? "This PDF has " + editFields.length + (editFields.length === 1 ? " form field" : " form fields") +
      ": type into them on the pages. Add a signature, text or date with the buttons above."
    : "Add a signature, text or date with the buttons above.");

  // Draw each page when it scrolls into view (or nearly), so big PDFs open quickly
  pageObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) queuePageDrawing(editPages[entry.target._pageIndex], run);
    }
  }, { root: editorPages, rootMargin: "800px 0px" });
  for (const page of editPages) pageObserver.observe(page.box);
  addSignatureButton.focus();
}

// Turn the add buttons on or off
function setTools(on) {
  for (const button of [addSignatureButton, changeSignatureButton, addTextButton, addDateButton, zoomOutButton, zoomInButton, editorDone, editorClear]) {
    button.disabled = !on;
  }
}

// Show the zoom size, and the signature (with "Change signature…") once there is one
function showTools() {
  zoomLabel.textContent = Math.round(ZOOMS[zoomStep] * 100) + "%";
  zoomOutButton.disabled = zoomStep === 0;
  zoomInButton.disabled = zoomStep === ZOOMS.length - 1;
  changeSignatureButton.hidden = !currentSignature;
  const preview = addSignatureButton.querySelector("img");
  preview.hidden = !currentSignature;
  if (currentSignature) preview.src = currentSignature.picture;
}

// The line of help under the buttons. isProblem shows it as a warning.
function setHint(text, isProblem = false) {
  editorHint.textContent = text;
  editorHint.classList.toggle("warning", isProblem);
}

// The message next to Done/Cancel (for problems when saving)
// kind is "error" (red, the usual) or "warning" (a gentler note)
function setEditorMessage(text, kind = "error") {
  editorMessage.textContent = text;
  editorMessage.className = text ? kind : "";
}

// ---------- The pages ----------

// Make the box for one page: a picture of it, with your items and form fields on top
function makePageBox(page, index) {
  const box = document.createElement("div");
  box.className = "edit-page";
  box._pageIndex = index;
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Page " + (index + 1) + " of " + editPages.length);
  // A separate caption keeps the warning off the paper and out of its coordinates.
  if (!page.included) {
    box.classList.add("left-out");
    const note = document.createElement("span");
    note.className = "editor-exclusion";
    note.id = "excludedPage" + index;
    note.textContent = "Page " + (index + 1) + " · Left out — won't be in your " +
      (outputFormat.value === "pdf" || outputFormat.value === "split" ? "PDF" : "pictures");
    box.setAttribute("aria-describedby", note.id);
    editorPages.append(note);
  }
  const picture = document.createElement("img");
  picture.alt = "";
  picture.draggable = false;
  const number = document.createElement("span");
  number.className = "edit-page-number";
  number.textContent = index + 1;
  number.setAttribute("aria-hidden", "true");
  box.append(picture, number);
  // Clicking (or tapping) the page puts the chosen thing there; otherwise it unselects
  box.addEventListener("click", (event) => {
    if (event.target.closest(".placed, .form-field") || justDragged) return;
    if (placing) {
      const point = pagePoint(index, event);
      placeItem(placing, index, point.x, point.y);
    } else {
      selectItem(null);
    }
  });
  page.box = box;
  page.picture = picture;
  editorPages.append(box);
}

// Where a click is on a page, in page points from its top-left corner
function pagePoint(index, event) {
  const page = editPages[index];
  const rect = page.box.getBoundingClientRect();
  const pointsPerPixel = page.view.width / rect.width;
  return { page: index, x: (event.clientX - rect.left) * pointsPerPixel, y: (event.clientY - rect.top) * pointsPerPixel };
}

// Size every page to the window's width (times the zoom). Items and fields are placed in %, so they follow.
function layoutPages() {
  const available = editorPages.clientWidth - 24; // a little room at the sides
  const width = Math.max(150, Math.round(available * ZOOMS[zoomStep]));
  for (const page of editPages) {
    page.box.style.width = width + "px";
    page.box.style.height = Math.round(width * page.view.height / page.view.width) + "px";
    // Pixels per page point, for form field font sizes (see the CSS for .form-field)
    page.box.style.setProperty("--k", String(width / page.view.width));
    // Pages drawn at another size get drawn again when they're seen
    if (page.drawnWidth && page.drawnWidth !== width && pageObserver) {
      pageObserver.unobserve(page.box);
      pageObserver.observe(page.box);
    }
  }
}

function queuePageDrawing(page, run) {
  drawingQueue = drawingQueue.then(() => drawEditPage(page, run)).catch(() => {});
}

// Draw one page's picture, as sharp as the screen needs
async function drawEditPage(page, run) {
  const width = page.box.clientWidth;
  if (run !== editRun || page.drawnWidth === width || width === 0) return;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  let scale = (width * ratio) / page.view.width;
  // Not too big for the browser (see MAX_PIXELS in js/pdfs.js)
  scale = Math.min(scale, Math.sqrt(MAX_PIXELS / (page.view.width * page.view.height)));
  const viewport = page.page.getViewport({ scale, rotation: page.view.rotation });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  await page.page.render({
    canvasContext: canvas.getContext("2d"),
    viewport,
    background: "#ffffff",
    // With fillable fields, leave them out of the picture: our own boxes go on top instead
    annotationMode: editFields.length > 0 ? editPdfJs.AnnotationMode.ENABLE_FORMS : editPdfJs.AnnotationMode.ENABLE,
  }).promise;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  canvas.width = canvas.height = 0; // free the memory straight away
  if (run !== editRun || !blob) return;
  if (page.picture.src) URL.revokeObjectURL(page.picture.src);
  page.picture.src = URL.createObjectURL(blob);
  page.drawnWidth = width;
}

// Zoom buttons
zoomInButton.addEventListener("click", () => changeZoom(1));
zoomOutButton.addEventListener("click", () => changeZoom(-1));
function changeZoom(step) {
  // Keep the same part of the pages in view
  const middle = (editorPages.scrollTop + editorPages.clientHeight / 2) / editorPages.scrollHeight;
  zoomStep = Math.max(0, Math.min(ZOOMS.length - 1, zoomStep + step));
  showTools();
  layoutPages();
  editorPages.scrollTop = middle * editorPages.scrollHeight - editorPages.clientHeight / 2;
}
window.addEventListener("resize", () => { if (editor.open && editPages.length > 0 && editPages[0].box) layoutPages(); });

// The middle of what you can see: which page, and where on it (in page points).
// Used when there's no click to say where something goes (the keyboard, or Enter in the Text box).
function spotInView() {
  const area = editorPages.getBoundingClientRect();
  const middle = area.top + area.height / 2;
  let best = 0, bestDistance = Infinity;
  editPages.forEach((page, index) => {
    const rect = page.box.getBoundingClientRect();
    const distance = middle < rect.top ? rect.top - middle : middle > rect.bottom ? middle - rect.bottom : 0;
    if (distance < bestDistance) { best = index; bestDistance = distance; }
  });
  // The part of that page that's on screen, and its middle
  const rect = editPages[best].box.getBoundingClientRect();
  const top = Math.max(rect.top, area.top), bottom = Math.min(rect.bottom, area.bottom);
  const left = Math.max(rect.left, area.left), right = Math.min(rect.right, area.right);
  const middleOf = (from, to, start, end) => (from < to ? (from + to) / 2 : (start + end) / 2);
  return pagePoint(best, { clientX: middleOf(left, right, rect.left, rect.right), clientY: middleOf(top, bottom, rect.top, rect.bottom) });
}

// ---------- Signatures, text boxes and dates on the pages ----------
//
// Each item: { kind, picture, text, page, x, y, width, height, turn, element }
//   x, y            where its middle is, in page points from the top-left of the page as you see it
//   width, height   its size in points, the right way up
//   turn            0, 90, 180 or 270: how far it's turned clockwise on screen (only items placed
//                   before you turned the file with ↻ are turned; new ones are always upright)

// The size an item takes up on screen: turned sideways, its width and height swap
function screenSize(item) {
  return item.turn % 180 === 0 ? [item.width, item.height] : [item.height, item.width];
}

// "Signature", "Signature", "Text", ... button clicks. With the keyboard (no mouse position),
// the item goes straight into the middle of the page you're looking at.
addSignatureButton.addEventListener("click", async (event) => {
  const byKeyboard = event.detail === 0;
  if (!currentSignature && !(await newSignature())) return;
  startPlacing("signature", byKeyboard);
});
changeSignatureButton.addEventListener("click", async () => {
  if (await newSignature()) startPlacing("signature", false);
});
addTextButton.addEventListener("click", () => startPlacing("text", false));
addDateButton.addEventListener("click", () => startPlacing("date", false));

// Make a new signature in the signature window. Returns false if you cancelled.
async function newSignature() {
  const run = editRun;
  preparingSignature = true;
  editorDone.disabled = true;
  try {
    const picture = await chooseSignature();
    if (!picture || run !== editRun || !editor.open) return false;
    await useSignature(picture);
    if (run !== editRun || !editor.open) return false;
    showTools();
    if (!currentSignature) setHint("Your signature couldn't be opened. Please make another one.", true);
    return Boolean(currentSignature);
  } finally {
    if (run === editRun) {
      preparingSignature = false;
      editorDone.disabled = false;
    }
  }
}

// Use this signature picture from now on (we need its shape, so wait for the browser to read it)
async function useSignature(picture) {
  const image = new Image();
  image.src = picture;
  try {
    await image.decode();
    currentSignature = { picture, aspect: image.naturalWidth / image.naturalHeight };
  } catch (error) {
    currentSignature = null; // a damaged saved picture: you'll be asked to make a new one
  }
}

// Get ready to put something on a page with the next click or tap
function startPlacing(kind, rightAway) {
  if (savingEdits) return;
  if (placing) stopPlacing(); // switching to another tool just changes what the next tap places
  selectItem(null);
  placing = kind;
  editor.classList.add("placing");
  cancelPlacement.hidden = false;
  setEditorMessage("");
  // While placing, a tap on an item you already placed must not grab it instead
  for (const item of editItems) item.element.inert = true;
  if (kind === "signature") {
    itemTextRow.hidden = true;
    if (rightAway) {
      const spot = spotInView();
      placeItem("signature", spot.page, spot.x, spot.y, true);
      return;
    }
    setHint("Tap the document to place your signature.");
  } else {
    // Text and dates: type (or check) the words first
    itemTextRow.hidden = false;
    if (kind === "date") itemText.value = todaysDate();
    else if (itemText.value === todaysDate()) itemText.value = "";
    setHint("Type the " + kind + ", then tap the document to place it. Press Enter to place it in the middle.");
    itemText.focus();
    itemText.select();
  }
}

function stopPlacing() {
  const wasPlacing = Boolean(placing);
  placing = null;
  editor.classList.remove("placing");
  cancelPlacement.hidden = true;
  if (wasPlacing) {
    for (const item of editItems) item.element.inert = false;
    setEditorMessage("");
  }
}

function cancelPendingItem() {
  const tool = placing === "signature" ? addSignatureButton : placing === "date" ? addDateButton : addTextButton;
  stopPlacing();
  itemTextRow.hidden = true;
  itemText.value = "";
  setHint("Stopped. Add a signature, text or date with the buttons above.");
  tool.focus();
}
cancelPlacement.addEventListener("click", cancelPendingItem);

// Today's date, written the way this device writes dates (like 12/11/2026 or 11/12/2026)
function todaysDate() {
  return new Date().toLocaleDateString();
}

// Put an item on a page, at x and y (page points). centered: put its middle there (from the keyboard);
// otherwise it's where you clicked: signatures are centered there, text starts there.
function placeItem(kind, pageIndex, x, y, centered = false) {
  const view = editPages[pageIndex].view;
  let item;
  if (kind === "signature") {
    item = makeItem({ kind, picture: currentSignature.picture, page: pageIndex, turn: 0 });
    // A comfortable signature size: up to 160 points (about 5.6 cm) wide and 60 points tall
    const aspect = currentSignature.aspect;
    item.width = Math.min(160, view.width * 0.4, 60 * aspect);
    item.height = item.width / aspect;
  } else {
    const words = itemText.value.trim();
    if (!words) {
      setHint("Type the " + (kind === "date" ? "date" : "text") + " first, then click or tap the page.", true);
      itemText.focus();
      return;
    }
    const written = writeText(words, TEXT_FONT, "#000000");
    item = makeItem({ kind, picture: written.toDataURL("image/png"), text: words, page: pageIndex, turn: 0 });
    item.height = 18; // about 11-point letters
    item.width = item.height * written.width / written.height;
  }
  if (kind !== "signature" && !centered) x += item.width / 2 - 4; // text starts where you clicked
  item.x = x;
  item.y = y;
  keepOnPage(item);
  layoutItem(item);
  stopPlacing();
  // With a form, signing makes the answers permanent (so they can't be changed after you signed),
  // unless you've chosen yourself. We say so, because it's easy to miss.
  const madePermanent = kind === "signature" && !flattenRow.hidden && !flattenTouched && !flattenBox.checked;
  if (madePermanent) flattenBox.checked = true;
  selectItem(item);
  item.element.focus({ preventScroll: true });
  setHint(placedHelp(item));
  if (madePermanent) setEditorMessage("Because you signed, the form answers will be made permanent in the new copy. Untick “Make form answers permanent” to keep them editable.", "warning");
}

// What to tell you after placing or selecting an item
function placedHelp(item) {
  const name = { signature: "Signature", text: "Text", date: "Date" }[item.kind];
  return name + " added on page " + (item.page + 1) + ". Drag it to move it, drag its corner to resize it. " +
    "Keyboard: arrow keys move it, + and − resize it, Delete removes it.";
}

// Make the element for an item and put it on its page. Returns the item (sizes are set by the caller).
function makeItem(item) {
  const element = document.createElement("div");
  element.className = "placed";
  element.tabIndex = 0;
  element.setAttribute("role", "group");
  element.setAttribute("aria-roledescription", "placed item");
  const label = { signature: "Signature", text: "Text: " + item.text, date: "Date: " + item.text }[item.kind];
  element.setAttribute("aria-label", label + ", on page " + (item.page + 1) +
    ". Arrow keys move it, plus and minus resize it, Delete removes it.");

  const picture = document.createElement("img");
  picture.src = item.picture;
  picture.alt = "";
  picture.draggable = false;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "placed-remove";
  remove.textContent = "✕";
  remove.setAttribute("aria-label", "Remove this " + (item.kind === "signature" ? "signature" : item.kind === "date" ? "date" : "text"));
  remove.title = "Remove";
  remove.addEventListener("click", () => removeItem(item));
  const corner = document.createElement("span");
  corner.className = "placed-resize";
  corner.title = "Drag to resize";
  element.append(picture, remove, corner);

  // Mouse, finger or pen: drag the item to move it, or its corner to resize it
  element.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target === remove) return;
    event.preventDefault(); // no text selecting or page scrolling while dragging
    selectItem(item);
    element.focus({ preventScroll: true });
    dragItem(event, item, event.target === corner ? "resize" : "move");
  });
  element.addEventListener("keydown", (event) => itemKeys(event, item));
  element.addEventListener("focus", () => selectItem(item));

  item.element = element;
  editPages[item.page].box.append(element);
  editItems.push(item);
  return item;
}

// Put an item where it belongs on its page. Positions are in % of the page, so zooming keeps them right.
function layoutItem(item) {
  const view = editPages[item.page].view;
  const [width, height] = screenSize(item);
  const style = item.element.style;
  style.left = ((item.x - width / 2) / view.width) * 100 + "%";
  style.top = ((item.y - height / 2) / view.height) * 100 + "%";
  style.width = (width / view.width) * 100 + "%";
  style.height = (height / view.height) * 100 + "%";
  // The picture inside is the right-way-up size, turned to fit the box
  const picture = item.element.querySelector("img");
  picture.style.width = (item.width / width) * 100 + "%";
  picture.style.height = (item.height / height) * 100 + "%";
  picture.style.transform = "translate(-50%, -50%) rotate(" + item.turn + "deg)";
}

// Keep an item inside its page (and make it smaller if it's bigger than the page)
function keepOnPage(item) {
  const view = editPages[item.page].view;
  let [width, height] = screenSize(item);
  const shrink = Math.min(1, view.width / width, view.height / height);
  item.width *= shrink;
  item.height *= shrink;
  [width, height] = screenSize(item);
  item.x = Math.min(Math.max(item.x, width / 2), view.width - width / 2);
  item.y = Math.min(Math.max(item.y, height / 2), view.height - height / 2);
}

// Follow the pointer while dragging (until the button or finger is lifted)
function dragItem(event, item, mode) {
  const view = editPages[item.page].view;
  const pointsPerPixel = view.width / editPages[item.page].box.getBoundingClientRect().width;
  const start = { pointerX: event.clientX, pointerY: event.clientY, x: item.x, y: item.y, width: item.width, height: item.height };
  const [startWidth, startHeight] = screenSize(item);
  const left = start.x - startWidth / 2, top = start.y - startHeight / 2; // the corner that stays put when resizing

  const follow = (move) => {
    const dx = (move.clientX - start.pointerX) * pointsPerPixel;
    const dy = (move.clientY - start.pointerY) * pointsPerPixel;
    if (mode === "move") {
      item.x = start.x + dx;
      item.y = start.y + dy;
    } else {
      // Grow or shrink by the bigger of the two movements, keeping the shape.
      // Not smaller than 8 points tall or wide, and not past the edge of the page.
      let grow = Math.max((startWidth + dx) / startWidth, (startHeight + dy) / startHeight);
      grow = Math.max(grow, 8 / Math.min(startWidth, startHeight));
      grow = Math.min(grow, (view.width - left) / startWidth, (view.height - top) / startHeight);
      item.width = start.width * grow;
      item.height = start.height * grow;
      item.x = left + (startWidth * grow) / 2;
      item.y = top + (startHeight * grow) / 2;
    }
    keepOnPage(item);
    layoutItem(item);
  };
  const stop = () => {
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 0); // the click that ends a drag comes straight after
    window.removeEventListener("pointermove", follow);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
  };
  window.addEventListener("pointermove", follow);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}

// The keyboard for a selected item: arrows move it (Shift: bigger steps), + and − resize it, Delete removes it
function itemKeys(event, item) {
  const step = event.shiftKey ? 10 : 1; // points
  const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  if (moves[event.key]) {
    item.x += moves[event.key][0];
    item.y += moves[event.key][1];
  } else if (event.key === "+" || event.key === "=") {
    resizeItem(item, 1.1);
  } else if (event.key === "-" || event.key === "_") {
    resizeItem(item, 1 / 1.1);
  } else if (event.key === "Delete" || event.key === "Backspace") {
    removeItem(item);
    event.preventDefault();
    return;
  } else {
    return;
  }
  event.preventDefault();
  keepOnPage(item);
  layoutItem(item);
}

// Make an item bigger or smaller around its middle (not smaller than 8 points)
function resizeItem(item, factor) {
  const smallest = Math.min(item.width, item.height);
  if (smallest * factor < 8) factor = 8 / smallest;
  item.width *= factor;
  item.height *= factor;
}

function removeItem(item) {
  item.element.remove();
  editItems.splice(editItems.indexOf(item), 1);
  if (selectedItem === item) selectItem(null);
  setHint("Removed. " + (editItems.length === 0 ? "Nothing is added to the pages now." : ""));
  addSignatureButton.focus();
}

// Show which item is selected. Selecting a text box or date shows its words for changing.
function selectItem(item) {
  if (selectedItem === item) return;
  if (selectedItem) selectedItem.element.classList.remove("selected");
  selectedItem = item;
  if (!item) {
    if (!placing) itemTextRow.hidden = true;
    return;
  }
  stopPlacing();
  item.element.classList.add("selected");
  const hasWords = item.kind !== "signature";
  itemTextRow.hidden = !hasWords;
  if (hasWords) itemText.value = item.text;
}

// Typing in the Text box changes the selected text box or date (its letters stay the same size)
itemText.addEventListener("input", () => {
  const item = selectedItem;
  const words = itemText.value.trim();
  if (!item || item.kind === "signature" || !words) return;
  const written = writeText(words, TEXT_FONT, "#000000");
  item.text = words;
  item.picture = written.toDataURL("image/png");
  item.element.querySelector("img").src = item.picture;
  const oldWidth = item.width;
  item.width = item.height * written.width / written.height;
  // Keep its left edge where it was (as you see it, for upright text)
  if (item.turn === 0) item.x += (item.width - oldWidth) / 2;
  const label = (item.kind === "date" ? "Date: " : "Text: ") + words;
  item.element.setAttribute("aria-label", label + ", on page " + (item.page + 1) +
    ". Arrow keys move it, plus and minus resize it, Delete removes it.");
  keepOnPage(item);
  layoutItem(item);
});
itemText.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  if (placing) {
    const spot = spotInView();
    placeItem(placing, spot.page, spot.x, spot.y, true);
  }
  else if (selectedItem) selectedItem.element.focus();
});

// Put back an item saved earlier (its position is in PDF terms; see js/edits.js)
function restoreItem(saved) {
  const page = editPages[saved.page];
  if (!page) return;
  const [x, y] = page.view.convertToViewportPoint(saved.x, saved.y);
  const item = makeItem({
    kind: saved.kind, picture: saved.picture, text: saved.text, page: saved.page,
    x, y, width: saved.width, height: saved.height,
    turn: (((page.view.rotation - saved.angle) % 360) + 360) % 360,
  });
  layoutItem(item);
}

// ---------- Form fields ----------
//
// Each field: { name, kind ("text", "check", "radio" or "choice"), original, answer, options, widgets, inputs }
// A field can show up in more than one place ("widgets"), even on different pages.

// Find the PDF's fillable fields with pdf-lib, with where each one is on its pages
async function readFormFields(file) {
  const info = fileInfo.get(file);
  const doc = await PDFLib.PDFDocument.load(await file.arrayBuffer(), { password: info.password });
  // Which page each annotation (a field's box is one) is on
  const pageOf = new Map();
  doc.getPages().forEach((page, index) => {
    const annotations = page.node.Annots();
    if (!annotations) return;
    for (let i = 0; i < annotations.size(); i++) pageOf.set(String(annotations.get(i)), index);
  });

  const fields = [];
  let form;
  try {
    form = doc.getForm();
  } catch (error) {
    return fields; // a broken form: just sign, no fields
  }
  for (const field of form.getFields()) {
    let kind, original, options = [];
    if (field instanceof PDFLib.PDFTextField) {
      kind = "text";
      original = field.getText() || "";
    } else if (field instanceof PDFLib.PDFCheckBox) {
      kind = "check";
      original = field.isChecked();
    } else if (field instanceof PDFLib.PDFRadioGroup) {
      kind = "radio";
      original = field.getSelected() || "";
      options = field.getOptions();
    } else if (field instanceof PDFLib.PDFDropdown || field instanceof PDFLib.PDFOptionList) {
      kind = "choice";
      original = field.getSelected()[0] || "";
      options = field.getOptions();
    } else {
      continue; // push buttons and digital-signature fields can't be filled in here
    }
    const widgets = [];
    field.acroField.getWidgets().forEach((widget, position) => {
      const ref = doc.context.getObjectRef(widget.dict);
      const page = ref ? pageOf.get(String(ref)) : undefined;
      if (page === undefined) return; // not on any page
      const rect = widget.getRectangle();
      // A radio button's own answer (each round button in a group is one of the choices)
      const option = kind === "radio" ? options[position] || "" : "";
      widgets.push({ page, rect, option });
    });
    if (widgets.length === 0) continue;
    fields.push({
      name: field.getName(),
      label: fieldLabel(field),
      kind, original, options, widgets,
      answer: original,
      readOnly: field.isReadOnly(),
      multiline: kind === "text" && field.isMultiline(),
      maxLength: kind === "text" ? field.getMaxLength() : undefined,
      inputs: [],
    });
  }
  // Put back answers you typed earlier
  const earlier = info.edits ? info.edits.fields : {};
  for (const field of fields) {
    if (field.name in earlier) field.answer = earlier[field.name];
  }
  return fields;
}

// A field's description for screen readers: its tooltip ("TU") if it has one, else its name
function fieldLabel(field) {
  const tooltip = field.acroField.dict.lookup(PDFLib.PDFName.of("TU"));
  const text = tooltip && tooltip.decodeText ? tooltip.decodeText().trim() : "";
  return text || field.getName();
}

// Make the boxes you type into, over each place a field shows up
function makeFieldInputs(field) {
  for (const widget of field.widgets) {
    const page = editPages[widget.page];
    let input;
    if (field.kind === "text") {
      input = document.createElement(field.multiline ? "textarea" : "input");
      if (!field.multiline) input.type = "text";
      if (field.maxLength) input.maxLength = field.maxLength;
      input.autocomplete = "off";
      input.addEventListener("input", () => setAnswer(field, input.value, input));
    } else if (field.kind === "check") {
      input = document.createElement("input");
      input.type = "checkbox";
      input.addEventListener("change", () => setAnswer(field, input.checked, input));
    } else if (field.kind === "radio") {
      input = document.createElement("input");
      input.type = "radio";
      input.name = "editorField-" + editFields.indexOf(field); // one group per field
      input.value = widget.option;
      input.addEventListener("change", () => { if (input.checked) setAnswer(field, widget.option, input); });
    } else {
      input = document.createElement("select");
      for (const option of ["", ...field.options]) input.add(new Option(option || "(none)", option));
      input.addEventListener("change", () => setAnswer(field, input.value, input));
    }
    input.className = "form-field";
    input.disabled = field.readOnly;
    input.setAttribute("aria-label", field.label + (field.kind === "radio" ? ": " + widget.option : "") +
      (field.readOnly ? " (can't be changed)" : ""));
    input.title = field.label;

    // Where it goes: the field's box, in % of the page
    const [x1, y1] = page.view.convertToViewportPoint(widget.rect.x, widget.rect.y); // one corner...
    const [x2, y2] = page.view.convertToViewportPoint(widget.rect.x + widget.rect.width, widget.rect.y + widget.rect.height); // ...and the opposite one
    const left = Math.min(x1, x2), top = Math.min(y1, y2);
    const width = Math.abs(x2 - x1), height = Math.abs(y2 - y1);
    input.style.left = (left / page.view.width) * 100 + "%";
    input.style.top = (top / page.view.height) * 100 + "%";
    input.style.width = (width / page.view.width) * 100 + "%";
    input.style.height = (height / page.view.height) * 100 + "%";
    // Letters about as big as the box allows (12 points at most), scaled with the page (--k, see layoutPages)
    const letters = Math.max(6, Math.min(12, (field.multiline ? 12 : height * 0.7)));
    input.style.setProperty("--letters", String(letters));
    page.box.append(input);
    field.inputs.push(input);
  }
  showAnswer(field);
}

// You changed an answer: remember it, and show it in the field's other places too
function setAnswer(field, answer, from) {
  field.answer = answer;
  showAnswer(field, from);
}

function showAnswer(field, except = null) {
  field.inputs.forEach((input, index) => {
    if (input === except) return;
    if (field.kind === "text") input.value = field.answer;
    else if (field.kind === "check") input.checked = field.answer;
    else if (field.kind === "radio") input.checked = field.answer !== "" && field.widgets[index].option === field.answer;
    else input.value = field.answer;
  });
}

flattenBox.addEventListener("change", () => { flattenTouched = true; });

// ---------- Done, Cancel, Start over ----------

// Saved edits can be present without any new changes in this session.
function editorChanged() {
  return openingEdits !== null && JSON.stringify(collectEdits()) !== openingEdits;
}

// An answer can appear in several places. Warn only if none of its boxes is included.
function hasExcludedEdits() {
  return editItems.some((item) => !editPages[item.page].included) ||
    editFields.some((field) => field.answer !== field.original &&
      field.widgets.every((widget) => !editPages[widget.page].included));
}

// Freeze the editor while writing the copy, so late taps cannot change the saved work.
function setEditorSaving(saving) {
  savingEdits = saving;
  editorDone.disabled = saving;
  editorCancel.disabled = saving;
  editorClear.disabled = saving;
  editorPages.inert = saving;
  editor.querySelector(".editor-top").inert = saving;
  flattenBox.disabled = saving;
}

// Gather everything into the form saved in info.edits (see js/edits.js)
function collectEdits() {
  const items = editItems.map((item) => {
    const view = editPages[item.page].view;
    const [x, y] = view.convertToPdfPoint(item.x, item.y);
    return {
      kind: item.kind, picture: item.picture, text: item.text, page: item.page,
      x, y, width: item.width, height: item.height,
      angle: (((view.rotation - item.turn) % 360) + 360) % 360,
    };
  });
  const fields = {};
  for (const field of editFields) {
    if (field.answer !== field.original) fields[field.name] = field.answer;
  }
  return { items, fields, flatten: !flattenRow.hidden && flattenBox.checked };
}

editorDone.addEventListener("click", async () => {
  if (savingEdits || preparingSignature || openingEdits === null) return;
  if (placing) {
    setEditorMessage("Tap the document to place your " + placing + ", or choose Cancel placement before pressing Done.");
    return;
  }
  if (hasExcludedEdits() && !window.confirm("Some edits are only on pages you left out. They won’t appear in the new copy. Choose Cancel to check the pages, or OK to keep these edits for later.")) return;
  if (!editorChanged()) {
    editor.close(); // no new edit object, so a current preview stays current
    return;
  }
  const file = editFile;
  const run = editRun;
  const info = fileInfo.get(file);
  const edits = collectEdits();
  setEditorSaving(true);
  setEditorMessage("");
  editorHint.textContent = "Saving your changes...";
  try {
    // Don't publish half-saved edits to the list or invalidate a preview on failure.
    if (hasEdits(edits)) {
      const bytes = await applyEdits(file, edits);
      if (run !== editRun) return;
      info.edits = edits;
      info.editedBytes = { edits, making: Promise.resolve(bytes) };
    } else {
      delete info.edits;
      delete info.editedBytes;
    }
  } catch (error) {
    if (run === editRun) {
      setEditorSaving(false);
      editorHint.textContent = "";
      setEditorMessage("Your changes couldn't be saved. " + error.message);
    }
    return;
  }
  if (run !== editRun) return;
  setEditorSaving(false);
  editor.close();
  const hadResult = Boolean(currentResult);
  showList();
  queuePdfThumbnail(file);
  if (!jobPlan().problem) {
    const next = outputFormat.value === "pdf" ? "Create your PDF to download it."
      : "Press “" + combineButton.textContent + "” to download the result.";
    setStatus("Changes applied. " + next + (hadResult ? " " + STALE_RESULT_MESSAGE : ""));
  }
});

// Ask before discarding work, not just because a window was opened.
function cancelEditing() {
  if (savingEdits) return;
  if (editorChanged() && !window.confirm("Discard your changes to the new copy? Your original PDF stays unchanged. Choose Cancel to keep editing.")) return;
  editor.close();
}
editorCancel.addEventListener("click", cancelEditing);
editor.addEventListener("cancel", (event) => {
  event.preventDefault();
  if (savingEdits) return;
  // Escape stops placement first; a second Escape requests closing the editor.
  if (placing) cancelPendingItem();
  else cancelEditing();
});

// Start over: take everything off the pages and put the form answers back as they were
editorClear.addEventListener("click", () => {
  if (savingEdits || openingEdits === null) return;
  if (hasEdits(collectEdits()) && !window.confirm("Start over on the new copy? This removes added items and restores the original form answers. Your original PDF stays unchanged. Choose Cancel to keep editing.")) return;
  for (const item of [...editItems]) item.element.remove();
  editItems = [];
  selectItem(null);
  stopPlacing();
  itemTextRow.hidden = true;
  for (const field of editFields) setAnswer(field, field.original);
  flattenBox.checked = false;
  flattenTouched = false;
  itemText.value = "";
  setEditorMessage("");
  setHint("Everything you added was taken off. Click Done to keep the PDF as it was, or add something new.");
});

// Keep Ctrl+Z (undo in the list) and Ctrl+V (paste files) for this window, not the list behind it
editor.addEventListener("keydown", (event) => event.stopPropagation());
editor.addEventListener("paste", (event) => event.stopPropagation());

// However the window closed, tidy up and put the keyboard focus back on the row's button
editor.addEventListener("close", () => {
  if (editor.open) return;
  const file = editFile;
  clearEditor();
  const button = [...fileList.querySelectorAll("button.sign-fill")].find((b) => b._file === file);
  if (button) button.focus();
});

// Forget everything the window was showing, and stop any work still going on
function clearEditor() {
  editRun++;
  openingEdits = null;
  preparingSignature = false;
  setEditorSaving(false);
  if (pageObserver) pageObserver.disconnect();
  pageObserver = null;
  for (const page of editPages) {
    if (page.picture && page.picture.src) URL.revokeObjectURL(page.picture.src);
  }
  if (editLoading) editLoading.destroy(); // close the PDF and stop pdf.js's background worker
  editLoading = null;
  editPages = [];
  editItems = [];
  editFields = [];
  selectedItem = null;
  stopPlacing();
  itemTextRow.hidden = true;
  itemText.value = "";
  editorPages.innerHTML = "";
  setEditorMessage("");
  editFile = null;
}
