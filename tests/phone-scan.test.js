// Tests for scanning paper with the camera (js/scan.js).
// They make pretend phone photos: a sheet of paper lying on a wooden table, photographed at a slant,
// with uneven light. The sheet has a black frame, a black title bar at the top, gray lines of
// "writing" and a red box at the bottom right, so we can check where everything ends up.
if (!window.__extraLoaded_phoneScan) {
  window.__extraLoaded_phoneScan = true;

  // The sheet: 850 × 1100 (the shape of US Letter paper)
  const SHEET_W = 850, SHEET_H = 1100;
  function drawSheet() {
    const canvas = document.createElement("canvas");
    canvas.width = SHEET_W;
    canvas.height = SHEET_H;
    const c = canvas.getContext("2d");
    c.fillStyle = "#f7f5ef";                                   // slightly warm white paper
    c.fillRect(0, 0, SHEET_W, SHEET_H);
    c.strokeStyle = "#111"; c.lineWidth = 12;                  // frame, 3% in from the edge
    c.strokeRect(SHEET_W * 0.03, SHEET_H * 0.03, SHEET_W * 0.94, SHEET_H * 0.94);
    c.fillStyle = "#111";                                      // title bar, near the top
    c.fillRect(SHEET_W * 0.1, SHEET_H * 0.08, SHEET_W * 0.8, SHEET_H * 0.06);
    c.fillStyle = "#555";                                      // lines of "writing"
    for (let i = 0; i < 12; i++) c.fillRect(SHEET_W * 0.1, SHEET_H * (0.22 + i * 0.045), SHEET_W * (i % 3 === 2 ? 0.5 : 0.8), 9);
    c.fillStyle = "#d01010";                                   // red box, bottom right
    c.fillRect(SHEET_W * 0.7, SHEET_H * 0.8, SHEET_W * 0.2, SHEET_H * 0.12);
    return c.getImageData(0, 0, SHEET_W, SHEET_H);
  }

  // A pretend photo, width × height pixels. The sheet is turned by tilt = [x, y, z] degrees,
  // shifted by shift = [x, y] and `distance` away from a camera like a phone's.
  // Returns the canvas and where the sheet's corners are (fractions, top-left first, clockwise).
  function paperPhotoCanvas({ width = 900, height = 1200, tilt = [18, -10, 7], shift = [0, 0], distance = 1.75, light = 0.35, noPaper = false } = {}) {
    const sheet = drawSheet();
    const f = 0.9 * Math.max(width, height); // the camera's zoom, in pixels
    const cx = width / 2, cy = height / 2;
    const [ax, ay, az] = tilt.map((d) => d * Math.PI / 180);
    // Turning: around x, then y, then z
    const rx = [[1, 0, 0], [0, Math.cos(ax), -Math.sin(ax)], [0, Math.sin(ax), Math.cos(ax)]];
    const ry = [[Math.cos(ay), 0, Math.sin(ay)], [0, 1, 0], [-Math.sin(ay), 0, Math.cos(ay)]];
    const rz = [[Math.cos(az), -Math.sin(az), 0], [Math.sin(az), Math.cos(az), 0], [0, 0, 1]];
    const times = (a, b) => a.map((row) => b[0].map((_, j) => row.reduce((s, v, k) => s + v * b[k][j], 0)));
    const r = times(rz, times(ry, rx));
    const across = [r[0][0], r[1][0], r[2][0]], down = [r[0][1], r[1][1], r[2][1]];
    const middle = [shift[0], shift[1], distance];
    const sw = 0.85, sh = 1.1; // the sheet's real size
    const project = (u, v) => { // u, v from 0 to 1 across and down the sheet
      const X = (u - 0.5) * sw, Y = (v - 0.5) * sh;
      const p = [0, 1, 2].map((i) => middle[i] + X * across[i] + Y * down[i]);
      return [(f * p[0] / p[2] + cx) / width, (f * p[1] / p[2] + cy) / height];
    };
    const corners = [project(0, 0), project(1, 0), project(1, 1), project(0, 1)];

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const image = context.createImageData(width, height);
    const out = image.data;
    let seed = 12345;
    const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const det = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // Which point of the sheet's flat surface does this pixel see? (Solve middle + X·across + Y·down = s·ray)
        const ray = [(x + 0.5 - cx) / f, (y + 0.5 - cy) / f, 1];
        const minusRay = ray.map((v) => -v), minusMiddle = middle.map((v) => -v);
        const below = det(across, down, minusRay);
        const X = det(minusMiddle, down, minusRay) / below, Y = det(across, minusMiddle, minusRay) / below;
        const u = X / sw + 0.5, v = Y / sh + 0.5;
        let rgb;
        if (!noPaper && u >= 0 && u < 1 && v >= 0 && v < 1) {
          const i = (Math.floor(v * SHEET_H) * SHEET_W + Math.floor(u * SHEET_W)) * 4;
          rgb = [sheet.data[i], sheet.data[i + 1], sheet.data[i + 2]];
        } else {
          // Wood: brown with wavy grain
          const grain = 18 * Math.sin(y * 0.045 + 3 * Math.sin(x * 0.012)) + 8 * Math.sin(x * 0.3 + y * 0.01);
          rgb = [105 + grain, 70 + grain * 0.7, 45 + grain * 0.5];
        }
        // Uneven light: darker toward the bottom left, plus a little camera noise
        const shade = 1 - light * (0.6 * (1 - x / width) + 0.4 * (y / height));
        const noise = (random() - 0.5) * 10;
        const o = (y * width + x) * 4;
        for (let ch = 0; ch < 3; ch++) out[o + ch] = rgb[ch] * shade + noise;
        out[o + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
    return { canvas, corners };
  }

  async function canvasToFile(canvas, name, type = "image/jpeg") {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.92));
    return new File([blob], name, { type });
  }

  async function paperPhoto(name = "photo.jpg", options) {
    const { canvas, corners } = paperPhotoCanvas(options);
    return { file: await canvasToFile(canvas, name), corners, canvas };
  }

  // Wait until something is true (checking every 30 ms), or fail after a while
  async function waitFor(h, check, what, seconds = 15) {
    for (let i = 0; i < seconds * 33; i++) {
      if (check()) return;
      await h.sleep(30);
    }
    throw new Error("Timed out waiting for " + what);
  }

  // "Take" photos: hand them to the Scan paper box as if chosen, and wait for the corner screen
  async function choosePhotos(h, ...files) {
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    scanInput.files = transfer.files;
    scanInput.dispatchEvent(new Event("change"));
    await waitFor(h, () => scanEditor.open && scanEditor.dataset.step === "corners", "the corner screen");
  }

  function pickLook(look) {
    const choice = document.querySelector(`input[name="scanLook"][value="${look}"]`);
    choice.checked = true;
    choice.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // On the corner screen: press Next, pick a look, press Done, and return the finished file
  async function finish(h, look = "original", turns = 0) {
    const before = selectedFiles.length;
    scanNextButton.click();
    h.equal(scanEditor.dataset.step, "look", "step after Next");
    pickLook(look);
    for (let i = 0; i < turns; i++) scanTurnButton.click();
    scanDoneButton.click();
    await waitFor(h, () => selectedFiles.length > before, "the scan to be added to the list");
    await h.settle();
    return selectedFiles[selectedFiles.length - 1];
  }

  function cornersClose(h, actual, expected, tolerance, what) {
    actual.forEach(([x, y], k) => {
      const [ex, ey] = expected[k];
      h.ok(Math.abs(x - ex) < tolerance && Math.abs(y - ey) < tolerance,
        `${what}: ${SCAN_CORNER_NAMES[k]} corner should be near ${ex.toFixed(3)}, ${ey.toFixed(3)} but was ${x.toFixed(3)}, ${y.toFixed(3)}`);
    });
  }

  // Is this pixel paper (light and not brown) rather than wood?
  function isPaper(pixel) {
    const [r, g, b] = pixel;
    return (r + g + b) / 3 > 120 && r - b < 40;
  }

  // Checks that a finished page shows the sheet the right way up and filling it
  function checkUprightSheet(h, picture, what) {
    h.ok(Math.abs(picture.width / picture.height - SHEET_W / SHEET_H) < 0.03,
      `${what}: shape should be ${(SHEET_W / SHEET_H).toFixed(3)} (width ÷ height) but was ${(picture.width / picture.height).toFixed(3)} (${picture.width}×${picture.height})`);
    for (const [x, y] of [[0.012, 0.012], [0.988, 0.012], [0.988, 0.988], [0.012, 0.988], [0.5, 0.012], [0.012, 0.5]]) {
      h.ok(isPaper(picture.pixel(x, y)), `${what}: the edge at ${x}, ${y} should be paper, not table (got ${picture.pixel(x, y).slice(0, 3)})`);
    }
    h.ok(picture.darkPixels(0.3, 0.09, 0.4, 0.04) > 0.8 * 0.4 * 0.04 * picture.width * picture.height, `${what}: the title bar should be at the top`);
    h.ok(picture.darkPixels(0.01, 0.4, 0.05, 0.2) > 0, `${what}: the frame should be near the left edge`);
    h.ok(picture.darkPixels(0.94, 0.4, 0.05, 0.2) > 0, `${what}: the frame should be near the right edge`);
    const red = picture.pixel(0.8, 0.86);
    h.ok(red[0] > red[1] + 60 && red[0] > red[2] + 60, `${what}: the red box should be at the bottom right (got ${red.slice(0, 3)})`);
  }

  test("phone scan: finds the corners of slanted pages", async (h) => {
    const cases = [
      { tilt: [18, -10, 7] },
      { tilt: [-12, 15, -20], shift: [0.1, -0.05], width: 1200, height: 900, distance: 1.9 },
      { tilt: [28, 0, 0], distance: 1.6 },   // tipped back: the top looks narrower than the bottom
      { tilt: [0, 0, 3], distance: 2.2 },    // nearly straight on, far away
    ];
    for (const [n, options] of cases.entries()) {
      const { canvas, corners } = paperPhotoCanvas(options);
      const found = findPageCorners(canvas);
      h.ok(found, `photo ${n + 1}: the page should be found`);
      cornersClose(h, found, corners, 0.012, `photo ${n + 1}`);
    }
  });

  test("phone scan: Scan paper opens the camera, and the corner screen starts on the page", async (h) => {
    let opened = 0;
    scanInput.click = () => opened++;
    scanButton.click();
    h.equal(opened, 1, "times the camera was opened");
    h.equal(scanInput.getAttribute("capture"), "environment", "the box asks for the back camera");
    const { file, corners } = await paperPhoto();
    await choosePhotos(h, file);
    h.equal(scanTitle.textContent, "Scan 1", "window title");
    h.ok(scanHint.textContent.includes("found the page"), "hint: " + scanHint.textContent);
    cornersClose(h, scan.corners, corners, 0.015, "starting corners");
    // The dots sit on the corners on screen too
    const frame = scanFrame.getBoundingClientRect();
    const dot = scanHandles[2].getBoundingClientRect();
    h.ok(Math.abs(dot.left + dot.width / 2 - (frame.left + corners[2][0] * frame.width)) < 6, "the bottom-right dot is on the corner");
    h.equal(document.activeElement, scanNextButton, "Next has the keyboard focus");
  });

  test("phone scan: straightens the page to the right shape, upright, filling the picture", async (h) => {
    await choosePhotos(h, (await paperPhoto()).file);
    const file = await finish(h, "original");
    h.equal(file.name, "Scan 1.jpg", "name");
    h.equal(file.type, "image/jpeg", "type");
    h.ok(!scanEditor.open, "the window should close after Done");
    checkUprightSheet(h, await h.image(file), "straightened page");
    h.equal(h.names(), ["Scan 1.jpg"], "the list");
  });

  test("phone scan: a page photographed from the side keeps its true shape", async (h) => {
    // Strongly tipped: the near edge looks much longer than the far edge
    await choosePhotos(h, (await paperPhoto("side.jpg", { tilt: [-8, 32, 4], distance: 1.7 })).file);
    checkUprightSheet(h, await h.image(await finish(h, "original")), "page seen from the side");
  });

  test("phone scan: Document makes the paper white, B&W is only black and white, Gray has no color", async (h) => {
    const { file } = await paperPhoto("photo.jpg", { light: 0.45 });
    // Original: the shadowy part of the paper stays gray
    await choosePhotos(h, file);
    const original = await h.image(await finish(h, "original"));
    const shadowy = original.pixel(0.2, 0.7);
    h.ok(shadowy[0] < 215, "the original paper should be in shadow there, got " + shadowy.slice(0, 3));

    await choosePhotos(h, file);
    const doc = await h.image(await finish(h, "document"));
    for (const [x, y] of [[0.2, 0.7], [0.5, 0.18], [0.85, 0.2], [0.15, 0.95], [0.6, 0.75]]) {
      const pixel = doc.pixel(x, y);
      h.ok(pixel.slice(0, 3).every((v) => v > 235), `Document: paper at ${x}, ${y} should be white, got ${pixel.slice(0, 3)}`);
    }
    h.ok(doc.pixel(0.5, 0.11).slice(0, 3).every((v) => v < 60), "Document: the title bar should be black, got " + doc.pixel(0.5, 0.11).slice(0, 3));
    const red = doc.pixel(0.8, 0.86);
    h.ok(red[0] > 150 && red[1] < 90, "Document: the red box keeps its color, got " + red.slice(0, 3));

    await choosePhotos(h, file);
    const bwFile = await finish(h, "bw");
    h.equal(bwFile.name, "Scan 3.png", "a black-and-white scan is a PNG");
    const bw = await h.image(bwFile);
    const canvas = document.createElement("canvas");
    canvas.width = bw.width; canvas.height = bw.height;
    const context = canvas.getContext("2d");
    context.drawImage(await createImageBitmap(bwFile), 0, 0);
    const data = context.getImageData(0, 0, bw.width, bw.height).data;
    let black = 0, white = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0) black++;
      else if (data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255) white++;
      else throw new Error("B&W: found a pixel that's not black or white: " + [...data.slice(i, i + 3)]);
    }
    h.ok(black > 0.03 * (black + white) && white > 0.6 * (black + white), `B&W: should be mostly white with black writing (${black} black, ${white} white)`);
    h.equal(bw.pixel(0.5, 0.11).slice(0, 3), [0, 0, 0], "B&W: title bar");
    h.equal(bw.pixel(0.2, 0.7).slice(0, 3), [255, 255, 255], "B&W: paper in the shadow");

    await choosePhotos(h, file);
    const gray = await h.image(await finish(h, "gray"));
    for (const [x, y] of [[0.8, 0.86], [0.5, 0.5], [0.2, 0.7]]) {
      const [r, g, b] = gray.pixel(x, y);
      h.ok(Math.abs(r - g) <= 3 && Math.abs(g - b) <= 3, `Gray: pixel at ${x}, ${y} should have no color, got ${[r, g, b]}`);
    }
    h.equal(h.names(), ["Scan 1.jpg", "Scan 2.jpg", "Scan 3.png", "Scan 4.jpg"], "names in order");
  });

  test("phone scan: corners move with the arrow keys and by dragging; Use whole photo and Reset", async (h) => {
    await choosePhotos(h, (await paperPhoto()).file);
    const found = scan.corners.map((c) => c.slice());
    // Arrow keys: 5 small steps right, then one big (Shift) step down
    scanHandles[0].focus();
    for (let i = 0; i < 5; i++) scanHandles[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    scanHandles[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true }));
    h.ok(Math.abs(scan.corners[0][0] - (found[0][0] + 0.02)) < 1e-6, "arrow right moves the corner right");
    h.ok(Math.abs(scan.corners[0][1] - (found[0][1] + 0.02)) < 1e-6, "shift + arrow down moves it further down");
    h.ok(!scanMagnifier.hidden, "the magnifier shows while moving a corner");

    // Dragging the bottom-right dot 40 pixels left and 30 up
    const frame = scanFrame.getBoundingClientRect();
    const dot = scanHandles[2].getBoundingClientRect();
    const start = { x: dot.left + dot.width / 2, y: dot.top + dot.height / 2 };
    const pointer = (type, x, y) => scanHandles[2].dispatchEvent(new PointerEvent(type, {
      pointerId: 1, pointerType: "mouse", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, buttons: 1,
    }));
    pointer("pointerdown", start.x, start.y);
    pointer("pointermove", start.x - 20, start.y - 15);
    pointer("pointermove", start.x - 40, start.y - 30);
    pointer("pointerup", start.x - 40, start.y - 30);
    h.ok(Math.abs(scan.corners[2][0] - (found[2][0] - 40 / frame.width)) < 0.003, "dragging moves the corner across");
    h.ok(Math.abs(scan.corners[2][1] - (found[2][1] - 30 / frame.height)) < 0.003, "dragging moves the corner up");
    h.ok(scanMagnifier.hidden, "the magnifier hides after dragging");
    // The dots can't leave the photo
    for (let i = 0; i < 100; i++) scanHandles[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", shiftKey: true, bubbles: true }));
    h.equal(scan.corners[0][1], 0, "a corner stops at the photo's edge");

    scanResetButton.click();
    h.equal(scan.corners, found, "Reset puts back the corners we found");

    // Crossed-over corners are refused with a message
    scan.corners = [[0.9, 0.9], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9]];
    scanNextButton.click();
    h.equal(scanEditor.dataset.step, "corners", "should stay on the corner screen");
    h.ok(scanStatus.textContent.includes("cross"), "should explain, got: " + scanStatus.textContent);

    // Use whole photo: the result is the whole photo (so the table shows in its corners)
    scanWholeButton.click();
    h.equal(scan.corners, [[0, 0], [1, 0], [1, 1], [0, 1]], "Use whole photo");
    const whole = await h.image(await finish(h, "original"));
    h.ok(Math.abs(whole.width / whole.height - 900 / 1200) < 0.01, `the whole photo keeps its shape, got ${whole.width}×${whole.height}`);
    h.ok(!isPaper(whole.pixel(0.02, 0.02)), "the corner of the whole photo is table, got " + whole.pixel(0.02, 0.02).slice(0, 3));
  });

  test("phone scan: ↻ turns the page clockwise", async (h) => {
    await choosePhotos(h, (await paperPhoto()).file);
    const picture = await h.image(await finish(h, "document", 1));
    h.ok(picture.width > picture.height, `a turned page is wide, got ${picture.width}×${picture.height}`);
    // The top of the page (with the title bar) is now on the right
    h.ok(picture.darkPixels(0.86, 0.3, 0.04, 0.4) > 0.8 * 0.04 * 0.4 * picture.width * picture.height, "the title bar should be on the right");
  });

  test("phone scan: sideways phone photos (EXIF orientation) are turned upright first", async (h) => {
    const { canvas, corners } = paperPhotoCanvas();
    // Store the photo turned a quarter turn to the left, with a note saying "turn 90° clockwise to show"
    const stored = document.createElement("canvas");
    stored.width = canvas.height;
    stored.height = canvas.width;
    const context = stored.getContext("2d");
    context.translate(0, stored.height);
    context.rotate(-Math.PI / 2);
    context.drawImage(canvas, 0, 0);
    const plain = new Uint8Array(await (await canvasToFile(stored, "x.jpg")).arrayBuffer());
    const exif = [0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01,
      0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 6, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00];
    const file = new File([new Uint8Array([...plain.slice(0, 2), ...exif, ...plain.slice(2)])], "IMG_0001.jpg", { type: "image/jpeg" });
    await choosePhotos(h, file);
    h.equal([scan.photo.full.width, scan.photo.full.height], [900, 1200], "the photo is upright (tall)");
    cornersClose(h, scan.corners, corners, 0.015, "corners of the sideways photo");
    checkUprightSheet(h, await h.image(await finish(h, "original")), "page from a sideways photo");
  });

  test("phone scan: when no page is found, the dots start just inside the photo's edges", async (h) => {
    await choosePhotos(h, (await paperPhoto("table.jpg", { noPaper: true })).file);
    h.equal(scan.found, null, "nothing found");
    h.equal(scan.corners, [[0.08, 0.08], [0.92, 0.08], [0.92, 0.92], [0.08, 0.92]], "starting corners");
    h.ok(scanHint.textContent.includes("couldn't find"), "hint: " + scanHint.textContent);
  });

  test("phone scan: several photos are scanned in a row, named in order, and combine into one PDF", async (h) => {
    h.output("jpg"); // the first scan into an empty list switches to "Combine into one PDF"
    const one = await paperPhoto("a.jpg");
    const two = await paperPhoto("b.jpg", { tilt: [-10, 12, -5] });
    await choosePhotos(h, one.file, two.file); // chosen together, they're scanned one after the other
    await finish(h, "document");
    h.equal(outputFormat.value, "pdf", "the output after the first scan");
    h.ok(status.textContent.includes("Combine into one PDF"), "the message suggests combining: " + status.textContent);
    await waitFor(h, () => scanEditor.dataset.step === "corners", "the second photo");
    h.equal(scanTitle.textContent, "Scan 2", "second window title");
    h.ok(scanAnotherButton.hidden === false, "Add another page is there");
    await finish(h, "document");
    h.ok(!scanEditor.open, "the window closes after the last photo");

    // "Add another page" adds this page and opens the camera again
    let opened = 0;
    scanInput.click = () => opened++;
    await choosePhotos(h, one.file);
    scanNextButton.click();
    scanAnotherButton.click();
    h.equal(opened, 1, "the camera opens again");
    await waitFor(h, () => selectedFiles.length === 3, "the third scan");
    await h.settle();
    h.ok(status.textContent.includes("next page"), "message: " + status.textContent);
    h.equal(h.names(), ["Scan 1.jpg", "Scan 2.jpg", "Scan 3.jpg"], "names in order");

    const info = await h.pdfInfo((await h.runOk()).blob);
    h.equal(info.count, 3, "pages in the PDF");
    h.equal(info.sizes, [[612, 792], [612, 792], [612, 792]], "each scan is a Letter page");
  });

  test("phone scan: the output isn't changed when the list already has files", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}]));
    h.output("jpg");
    await choosePhotos(h, (await paperPhoto()).file);
    await finish(h, "document");
    h.equal(outputFormat.value, "jpg", "output");
    h.equal(h.names(), ["a.pdf", "Scan 1.jpg"], "the scan goes at the end");
  });

  test("phone scan: Escape and ✕ cancel without adding anything; the look is remembered", async (h) => {
    const { file } = await paperPhoto();
    await choosePhotos(h, file);
    scanEditor.requestClose ? scanEditor.requestClose() : scanEditor.close(); // what Escape does
    await h.sleep(30);
    h.ok(!scanEditor.open, "Escape closes the window");
    await choosePhotos(h, file);
    scanNextButton.click();
    pickLook("bw");
    scanCloseButton.click();
    h.ok(!scanEditor.open, "✕ closes the window");
    // Closing while the page is being made: it's not added either
    await choosePhotos(h, file);
    scanNextButton.click();
    h.ok(document.querySelector('input[name="scanLook"][value="bw"]').checked, "the last look you picked is picked again");
    scanDoneButton.click();
    scanEditor.close();
    await h.sleep(600);
    h.equal(h.names(), [], "nothing was added");
  });

  test("phone scan: a file that isn't a photo gives a friendly message", async (h) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([1, 2, 3, 4, 5])], "broken.jpg", { type: "image/jpeg" }));
    scanInput.files = transfer.files;
    scanInput.dispatchEvent(new Event("change"));
    await waitFor(h, () => status.classList.contains("error"), "the error message");
    h.ok(status.textContent.includes("broken.jpg") && status.textContent.includes("Try"), "message: " + status.textContent);
    h.ok(!scanEditor.open, "the window closes");
  });

  test("single file: scanning a page works", async (h) => {
    await choosePhotos(h, (await paperPhoto()).file);
    checkUprightSheet(h, await h.image(await finish(h, "document")), "scan in the single file");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).count, 1, "pages in the PDF");
  }, { page: "single" });
}
