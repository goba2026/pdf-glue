// The output choice and the main button. Loaded last, so everything else is ready.
// (All the js/ files share one set of names; index.html loads them in order.)

// ---------- The output choice and the main button ----------

// Change the labels and show or hide the options that apply when you pick a different output
function updateOutputOptions() {
  const mode = outputFormat.value;
  const makesPdf = mode === "pdf" || mode === "split";
  pageSizeRow.hidden = !makesPdf;
  qualityRow.hidden = mode !== "jpg";
  sharpnessRow.hidden = !convertsToImages();
  outputExtension.textContent = mode === "pdf" ? ".pdf" : ".zip";
  outputHint.textContent = {
    pdf: "",
    split: "(used for 2 or more results; a single result keeps its own name)",
    png: "(used for 2 or more pictures; a single picture keeps its own name)",
    jpg: "(used for 2 or more pictures; a single picture keeps its own name)",
  }[mode];
  combineButton.textContent = {
    pdf: "Combine into one PDF",
    split: "Split into separate PDFs",
    png: "Convert to PNG",
    jpg: "Convert to JPG",
  }[mode];
  markChosenTile(); // light up the matching "What do you want to do?" tile (js/tiles.js)
  setStatus("");
  showList();
}
outputFormat.addEventListener("change", updateOutputOptions);

qualityRange.addEventListener("input", () => {
  qualityValue.textContent = qualityRange.value + "%";
});

// This runs every time you click the main button.
combineButton.addEventListener("click", async () => {
  if (selectedFiles.length === 0) {
    setStatus("Please add at least one file first.", true);
    return;
  }

  setStatus("Working...");
  combineButton.disabled = true; // stop double-clicks while working
  try {
    if (outputFormat.value === "pdf") {
      await combineToPdf();
    } else if (outputFormat.value === "split") {
      await splitToPdfs();
    } else {
      await convertImages();
    }
  } catch (error) {
    setStatus("Something went wrong: " + error.message, true);
  } finally {
    showList(); // turns the button back on
  }
});

// Draw the list once at the start so the "No files yet" hint shows
showList();
