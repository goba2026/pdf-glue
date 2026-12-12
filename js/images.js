// Working with pictures (JPG, PNG, WebP, GIF, BMP): straightening, turning, and putting them on PDF pages.
// (All the js/ files share one set of names; index.html loads them in order.)

// ---------- Working with images ----------

// Is this file's data a PNG? (Every PNG starts with the same 4 bytes.)
function looksLikePng(bytes) {
  return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

// Is it a JPG? (Every JPG starts with the bytes FF D8 FF.)
function looksLikeJpg(bytes) {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

// Is it a WebP? (They start with "RIFF", then 4 bytes of size, then "WEBP".)
function looksLikeWebp(bytes) {
  return String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
}

// Does a picture have any see-through (transparent) parts? The browser draws it on an
// invisible canvas, and we look at the "alpha" (how solid it is) of every pixel.
async function hasSeeThroughParts(file) {
  const picture = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = picture.width;
  canvas.height = picture.height;
  const context = canvas.getContext("2d");
  context.drawImage(picture, 0, 0);
  picture.close();
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data; // red, green, blue, alpha, red, ...
  canvas.width = canvas.height = 0; // free the memory
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] < 255) return true;
  }
  return false;
}

// Phone photos are often stored sideways, with a hidden note ("EXIF orientation") saying how to turn them.
// This reads that note from a JPG. It returns 1 to 8, where 1 means "already upright".
function jpegOrientation(bytes) {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint16(0) !== 0xffd8) return 1;               // not a JPG
    let position = 2;
    while (position + 4 <= view.byteLength) {
      const marker = view.getUint16(position);
      const length = view.getUint16(position + 2);
      if (marker === 0xffe1 && view.getUint32(position + 4) === 0x45786966) { // "Exif" section
        const tiff = position + 10;
        const little = view.getUint16(tiff) === 0x4949;       // "II" means little-endian numbers
        const directory = tiff + view.getUint32(tiff + 4, little);
        const count = view.getUint16(directory, little);
        for (let i = 0; i < count; i++) {
          const entry = directory + 2 + i * 12;
          if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little);
        }
        return 1;
      }
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return 1; // reached the picture itself
      position += 2 + length;
    }
  } catch (error) {
    // a damaged note: just treat the photo as upright
  }
  return 1;
}

// Open a picture so it can be drawn. The browser applies a phone photo's hidden "turn me" note
// as it opens it, so sideways photos come out straight. Call .close() on it when finished.
function openPicture(file) {
  return createImageBitmap(file, { imageOrientation: "from-image" });
}

// Draw a picture turned clockwise by `rotation` degrees (0, 90, 180 or 270), stretched to fill
// the box at x, y with this width and height. The box is the size the picture has AFTER turning.
function drawTurned(context, picture, rotation, x, y, width, height) {
  const sideways = rotation === 90 || rotation === 270;
  // Before turning, a sideways picture's width and height are swapped
  const drawWidth = sideways ? height : width;
  const drawHeight = sideways ? width : height;
  context.save();
  // Turn around the middle of the box, then draw the picture centered there
  context.translate(x + width / 2, y + height / 2);
  context.rotate((rotation * Math.PI) / 180);
  context.drawImage(picture, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
  context.restore(); // undo the turn so later drawing isn't affected
}

// Redraw an image on an invisible canvas, turned clockwise by `rotation` degrees, and save it.
// This also straightens sideways phone photos (see openPicture).
// type is "image/png" or "image/jpeg"; quality (0 to 1) only matters for JPG.
async function renderImage(file, rotation, type, quality, whiteBackground) {
  const picture = await openPicture(file);
  const sideways = rotation === 90 || rotation === 270;
  const canvas = document.createElement("canvas");
  canvas.width = sideways ? picture.height : picture.width;
  canvas.height = sideways ? picture.width : picture.height;
  const context = canvas.getContext("2d");
  if (whiteBackground) {
    // JPG can't be see-through, so paint white behind the picture first
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  drawTurned(context, picture, rotation, 0, 0, canvas.width, canvas.height);
  picture.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  if (blob === null) throw new Error("The browser could not save this image.");
  return blob;
}

// Put an image into a PDF document and return it, ready to be drawn on a page.
// JPGs and PNGs that need no changes go in untouched (no quality lost).
async function embedImage(doc, file, rotation) {
  const data = new Uint8Array(await file.arrayBuffer());
  if (looksLikePng(data)) {
    if (rotation === 0) return doc.embedPng(data);
    const turned = await renderImage(file, rotation, "image/png", 1, false);
    return doc.embedPng(new Uint8Array(await turned.arrayBuffer()));
  }
  if (looksLikeJpg(data)) {
    if (rotation === 0 && jpegOrientation(data) <= 1) return doc.embedJpg(data);
    // Sideways phone photo or turned by you: redraw it, then save as a fresh JPG
    const fixed = await renderImage(file, rotation, "image/jpeg", 0.92, true);
    return doc.embedJpg(new Uint8Array(await fixed.arrayBuffer()));
  }
  // WebP, GIF and BMP: the PDF library can't read these, so the browser redraws them as a PNG
  // (sharp, keeps see-through parts). (An animated GIF gives its first picture.)
  // WebP pictures are usually photos, so a solid one becomes a JPG instead: much smaller, and looks the same.
  if (looksLikeWebp(data) && !(await hasSeeThroughParts(file))) {
    const photo = await renderImage(file, rotation, "image/jpeg", 0.92, true);
    return doc.embedJpg(new Uint8Array(await photo.arrayBuffer()));
  }
  const redrawn = await renderImage(file, rotation, "image/png", 1, false);
  return doc.embedPng(new Uint8Array(await redrawn.arrayBuffer()));
}

// Put one image on its own new page in a PDF.
// PDF sizes are in "points": 72 points = 1 inch.
function addImagePage(doc, image) {
  const choice = pageSizeSelect.value;

  if (choice === "image") {
    // The page is exactly the size of the picture
    const page = doc.addPage([image.width, image.height]);
    page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
    return;
  }

  // Standard page, turned sideways for wide pictures so they fill more of it
  const [short, long] = choice === "a4" ? [595.28, 841.89] : [612, 792];
  const wide = image.width > image.height;
  const pageWidth = wide ? long : short;
  const pageHeight = wide ? short : long;

  // Shrink or grow the picture to fit inside the margins, keeping its proportions
  const margin = 36; // half an inch
  const scale = Math.min(
    (pageWidth - 2 * margin) / image.width,
    (pageHeight - 2 * margin) / image.height
  );
  const width = image.width * scale;
  const height = image.height * scale;

  const page = doc.addPage([pageWidth, pageHeight]);
  page.drawImage(image, {
    x: (pageWidth - width) / 2,   // centered
    y: (pageHeight - height) / 2,
    width,
    height,
  });
}
