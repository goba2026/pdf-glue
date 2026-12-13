// The "What do you want to do?" tiles at the top of the page.
// (All the js/ files share one set of names; index.html loads them in order.)
//
// The tiles are a friendlier way to use the Output list (<select id="outputFormat"> in index.html).
// That list stays the one true record of what you picked: clicking a tile just changes the list
// and tells the rest of the page about it, exactly as if you had picked from the list yourself.
// There is one tile for every <option> in the list, so a new option gets a tile automatically.

const tasksSection = document.getElementById("tasks");
const taskTiles = document.getElementById("taskTiles");
const outputFormatRow = document.getElementById("outputFormatRow");
const changeToolButton = document.getElementById("changeTool");
const currentTool = document.getElementById("currentTool");

// CSS shows this shorter version only on narrow screens with files.
function updateToolSummary() {
  currentTool.textContent = outputFormat.selectedOptions[0].dataset.title;
  if (!selectedFiles.length) setToolChoicesOpen(false);
}
function setToolChoicesOpen(open) {
  tasksSection.classList.toggle("choosing-tool", open);
  changeToolButton.setAttribute("aria-expanded", String(open));
  changeToolButton.setAttribute("aria-label", open ? "Close tool choices" : "Change tool");
  changeToolButton.textContent = open ? "Close" : "Change";
}
changeToolButton.addEventListener("click", () => {
  if (jobRunning) return;
  const open = !tasksSection.classList.contains("choosing-tool");
  setToolChoicesOpen(open);
  if (open) taskTiles.querySelector('[aria-checked="true"]').focus();
});

// Little pictures for the tiles, drawn with SVG (shapes described in text, so no image files).
// An <option> picks one with data-icon="name". "page" is used when there's no match.
// class="paper" parts are filled with the card color (see .tile svg in css/style.css).
const TILE_ICONS = {
  // A stack of pages: several files glued into one
  combine: '<g transform="rotate(-12 12 15)"><rect class="back" x="4" y="3" width="17" height="23" rx="3"/>' +
    '<path class="ink" d="M8 9h8M8 13h6"/></g>' +
    '<g transform="rotate(6 19 18)"><path class="paper" d="M13 5h10l6 6v16a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z"/>' +
    '<path class="back" d="M23 5v4a2 2 0 0 0 2 2h4z"/>' +
    '<path class="ink" d="M14.5 15h10m-10 4h10m-10 4h6"/></g>',
  // Two pages coming apart, with a dotted cutting line between them
  split: '<g transform="rotate(-10 7 16)"><rect class="paper" x="1" y="6" width="12" height="21" rx="2.5"/>' +
    '<path class="ink" d="M4.5 12h5M4.5 16h5M4.5 20h3"/></g>' +
    '<g transform="rotate(10 25 16)"><rect class="back" x="19" y="6" width="12" height="21" rx="2.5"/>' +
    '<path class="ink" d="M22.5 12h5M22.5 16h5M22.5 20h3"/></g>' +
    '<path class="cut" d="M16 2v28" stroke-dasharray="2 3"/>',
  // A picture (sun and hills) with a little PNG or JPG label
  png: pictureIcon("PNG"),
  jpg: pictureIcon("JPG"),
  // One tall picture made of pages stacked top to bottom
  long: '<rect class="paper" x="6" y="1" width="18" height="30" rx="3"/>' +
    '<rect class="back" x="8" y="3" width="14" height="7" rx="1.3"/>' +
    '<rect class="back" x="8" y="12" width="14" height="7" rx="1.3"/>' +
    '<rect class="back" x="8" y="21" width="14" height="8" rx="1.3"/>' +
    '<circle class="white" cx="12" cy="6" r="1.5"/>' +
    '<path class="white" d="m8 18 4-4 3 3 3-3 4 4v1H8zm0 10 4-4 2 2 3-3 5 5v1H8z"/>' +
    '<path class="cut" d="M28.5 5v22m-2.5-3 2.5 3 2.5-3"/>',
  // A plain page, for any choice without its own picture
  page: '<path class="paper" d="M8 3h11l6 6v18a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M19 3v6h6"/>',
};

// The picture used for PNG and JPG: a framed picture with the format written on a tag
function pictureIcon(label) {
  return '<g transform="rotate(-6 15 15)">' +
    '<rect class="back" x="2" y="4" width="26" height="23" rx="3.5"/>' +
    '<circle class="white" cx="10" cy="11" r="2.7"/>' +
    '<path class="paper" d="m2 21 6-5q2-2 4 0l3 3 6-7q1.5-1.5 3 0l4 4v7.5a3.5 3.5 0 0 1-3.5 3.5h-19A3.5 3.5 0 0 1 2 23.5z"/></g>' +
    '<rect class="deep tag" x="11" y="18" width="20" height="12" rx="3"/>' +
    '<text x="21" y="26.5" text-anchor="middle">' + label + '</text>';
}

// Make one tile for one <option>. A tile is a button that behaves like a radio button
// (role="radio"), so screen readers say "Combine into one PDF, radio button, 1 of 4, checked".
function makeTile(option, number) {
  // The option's text is used when it doesn't say otherwise, e.g. "One PDF (glue everything together)"
  // becomes the title "One PDF" and the description "glue everything together".
  const text = option.textContent.trim();
  const bracket = text.indexOf("(");
  const title = option.dataset.title || (bracket > 0 ? text.slice(0, bracket).trim() : text);
  let description = option.dataset.description || (bracket > 0 ? text.slice(bracket + 1).replace(/\)$/, "").trim() : "");
  description = description.charAt(0).toUpperCase() + description.slice(1); // start with a capital letter
  const icon = TILE_ICONS[option.dataset.icon] || TILE_ICONS[option.value] || TILE_ICONS.page;

  const tile = document.createElement("button");
  tile.type = "button";
  tile.className = "tile";
  tile.setAttribute("role", "radio");
  tile.dataset.value = option.value; // which option this tile picks
  // The title is the tile's name; the description is read out after it
  tile.setAttribute("aria-labelledby", "tileTitle" + number);
  tile.setAttribute("aria-describedby", "tileText" + number);
  tile.innerHTML =
    '<svg class="tile-icon" viewBox="0 0 32 32" aria-hidden="true">' + icon + "</svg>" +
    '<span class="tile-words"><span class="tile-title"></span><span class="tile-text"></span></span>';
  // textContent (not innerHTML) for the words, so any text shows exactly as written
  tile.querySelector(".tile-title").textContent = title;
  tile.querySelector(".tile-title").id = "tileTitle" + number;
  tile.querySelector(".tile-text").textContent = description;
  tile.querySelector(".tile-text").id = "tileText" + number;

  tile.addEventListener("click", () => {
    if (jobRunning) return;
    chooseTile(tile);
    if (changeToolButton.offsetWidth) {
      setToolChoicesOpen(false);
      changeToolButton.focus();
    }
  });
  return tile;
}

// Make all the tiles (one per option), show them, and hide the plain Output list
function buildTiles() {
  taskTiles.innerHTML = "";
  [...outputFormat.options].forEach((option, number) => taskTiles.append(makeTile(option, number)));
  tasksSection.hidden = false;
  outputFormatRow.hidden = true; // still there and still in charge, just not shown
  markChosenTile();
}

// Light up the tile that matches the Output list. updateOutputOptions (js/main.js) calls this
// whenever the choice changes, so the tiles always agree with the list.
function markChosenTile() {
  for (const tile of taskTiles.children) {
    const chosen = tile.dataset.value === outputFormat.value;
    tile.setAttribute("aria-checked", chosen ? "true" : "false");
    // Only the chosen tile can be reached with Tab; the arrow keys move between tiles
    tile.tabIndex = chosen ? 0 : -1;
  }
}

// Pick the choice a tile stands for
function chooseTile(tile) {
  if (jobRunning) return;
  if (outputFormat.value !== tile.dataset.value) {
    outputFormat.value = tile.dataset.value;
    // Tell the rest of the page, just like picking from the list does
    outputFormat.dispatchEvent(new Event("change"));
  }
  markChosenTile();
}

// Arrow keys move to the next or previous tile and pick it (like normal radio buttons).
// Home and End jump to the first and last tile.
taskTiles.addEventListener("keydown", (event) => {
  if (jobRunning) return;
  if (event.key === "Escape" && changeToolButton.offsetWidth) {
    setToolChoicesOpen(false);
    changeToolButton.focus();
    return;
  }
  const tiles = [...taskTiles.children];
  const current = tiles.indexOf(document.activeElement);
  if (current === -1) return;
  let next;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (current + 1) % tiles.length;
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (current - 1 + tiles.length) % tiles.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = tiles.length - 1;
  else return; // any other key: let it do its normal thing
  event.preventDefault(); // stop the arrow keys scrolling the page
  chooseTile(tiles[next]);
  tiles[next].focus();
});

buildTiles();
