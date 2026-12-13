// Undo for Remove (✕) and Clear all: a small bar at the bottom says "Removed report.pdf" with an Undo button.
// (All the js/ files share one set of names; index.html loads them in order.)

const undoBar = document.getElementById("undoBar");
const undoMessage = document.getElementById("undoMessage");
const undoButton = document.getElementById("undoButton");

// What the last Remove or Clear all took away, so Undo can put it back (null when there's nothing to undo).
// It's a list of { file, info, index }: the file, everything we knew about it
// (password, pages, turn, tiny picture...), and where it was in the list.
let lastRemoved = null;
let lastOrder = null; // Sort only needs a copy of the order, not the files themselves.
let undoTimer = null;

// Show a message in the bar for some seconds, with or without the Undo button
function showUndoBar(message, withButton, seconds) {
  undoMessage.textContent = message; // the message area is "polite": screen readers read it out
  undoButton.hidden = !withButton;
  undoBar.classList.add("showing");
  hideUndoBarLater(seconds);
}

function hideUndoBarLater(seconds) {
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndoBar, seconds * 1000);
}

// Hide the bar. After that, the removed files are forgotten for good.
function hideUndoBar() {
  clearTimeout(undoTimer);
  lastRemoved = null;
  lastOrder = null;
  undoMessage.textContent = "";
  undoButton.hidden = true;
  undoBar.classList.remove("showing");
}

// Called (from js/list.js) after files are taken out of the list. Only the latest one can be undone.
function offerUndo(removed, message) {
  lastOrder = null;
  lastRemoved = removed;
  showUndoBar(message, true, 8);
}

// Share the same eight-second opportunity and keyboard shortcut with Sort.
function offerSortUndo(before) {
  lastRemoved = null;
  lastOrder = before;
  showUndoBar("Sorted A–Z. Undo to restore your order.", true, 8);
}

function undoRemove() {
  if (jobRunning) return;
  if (lastOrder) {
    // Keep files added since the sort, as well as any edits or turns made since.
    const added = selectedFiles.filter((file) => !lastOrder.includes(file));
    selectedFiles = lastOrder.filter((file) => fileInfo.has(file)).concat(added);
    lastOrder = null;
    const returnToSort = document.activeElement === undoButton;
    showList();
    showUndoBar("Previous order restored.", false, 3);
    if (returnToSort) sortButton.focus();
    return;
  }
  if (!lastRemoved) return;
  const removed = lastRemoved;
  lastRemoved = null;
  // From the top of the list down, each file goes back into its old spot
  // (or at the end, if the list is shorter now)
  for (const { file, info, index } of removed) {
    selectedFiles.splice(Math.min(index, selectedFiles.length), 0, file);
    fileInfo.set(file, info);
  }
  showList();
  showUndoBar(removed.length === 1 ? removed[0].file.name + " is back" : removed.length + " files are back", false, 3);
}

undoButton.addEventListener("click", undoRemove);

// Ctrl+Z (⌘Z on a Mac) also undoes, unless you're typing in a box (then it undoes your typing)
document.addEventListener("keydown", (event) => {
  const undoKeys = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z";
  if (undoKeys && !jobRunning && (lastRemoved || lastOrder) && !typingInTextBox() && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    undoRemove();
  }
});

// Keep the bar up while the mouse is over it or you've tabbed to the Undo button
undoBar.addEventListener("mouseenter", () => clearTimeout(undoTimer));
undoBar.addEventListener("focusin", () => clearTimeout(undoTimer));
const keepGoing = () => {
  if (undoBar.classList.contains("showing")) hideUndoBarLater(4);
};
undoBar.addEventListener("mouseleave", keepGoing);
undoBar.addEventListener("focusout", keepGoing);
