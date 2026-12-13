// Remembering your settings (Output, page size, JPG quality, sharpness, skip preview) for your next visit.
// They're kept in this browser's "localStorage", a small notebook each website gets on your computer.
// Files, file names, passwords and the "Save as" name are never stored.
// (All the js/ files share one set of names; index.html loads them in order.)

// The settings to remember, by the id of their control on the page.
// To remember another setting, add its id here. (Never add anything private.)
// The split ranges box (splitRanges) is left out on purpose: ranges fit one particular PDF.
const REMEMBERED_SETTINGS = ["outputFormat", "pageSizeSelect", "qualityRange", "sharpnessSelect", "longFormatSelect",
  "splitModeSelect", "splitEvery",
  // The PDF options (js/pdf-options.js). Not the watermark words or the lock: a lock without its password
  // (which is never stored) would only get in the way next time.
  "compressSelect", "samePageSizeSelect", "pageNumbersSelect", "pageNumberStyleSelect", "bookmarksCheckbox",
  // "Download straight away, without a preview" (js/results.js)
  "skipPreview"];
const SETTINGS_KEY = "pdfGlueSettings";

// Read a control's value: checkboxes are true/false, everything else is text
function settingValue(control) {
  return control.type === "checkbox" ? control.checked : control.value;
}

// Write down every remembered setting
function saveSettings() {
  const values = {};
  for (const id of REMEMBERED_SETTINGS) {
    const control = document.getElementById(id);
    if (control) values[id] = settingValue(control);
    // Strong changes what people can do with the PDF. Ask them to pick it each visit.
    if (id === "compressSelect" && values[id] === "strong") values[id] = "off";
  }
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(values));
  } catch (error) {
    // Some browsers don't allow storage (private windows, pages opened from a folder).
    // That's fine: the page works the same, it just won't remember.
  }
}

// Put back the settings from last time. main.js calls this before drawing the page.
function restoreSettings() {
  let values;
  try {
    values = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
  } catch (error) {
    return; // no storage, or nothing sensible saved: keep the normal settings
  }
  for (const id of REMEMBERED_SETTINGS) {
    const control = document.getElementById(id);
    const value = id === "compressSelect" && values[id] === "strong" ? "off" : values[id];
    if (!control || value === undefined) continue;
    if (control.type === "checkbox") {
      control.checked = value === true;
    } else if (control.tagName === "SELECT") {
      // Only use a saved choice that's still in the list (a newer version might have changed the choices)
      if ([...control.options].some((option) => option.value === value)) control.value = value;
    } else {
      control.value = String(value); // sliders keep the value within their own limits
    }
  }
}

// Reset the native controls to their HTML defaults, including private, unsaved fields.
// Assigning values directly avoids saving the defaults back into storage.
document.getElementById("resetOutputSettings").addEventListener("click", () => {
  if (jobRunning) return;
  for (const control of settingsControls) {
    if (control.type === "checkbox") control.checked = control.defaultChecked;
    else if (control.tagName === "SELECT") {
      const initial = [...control.options].findIndex((option) => option.defaultSelected);
      control.selectedIndex = initial < 0 ? 0 : initial;
    } else control.value = control.defaultValue;
  }
  lockPasswordBox.type = "password";
  lockShowButton.textContent = "Show";
  lockShowButton.setAttribute("aria-pressed", "false");
  automaticName = outputName.defaultValue;
  nameWasTyped = false;
  try { localStorage.removeItem(SETTINGS_KEY); } catch (error) { /* storage is optional */ }
  const hadResult = Boolean(currentResult);
  updateOutputOptions();
  if (!hadResult && !jobPlan().problem) setStatus("Output settings reset. Check your choices, then create your result.");
});

// Save whenever one of them changes
for (const id of REMEMBERED_SETTINGS) {
  const control = document.getElementById(id);
  if (control) {
    control.addEventListener("change", saveSettings);
    control.addEventListener("input", saveSettings); // sliders, while you drag them
  }
}
