// The output choice, the main button and the checks before a job starts.
// This file loads last, so all the other controls and helpers are ready.

const outputLabel = document.querySelector('label[for="outputName"]');
const fixProblemButton = document.getElementById("fixProblem");
const jobHint = document.getElementById("jobHint");
const settingsControls = [...document.querySelectorAll(".settings-panel input, .settings-panel select")];
let previousProblem = "";
let automaticName = outputName.defaultValue;
let nameWasTyped = false;

// These options depend on the tool AND on what's actually in the list.
function updateOutputOptions() {
  const mode = outputFormat.value;
  const makesPdf = mode === "pdf" || mode === "split";
  const empty = selectedFiles.length === 0;
  const hasPdf = selectedFiles.some((file) => fileInfo.get(file).kind === "pdf");
  const hasImage = selectedFiles.some((file) => fileInfo.get(file).kind === "image");
  pageSizeRow.hidden = !makesPdf || (!empty && !hasImage);
  splitModeRow.hidden = mode !== "split" || (!empty && !hasPdf);
  longFormatRow.hidden = mode !== "long";
  qualityRow.hidden = !(mode === "jpg" || (mode === "long" && longFormatSelect.value === "jpg"));
  sharpnessRow.hidden = !((convertsToImages() || mode === "long") && (empty || hasPdf));
  qualityValue.textContent = qualityRange.value + "%";
  updateSplitOptions();
  updatePdfOptions();
  markChosenTile();
  updateToolSummary();
  updateAction();
}

// The first choice selects pages. The second divides those pages into files.
function updateSplitOptions() {
  const how = splitModeSelect.value;
  splitEveryRow.hidden = how !== "every";
  splitRangesRow.hidden = how !== "ranges";
  splitHint.textContent = {
    pages: "Every page you've chosen becomes its own PDF.",
    every: "Counts the pages you've chosen in each PDF's Pages box (all pages if it's empty). " +
      "For example, 2 gives a file with the first 2 of them, then the next 2, and so on.",
    ranges: "Use original page numbers. For example, 1-2, 3-5 makes two PDFs: pages 1–2 and pages 3–5. Only pages you included are used. A final dash means through the last page.",
  }[how];
  const byRanges = outputFormat.value === "split" && how === "ranges";
  for (const label of fileList.querySelectorAll(".page-range > .note:first-child")) {
    label.textContent = byRanges ? "Pages to include" : "Pages";
  }
  checkSplitRanges();
}

function checkSplitRanges() {
  let problem = "";
  try {
    parseRanges(splitRanges.value, Infinity, "1-3, 4-10, 11-");
  } catch (error) {
    problem = error.message;
  }
  showSplitError(problem);
}

function showSplitError(problem) {
  splitRanges.classList.toggle("invalid", Boolean(problem));
  splitRanges.setAttribute("aria-invalid", String(Boolean(problem)));
  splitRanges.title = problem;
  document.getElementById("splitError").textContent = problem;
}

// Work out what we can make without reading the files a second time.
// A missing count means we don't yet know whether a ZIP will be needed.
function jobPlan() {
  const mode = outputFormat.value;
  const plan = { count: null, checking: false, problem: "", file: null, field: null, signed: false, singleName: "" };
  if (!selectedFiles.length) return plan;
  for (const file of selectedFiles) {
    const info = fileInfo.get(file);
    if (info.state === "checking") {
      plan.checking = true;
      continue;
    }
    if (info.state !== "ok" || (info.kind === "pdf" && !info.pages)) {
      plan.file = file;
      if (info.state === "locked" || info.state === "wrongPassword") {
        plan.problem = info.state === "wrongPassword"
          ? "The password for " + file.name + " is wrong. Try again and click Unlock, or remove the file."
          : file.name + " is password-protected. Type its password in the list and click Unlock, or remove the file.";
        plan.field = "password";
      } else {
        plan.problem = "Remove or replace " + file.name + " to continue. It couldn't be read.";
        plan.field = "Remove";
      }
      return plan;
    }
  }
  if (plan.checking) return plan;

  if (mode === "split") {
    const problem = checkSplitChoice();
    if (problem) {
      plan.problem = "Nothing was split. " + problem;
      plan.field = splitModeSelect.value === "every" ? splitEvery : splitRanges;
      return plan;
    }
  }

  let count = 0;
  for (const file of selectedFiles) {
    const info = fileInfo.get(file);
    if (info.kind === "image") {
      count++;
      plan.singleName = baseNameOf(file);
      continue;
    }
    let chosen;
    try {
      chosen = parsePageRange(info.pageRange, info.pages);
    } catch (error) {
      plan.problem = file.name + ": " + error.message + " Correct the Pages box or leave it blank for all pages.";
      plan.file = file;
      plan.field = "pages";
      return plan;
    }
    if (mode === "split") {
      try {
        const groups = groupsForSplit(chosen, info.pages);
        count += groups.length;
        if (groups.length === 1) plan.singleName = splitFileName(baseNameOf(file), groups[0], info.pages).slice(0, -4);
      } catch (error) {
        plan.problem = "Nothing was split. " + file.name + ": " + error.message;
        plan.field = splitRanges;
        return plan;
      }
    } else {
      count += chosen.length;
      if (chosen.length === 1) {
        const number = String(chosen[0] + 1).padStart(String(info.pages).length, "0");
        plan.singleName = baseNameOf(file) + "-page-" + number;
      }
    }
    if (info.edits) plan.signed ||= info.edits.items.some((item) => item.kind === "signature" && chosen.includes(item.page));
  }
  plan.count = mode === "pdf" || mode === "long" ? 1 : count;
  if ((mode === "pdf" || mode === "split") && lockCheckbox.checked && lockPasswordBox.value === "") {
    plan.problem = 'Please type the password to lock the PDF with, or untick "Lock with a password".';
    plan.field = lockPasswordBox;
  }
  return plan;
}

// Keep the familiar automatic names until someone types a name of their own.
function updateDownloadName(plan) {
  const mode = outputFormat.value;
  const multiple = plan.count > 1;
  const separate = mode === "split" || convertsToImages();
  let ending = mode === "long" ? "." + longFormatSelect.value : ".pdf";
  if (separate) ending = !plan.count ? "" : multiple ? ".zip" : mode === "split" ? ".pdf" : "." + mode;
  outputLabel.textContent = multiple ? "ZIP file name" : "Save as";
  outputExtension.textContent = ending;
  outputExtension.hidden = !ending;
  if (outputName.value !== automaticName) nameWasTyped = true;
  if (!nameWasTyped) {
    automaticName = separate && plan.count === 1 ? plan.singleName : outputName.defaultValue;
    if (outputName.value !== automaticName) outputName.value = automaticName;
  }
  outputHint.textContent = "";
  if (multiple) {
    const what = mode === "split" ? "PDFs" : mode.toUpperCase() + " pictures";
    outputHint.textContent = "You’ll download one ZIP containing " + plan.count + " " + what + ". Open it to get the " + (mode === "split" ? "PDFs." : "pictures.");
  } else if (separate && !plan.count) {
    outputHint.textContent = "Add readable files and choose pages to see the download type.";
  }
}

// A redraw can change readiness, but must never unlock a running job.
function updateAction() {
  const plan = jobPlan();
  const mode = outputFormat.value;
  const onePdf = selectedFiles.length === 1 && fileInfo.get(selectedFiles[0]).kind === "pdf";
  combineButton.textContent = {
    pdf: onePdf ? (plan.signed ? "Create signed PDF" : "Create PDF") : "Combine into one PDF",
    split: "Split into separate PDFs",
    png: "Convert to PNG",
    jpg: "Convert to JPG",
    long: "Make one long picture",
  }[mode];
  updateDownloadName(plan);
  updateProtectionNote();
  updateEditNotes();
  if (mode === "split" && splitModeSelect.value === "ranges") {
    showSplitError(plan.field === splitRanges ? plan.problem : "");
  }
  // A click while checking is welcome: runJob waits for those checks below.
  combineButton.disabled = jobRunning || !selectedFiles.length || Boolean(plan.file && plan.field !== "pages");
  combineButton.setAttribute("aria-disabled", String(combineButton.disabled || Boolean(plan.problem)));
  combineButton.setAttribute("aria-busy", String(jobRunning));
  fixProblemButton.hidden = jobRunning || !plan.problem;
  fixProblemButton.textContent = plan.file ? "Show file" : "Review setting";
  if (jobRunning) return;
  jobHint.textContent = plan.checking && !plan.problem ? "Checking your files. You can press the button now and we’ll wait for them." : "";
  const stale = checkCurrentResult();
  if (plan.problem) {
    const problem = (stale || status.textContent.includes(STALE_RESULT_MESSAGE) ? STALE_RESULT_MESSAGE + " " : "") + plan.problem;
    if (status.textContent !== problem) setStatus(problem, true);
    previousProblem = problem;
  } else if (previousProblem) {
    if (status.textContent === previousProblem) setStatus(previousProblem.includes(STALE_RESULT_MESSAGE) ? STALE_RESULT_MESSAGE : "");
    previousProblem = "";
  }
}

// Take the user straight to the row or option that needs attention.
function showProblem(plan) {
  let target = plan.field;
  if (plan.file) {
    const row = fileList.children[selectedFiles.indexOf(plan.file)];
    if (!row) return;
    target = [...row.querySelectorAll("input, button")].find((control) => control._field === plan.field);
  }
  if (!target) return;
  if (target === lockPasswordBox) pdfOptions.open = true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center" });
}
fixProblemButton.addEventListener("click", () => showProblem(jobPlan()));

// Listen to the controls themselves, including changes made by the tool tiles.
// Opening a disclosure or showing a password doesn't change any setting.
for (const control of settingsControls) {
  const changed = () => {
    if (jobRunning) return;
    if (control === outputName) nameWasTyped = true;
    updateOutputOptions();
  };
  control.addEventListener("input", changed);
  control.addEventListener("change", changed);
}

// Inert keeps the list and tools out of the tab order during processing.
// Disable the settings too, but leave the progress message readable.
function setJobRunning(running) {
  jobRunning = running;
  tasksSection.inert = running;
  document.querySelector(".files-panel").inert = running;
  for (const control of settingsControls) control.disabled = running;
  for (const button of document.querySelectorAll(".settings-panel button:not(#combineButton)")) button.disabled = running;
  jobHint.textContent = "";
  showList();
}

// The four public job functions use this same gate, even when called directly.
async function runJob(makeResult) {
  if (jobRunning) return;
  if (!selectedFiles.length) {
    setStatus("Please add at least one file first.", true);
    return;
  }
  let plan = jobPlan();
  if (plan.problem) {
    updateAction();
    showProblem(plan);
    return;
  }
  closeResult({ quietly: true });
  setJobRunning(true);
  setStatus("Working...");
  let blocked = null;
  try {
    if (plan.checking) {
      await Promise.all(selectedFiles.map((file) => fileInfo.get(file).check));
      plan = jobPlan();
      if (plan.problem || plan.checking) {
        blocked = plan;
        return;
      }
    }
    updateAction(); // the checks may have supplied the final name and page count
    await makeResult();
  } catch (error) {
    setStatus("Something went wrong: " + error.message, true);
  } finally {
    setJobRunning(false);
    if (blocked) {
      if (blocked.checking && !blocked.problem) setStatus("Your files are still being checked. Please try again in a moment.", true);
      else showProblem(blocked);
    }
  }
}

combineButton.addEventListener("click", () => {
  if (outputFormat.value === "pdf") return combineToPdf();
  if (outputFormat.value === "split") return splitToPdfs();
  if (outputFormat.value === "long") return makeLongPicture();
  return convertImages();
});

// Start with the remembered choices, then draw the empty list and its controls.
restoreSettings();
showList();

// The phone bar grows with large text and long messages. Reserve its actual height.
const actionBar = document.querySelector(".run");
if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--run-height", actionBar.offsetHeight + "px");
  }).observe(actionBar);
}
