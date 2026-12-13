// Tests for the "What do you want to do?" tiles, the logo and app icons, and the empty-list picture.
if (!window.__extraLoaded_lookTiles) {
  window.__extraLoaded_lookTiles = true;

  const tiles = () => [...taskTiles.querySelectorAll(".tile")];
  const tileFor = (value) => tiles().find((tile) => tile.dataset.value === value);
  const checkedValues = () => tiles().filter((tile) => tile.getAttribute("aria-checked") === "true").map((tile) => tile.dataset.value);
  const pressKey = (key) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

  test("tiles: one tile for every Output choice, in the same order", async (h) => {
    h.equal(tiles().map((tile) => tile.dataset.value), [...outputFormat.options].map((option) => option.value), "tile values");
    h.ok(!tasksSection.hidden, "the tiles should be showing");
    h.ok(document.getElementById("outputFormatRow").hidden, "the plain Output list should be hidden once the tiles are there");
    for (const tile of tiles()) {
      h.ok(tile.querySelector(".tile-title").textContent.trim() !== "", "a tile has no title");
      h.ok(tile.querySelector("svg"), "a tile has no picture");
    }
    h.equal(tileFor("pdf").querySelector(".tile-title").textContent, "Make one PDF", "first tile title");
    h.equal(checkedValues(), ["pdf"], "the chosen tile at the start");
  });

  test("tiles: they are a labelled radio group that screen readers can name", async (h) => {
    h.equal(taskTiles.getAttribute("role"), "radiogroup", "group role");
    h.equal(document.getElementById(taskTiles.getAttribute("aria-labelledby")).textContent, "What do you want to do?", "group name");
    for (const tile of tiles()) {
      h.equal(tile.getAttribute("role"), "radio", "tile role");
      const name = document.getElementById(tile.getAttribute("aria-labelledby"));
      const description = document.getElementById(tile.getAttribute("aria-describedby"));
      h.ok(name && name.textContent && tile.contains(name), "a tile's name is missing");
      h.ok(description && tile.contains(description), "a tile's description is missing");
    }
    // Only the chosen tile is reachable with Tab
    h.equal(tiles().filter((tile) => tile.tabIndex === 0).map((tile) => tile.dataset.value), ["pdf"], "tiles reachable with Tab");
  });

  test("tiles: clicking a tile changes the output and the main button", async (h) => {
    tileFor("split").click();
    h.equal(outputFormat.value, "split", "Output after clicking Split");
    h.equal(combineButton.textContent, "Split into separate PDFs", "button text");
    h.equal(outputExtension.textContent, "", "no file ending until we know if it's one file or a ZIP");
    h.equal(checkedValues(), ["split"], "chosen tile");

    tileFor("jpg").click();
    h.equal(combineButton.textContent, "Convert to JPG", "button text");
    h.ok(!qualityRow.hidden, "the JPG quality slider should show");
    h.equal(tileFor("jpg").tabIndex, 0, "the chosen tile is reachable with Tab");
    h.equal(tileFor("pdf").tabIndex, -1, "other tiles are reached with the arrow keys");
  });

  test("tiles: changing the Output list in code updates the tiles", async (h) => {
    h.output("png"); // sets outputFormat.value and sends "change", like the other tests do
    h.equal(checkedValues(), ["png"], "chosen tile after h.output");
    // Code that sets the value and then calls updateOutputOptions directly
    outputFormat.value = "split";
    updateOutputOptions();
    h.equal(checkedValues(), ["split"], "chosen tile after updateOutputOptions");
  });

  test("tiles: arrow keys, Home and End move between tiles and pick them", async (h) => {
    const values = [...outputFormat.options].map((option) => option.value);
    tileFor("pdf").focus();
    pressKey("ArrowRight");
    h.equal(outputFormat.value, values[1], "Right arrow picks the next tile");
    h.equal(document.activeElement, tileFor(values[1]), "Right arrow moves the focus too");
    h.equal(combineButton.textContent, "Split into separate PDFs", "button text follows the arrow keys");
    pressKey("ArrowDown");
    h.equal(outputFormat.value, values[2], "Down arrow picks the next tile");
    pressKey("ArrowUp");
    pressKey("ArrowLeft");
    h.equal(outputFormat.value, values[0], "Up and Left go back");
    pressKey("ArrowLeft");
    h.equal(outputFormat.value, values[values.length - 1], "Left on the first tile wraps to the last");
    pressKey("ArrowRight");
    h.equal(outputFormat.value, values[0], "Right on the last tile wraps to the first");
    pressKey("End");
    h.equal(outputFormat.value, values[values.length - 1], "End picks the last tile");
    pressKey("Home");
    h.equal(outputFormat.value, values[0], "Home picks the first tile");
    h.equal(document.activeElement, tileFor(values[0]), "focus follows Home");
  });

  test("tiles: a new Output choice gets its own tile, using its text when it has no data- details", async (h) => {
    const option = document.createElement("option");
    option.value = "test-choice";
    option.textContent = "Test choice (something new to try)";
    outputFormat.append(option);
    buildTiles();
    h.equal(tiles().length, outputFormat.options.length, "number of tiles");
    const tile = tileFor("test-choice");
    h.ok(tile, "the new choice has no tile");
    h.equal(tile.querySelector(".tile-title").textContent, "Test choice", "title from the option text");
    h.equal(tile.querySelector(".tile-text").textContent, "Something new to try", "description from the bracket");
    h.ok(tile.querySelector("svg .paper"), "the new tile gets the plain page picture");
    tile.click();
    h.equal(outputFormat.value, "test-choice", "clicking the new tile picks it");
    h.equal(checkedValues(), ["test-choice"], "chosen tile");
  });

  test("look: logo, app icons and the empty-list picture", async (h) => {
    h.ok(document.querySelector("h1 svg.logo"), "the logo next to the title is missing");
    h.equal(document.querySelector("h1").textContent.trim(), "PDF Glue", "the title text");
    const icon = document.querySelector('link[rel="icon"]').getAttribute("href");
    h.ok(icon.startsWith("data:image/svg+xml,"), "the favicon should be an SVG written into the page");
    const touchIcon = document.querySelector('link[rel="apple-touch-icon"]').getAttribute("href");
    h.ok(touchIcon.startsWith("data:image/png;base64,"), "the home-screen icon should be a PNG written into the page");
    // The home-screen icon must be a real 180×180 picture
    const picture = await h.image(Uint8Array.from(atob(touchIcon.split(",")[1]), (c) => c.charCodeAt(0)));
    h.equal([picture.width, picture.height], [180, 180], "home-screen icon size");
    // The favicon must be a working picture too
    const favicon = new Image();
    favicon.src = icon;
    await favicon.decode();
    h.ok(favicon.naturalWidth > 0, "the favicon doesn't load");

    const empty = fileList.querySelector("li.empty");
    h.ok(empty && empty.querySelector("svg.empty-picture"), "the empty-list picture is missing");
    h.ok(empty.textContent.includes("No files yet"), "the empty-list words are missing");
    await h.add(await h.pdf("one.pdf", [{}]));
    h.ok(!fileList.querySelector(".empty-picture"), "the picture should go away once there are files");
  });

  test("single file: the tiles work when opened from a folder", async (h) => {
    h.equal(tiles().length, outputFormat.options.length, "number of tiles");
    tileFor("png").click();
    h.equal(combineButton.textContent, "Convert to PNG", "button text");
    h.ok(document.querySelector('link[rel="icon"]').href.startsWith("data:"), "favicon");
  }, { page: "single" });
}
