// Tests for the "One long picture" output: everything stacked top to bottom into one JPG or PNG.
if (!window.__extraLoaded_longPicture) {
  window.__extraLoaded_longPicture = true;

  const RED = [255, 0, 0], BLUE = [0, 0, 255], GREEN = [0, 153, 0], YELLOW = [255, 255, 0], WHITE = [255, 255, 255];

  // A picture filled with one color
  const solid = (h, name, width, height, color, type) =>
    h.picture(name, width, height, (c, w, hh) => { c.fillStyle = color; c.fillRect(0, 0, w, hh); }, type);

  // Click the main button; fail unless it worked. Gives the message, file name and file.
  async function runWithMessage(h) {
    const result = await h.run();
    h.ok(!result.isError, "Expected success, but got: " + result.message);
    h.equal(result.downloads.length, 1, "number of downloads");
    return { message: result.message, ...result.downloads[0] };
  }

  // The color of the pixel at x (0 to 1 across) and y (in pixels from the top)
  const at = (picture, x, y) => picture.pixel(x, (y + 0.5) / picture.height);

  test("long picture: pages and pictures are stacked in list order, all the same width (PNG)", async (h) => {
    // A 144-point page is 300 pixels wide at Normal sharpness (150 dpi), so 300 is the widest piece
    await h.add(
      await solid(h, "red.png", 200, 100, "#ff0000"),
      await h.pdf("doc.pdf", [{ size: [144, 72], color: [0, 0, 1] }, { size: [144, 72], color: [0, 0.6, 0] }]),
    );
    h.output("long");
    h.equal(combineButton.textContent, "Make one long picture", "main button text");
    h.ok(!longFormatRow.hidden, "the JPG/PNG choice should show");
    h.ok(!sharpnessRow.hidden, "the sharpness choice should show");
    h.ok(pageSizeRow.hidden, "the page size choice should be hidden");
    longFormatSelect.value = "png";
    longFormatSelect.dispatchEvent(new Event("change"));
    h.equal(outputExtension.textContent, ".png", "Save as extension");
    h.ok(qualityRow.hidden, "the JPG quality slider should be hidden for PNG");

    const result = await runWithMessage(h);
    h.equal(result.name, "combined.png", "file name");
    h.equal(result.message, "Done! Your download should start.", "message (nothing was shrunk)");
    const bytes = await h.bytes(result.blob);
    h.equal([...bytes.slice(1, 4)].map((b) => String.fromCharCode(b)).join(""), "PNG", "it really is a PNG");

    const picture = await h.image(result.blob);
    // 3 pieces of 300 x 150 (the 200 x 100 picture is stretched to 300 wide), with 4-pixel gaps
    h.equal([picture.width, picture.height], [300, 3 * 150 + 2 * 4], "size");
    h.color(at(picture, 0.5, 75), RED, "the picture comes first");
    h.color(at(picture, 0.95, 75), RED, "the picture fills the whole width");
    h.color(at(picture, 0.5, 152), WHITE, "white gap after the picture");
    h.color(at(picture, 0.5, 154 + 5), BLUE, "then page 1 (blue bar on top)");
    h.color(at(picture, 0.5, 154 + 75), WHITE, "middle of page 1");
    h.color(at(picture, 0.5, 308 + 5), GREEN, "then page 2 (green bar on top)");
  });

  test("long picture: moving files in the list changes the order", async (h) => {
    await h.add(await solid(h, "red.png", 50, 50, "#ff0000"), await solid(h, "blue.png", 50, 50, "#0000ff"));
    h.clickRowButton(1, "Move up");
    h.output("long");
    const picture = await h.image((await h.runOk()).blob);
    h.equal([picture.width, picture.height], [50, 104], "size");
    h.color(at(picture, 0.5, 25), BLUE, "top piece");
    h.color(at(picture, 0.5, 80), RED, "bottom piece");
  });

  test("long picture: JPG is the default, uses the Save as name and the quality slider", async (h) => {
    await h.add(await solid(h, "a.png", 60, 40, "#ffff00"), await solid(h, "b.png", 60, 40, "#0000ff"));
    h.output("long");
    h.equal(outputExtension.textContent, ".jpg", "Save as extension");
    h.ok(!qualityRow.hidden, "the JPG quality slider should show");
    outputName.value = "holiday.png"; // the wrong extension typed by hand is replaced
    const result = await runWithMessage(h);
    h.equal(result.name, "holiday.jpg", "file name");
    const bytes = await h.bytes(result.blob);
    h.equal([bytes[0], bytes[1]], [0xff, 0xd8], "it really is a JPG");
    const picture = await h.image(result.blob);
    h.equal([picture.width, picture.height], [60, 84], "size");
    h.color(at(picture, 0.5, 20), YELLOW, "top piece");
    h.color(at(picture, 0.5, 64), BLUE, "bottom piece");
  });

  test("long picture: the turn button and sideways phone photos are applied", async (h) => {
    // Both end up 20 wide and 40 tall with red on top
    await h.add(await h.redBluePicture("turned.png", 40, 20), await h.jpegWithOrientation("phone.jpg", 40, 20, 6));
    h.clickRowButton(0, "Turn 90° clockwise");
    h.output("long");
    longFormatSelect.value = "png";
    const picture = await h.image((await h.runOk()).blob);
    h.equal([picture.width, picture.height], [20, 84], "size");
    h.color(at(picture, 0.5, 4), RED, "turned picture: top");
    h.color(at(picture, 0.5, 36), BLUE, "turned picture: bottom");
    h.color(at(picture, 0.5, 48), RED, "phone photo: top");
    h.color(at(picture, 0.5, 80), BLUE, "phone photo: bottom");
  });

  test("long picture: page ranges pick and order pages, and turning applies to PDF pages", async (h) => {
    const colors = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    await h.add(await h.pdf("three.pdf", colors.map((color) => ({ size: [144, 72], color }))));
    h.type(h.pagesBox(0), "3, 1");
    h.clickRowButton(0, "Turn 90° clockwise");
    h.output("long");
    longFormatSelect.value = "png";
    const picture = await h.image((await h.runOk()).blob);
    // Each 300 x 150 page turns into 150 x 300, so the bar along the top moves to the right side
    h.equal([picture.width, picture.height], [150, 604], "size");
    h.color(at(picture, 0.97, 150), BLUE, "page 3 first, bar on the right");
    h.color(at(picture, 0.1, 150), WHITE, "left side of page 3");
    h.color(at(picture, 0.97, 304 + 150), RED, "then page 1");
  });

  test("long picture: a very long result is shrunk to fit, with a message", async (h) => {
    // 6 pages of 200 x 2000 points are 417 x 4167 pixels each: about 25,000 tall, too tall for browsers
    const colors = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
    await h.add(await h.pdf("tall.pdf", colors.map((color) => ({ size: [200, 2000], color }))));
    h.output("long");
    const result = await runWithMessage(h);
    h.ok(result.message.includes("made smaller to fit"), "should say it was shrunk, got: " + result.message);
    const picture = await h.image(result.blob);
    h.ok(picture.height <= 16000, "height " + picture.height + " should be at most 16000");
    h.ok(picture.height > 15000, "height " + picture.height + " should use most of the room");
    h.ok(picture.width < 417 && picture.width > 200, "width " + picture.width + " should shrink in step");
    // Each page (plus its gap) is about a sixth of the picture; check the bar at the top of each
    for (let i = 0; i < 6; i++) {
      const expected = colors[i].map((value) => value * 255);
      h.color(picture.pixel(0.5, i / 6 + 0.005), expected, "page " + (i + 1) + " top bar");
    }
  });

  test("long picture: a very big result is kept under 16 million pixels", async (h) => {
    // 3 pages of 1000 x 1000 points at High sharpness would be 4,000+ pixels square each
    await h.add(await h.pdf("big.pdf", [{ size: [1000, 1000] }, { size: [1000, 1000] }, { size: [1000, 1000] }]));
    h.output("long");
    sharpnessSelect.value = "300";
    const result = await runWithMessage(h);
    h.ok(result.message.includes("made smaller to fit"), "should say it was shrunk, got: " + result.message);
    const picture = await h.image(result.blob);
    h.ok(picture.width * picture.height <= 16000000, `${picture.width} x ${picture.height} is too many pixels`);
    h.ok(picture.width < 4000 && picture.width > 2000, "width " + picture.width);
  });

  test("long picture: locked PDFs and bad page ranges are explained, nothing downloads", async (h) => {
    await h.add(await h.fixture("locked.pdf"), await h.pdf("two.pdf", [{}, {}]));
    h.type(h.pagesBox(1), "7");
    h.output("long");
    const refused = await h.run();
    h.ok(refused.isError, "should be an error");
    h.ok(refused.message.includes("locked.pdf is password-protected"), "should explain the lock first, got: " + refused.message);
    h.equal(refused.downloads.length, 0, "nothing should download");
    await h.unlock(0, "hunter2");
    const stillRefused = await h.run();
    h.ok(stillRefused.isError && stillRefused.message.includes('"7"'), "then the bad range, got: " + stillRefused.message);
    h.type(h.pagesBox(1), "2");
    h.ok((await h.runOk()).blob.size > 0, "should work after fixing both");
  });

  test("single file: one long picture works when opened from a folder", async (h) => {
    await h.add(await solid(h, "red.png", 300, 150, "#ff0000"), await h.pdf("doc.pdf", [{ size: [144, 72], color: [0, 0, 1] }]));
    h.output("long");
    const picture = await h.image((await h.runOk()).blob);
    h.equal([picture.width, picture.height], [300, 304], "size");
    h.color(at(picture, 0.5, 75), RED, "the picture first");
    h.color(at(picture, 0.5, 159), BLUE, "then the page");
  }, { page: "single" });
}
