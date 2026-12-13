// The output choice and the main button. Loaded last, so everything else is ready.
// (All the js/ files share one set of names; index.html loads them in order.)

// ---------- The output choice and the main button ----------

// Change the labels and show or hide the options that apply when you pick a different output
function updateOutputOptions() {
  const mode = outputFormat.value;
  const makesPdf = mode === "pdf" || mode === "split";
  const long = mode === "long"; // one long picture
  pageSizeRow.hidden = !makesPdf;
  splitModeRow.hidden = mode !== "split";
  updateSplitOptions();
  longFormatRow.hidden = !long;
  qualityRow.hidden = !(mode === "jpg" || (long && longFormatSelect.value === "jpg"));
  sharpnessRow.hidden = !(convertsToImages() || long);
  if (mode === "pdf") outputExtension.textContent = ".pdf";
  else if (long) outputExtension.textContent = "." + longFormatSelect.value; // ".jpg" or ".png"
  else outputExtension.textContent = ".zip";
  outputHint.textContent = {
    pdf: "",
    split: "(used for 2 or more results; a single result keeps its own name)",
    png: "(used for 2 or more pictures; a single picture keeps its own name)",
    jpg: "(used for 2 or more pictures; a single picture keeps its own name)",
    long: "",
  }[mode];
  combineButton.textContent = {
    pdf: "Combine into one PDF",
    split: "Split into separate PDFs",
    png: "Convert to PNG",
    jpg: "Convert to JPG",
    long: "Make one long picture",
  }[mode];
  markChosenTile(); // light up the matching "What do you want to do?" tile (js/tiles.js)
  updatePdfOptions(); // the "More options" for PDF results (js/pdf-options.js)
  setStatus("");
  showList();
}
outputFormat.addEventListener("change", updateOutputOptions);

// "Split each PDF": show the box that goes with the choice, and a hint saying what the numbers mean
function updateSplitOptions() {
  const how = splitModeSelect.value; // "pages", "every" or "ranges"
  splitEveryRow.hidden = how !== "every";
  splitRangesRow.hidden = how !== "ranges";
  splitHint.textContent = {
    pages: "Every page you've chosen becomes its own PDF.",
    every: "Counts the pages you've chosen in each PDF's Pages box (all pages if it's empty). " +
      "For example, 2 gives a file with the first 2 of them, then the next 2, and so on.",
    ranges: "Use the page numbers of the original PDF: 1-3, 4-10, 11- (11- means 11 to the end) " +
      "makes 3 files. Each range becomes one PDF. Pages in no range, or left out in the Pages box, aren't used.",
  }[how];
  checkSplitRanges();
}
splitModeSelect.addEventListener("change", () => {
  updateSplitOptions();
  setStatus("");
});

// Mark the ranges box red while what's typed can't be read (whether it fits each PDF is checked when you split)
function checkSplitRanges() {
  try {
    parseRanges(splitRanges.value, Infinity, "1-3, 4-10, 11-");
    splitRanges.classList.remove("invalid");
    splitRanges.title = "";
  } catch (error) {
    splitRanges.classList.add("invalid");
    splitRanges.title = error.message;
  }
}
splitRanges.addEventListener("input", checkSplitRanges);
longFormatSelect.addEventListener("change", updateOutputOptions); // JPG or PNG for the long picture

qualityRange.addEventListener("input", () => {
  qualityValue.textContent = qualityRange.value + "%";
});

// This runs every time you click the main button.
combineButton.addEventListener("click", async () => {
  if (selectedFiles.length === 0) {
    setStatus("Please add at least one file first.", true);
    return;
  }

  closeResult({ quietly: true }); // put away the last result's preview (js/results.js)
  setStatus("Working...");
  combineButton.disabled = true; // stop double-clicks while working
  try {
    if (outputFormat.value === "pdf") {
      await combineToPdf();
    } else if (outputFormat.value === "split") {
      await splitToPdfs();
    } else if (outputFormat.value === "long") {
      await makeLongPicture();
    } else {
      await convertImages();
    }
  } catch (error) {
    setStatus("Something went wrong: " + error.message, true);
  } finally {
    showList(); // turns the button back on
  }
});

// At the start: put back your settings from last time (see js/settings.js), then set up the
// options to match and draw the list once, so the "No files yet" hint shows
restoreSettings();
qualityValue.textContent = qualityRange.value + "%";
updateOutputOptions();
