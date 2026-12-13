// Scanning paper: turn a photo of a paper page into a clean, straight "scanned" page.
// (All the js/ files share one set of names; index.html loads them in order.)
//
// How it works, step by step:
//   1. "📷 Scan paper" opens the camera on phones, or the file picker on computers.
//   2. We look for the page's 4 corners in the photo (findPageCorners) and show the photo with
//      4 dots on them. You can drag the dots (or use the arrow keys) if they're not quite right.
//   3. "Next" straightens the area inside the corners into a flat rectangle (straighten),
//      as if the photo had been taken from straight above the page.
//   4. You pick a look (Original, Document, Black & white or Gray) and can turn the page.
//   5. "Done" adds the page to the list as "Scan 1.jpg", so every normal output works with it
//      (most usefully "Combine into one PDF").
// Everything happens on this device, like the rest of PDF Glue. The photo is never uploaded.

// ---------- Sizes ----------

const SCAN_PHOTO_MAX = 2800;   // the biggest photo side we work with (phone photos are often 4000+ pixels)
const SCAN_PREVIEW_MAX = 1000; // the smaller copy used for the corner screen and the quick preview
const SCAN_DETECT_MAX = 400;   // the tiny copy used to find the corners (small = fast)
const SCAN_PAGE_MAX = 2000;    // the biggest side of a finished page (plenty for printing, and saves memory)
const SCAN_INSET = 0.08;       // when we can't find the page, the dots start this far inside the photo's edges

// The corners always go in this order: top-left, top-right, bottom-right, bottom-left (clockwise)
const SCAN_CORNER_NAMES = ["Top-left", "Top-right", "Bottom-right", "Bottom-left"];

// ---------- Small helpers for pictures ----------

// A copy of a picture (or canvas) on a new canvas, shrunk so its longest side is at most maxSide
function shrinkToCanvas(picture, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high"; // shrink smoothly, without jagged edges
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// The colors of every pixel of a canvas: [red, green, blue, alpha, red, green, ...] (0 to 255 each)
function pixelsOf(canvas) {
  return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
}

// A new canvas showing some pixels (an ImageData)
function canvasFromPixels(pixels) {
  const canvas = document.createElement("canvas");
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  canvas.getContext("2d").putImageData(pixels, 0, 0);
  return canvas;
}

// How bright a color looks to our eyes (0 = black, 255 = white). Green looks brighter than blue.
function brightness(red, green, blue) {
  return 0.299 * red + 0.587 * green + 0.114 * blue;
}

// Open a photo for scanning. Returns a big copy (for the finished page) and a smaller one (for the screen).
// openPicture (js/images.js) turns sideways phone photos the right way up as it opens them.
async function loadScanPhoto(file) {
  const picture = await openPicture(file);
  const full = shrinkToCanvas(picture, SCAN_PHOTO_MAX);
  picture.close();
  const small = shrinkToCanvas(full, SCAN_PREVIEW_MAX);
  return { full, small };
}

// ---------- Finding the page in a photo ----------
//
// The idea: paper is usually brighter and less colorful than what it's lying on. So we
//   1. give every pixel a "looks like paper" score (bright and not colorful = high),
//   2. split the pixels into "paper" and "not paper" with the best dividing line (Otsu's method),
//   3. take the biggest connected patch of paper,
//   4. find the 4-cornered shape that best fits around that patch,
//   5. sharpen the corners by fitting straight lines along each edge,
//   6. check the result looks like a page. If not, we say "not found" (null).
// It works on a tiny copy of the photo (400 pixels across), so it takes a moment even on a phone.

// Returns the 4 corners as [x, y] fractions of the photo's width and height (0 to 1),
// top-left first and going clockwise, or null when it can't find a page it's sure about.
function findPageCorners(picture) {
  const small = shrinkToCanvas(picture, SCAN_DETECT_MAX);
  const width = small.width;
  const height = small.height;
  const count = width * height;
  const rgba = pixelsOf(small).data;
  if (width < 16 || height < 16) return null;

  // 1. The "looks like paper" score of each pixel
  let score = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const red = rgba[i * 4], green = rgba[i * 4 + 1], blue = rgba[i * 4 + 2];
    const colorfulness = Math.max(red, green, blue) - Math.min(red, green, blue);
    score[i] = brightness(red, green, blue) - colorfulness;
  }
  // Blur it a little, so wood grain, noise and the writing on the page don't matter
  score = boxBlur(boxBlur(score, width, height, 2), width, height, 2);

  // 2. Paper or not? Then "open" the shape (shrink it, then grow it back) to cut thin bridges
  //    between the page and other bright things nearby.
  const threshold = otsuThreshold(score);
  let paper = new Uint8Array(count);
  for (let i = 0; i < count; i++) paper[i] = score[i] > threshold ? 1 : 0;
  paper = growOrShrink(growOrShrink(paper, width, height, 2, false), width, height, 2, true);

  // 3. The biggest patch of paper
  const patch = biggestPatch(paper, width, height);
  if (patch === null || patch.area < count * 0.05) return null;

  // 4. The outline of the patch, the "rubber band" around it (convex hull), and the biggest
  //    4-cornered shape that fits inside the rubber band
  const outline = outlinePoints(patch.mask, width, height);
  const hull = convexHull(outline);
  if (hull.length < 4) return null;
  let corners = biggestFourCorners(hull);
  if (corners === null) return null;

  // 5. Sharper corners: fit a straight line along each edge and see where the lines meet
  const edgeAt = (point, normal) => exactEdge(score, width, height, point, normal);
  corners = fitEdges(corners, outline, Math.max(width, height), edgeAt);

  // 6. Does it look like a page?
  const area = polygonArea(corners);
  const filledArea = areaWithHoles(patch.mask, width, height); // the patch with the writing filled in
  const looksRight =
    isConvex(corners) &&
    area > count * 0.08 && area < count * 0.985 &&   // not tiny, and not just the whole photo
    filledArea / area > 0.9 && filledArea / area < 1.08 && // the patch fills the shape...
    polygonArea(hull) / area < 1.1 &&                  // ...and really has 4 corners (not round, not 5 corners)
    cornerAnglesOk(corners);
  if (!looksRight) return null;
  // Pull each corner a tiny bit (one pixel of the tiny copy) toward the middle of the page. Losing a
  // hair of the page's margin looks much better than a thin strip of table along an edge.
  const middleX = corners.reduce((sum, p) => sum + p[0], 0) / 4;
  const middleY = corners.reduce((sum, p) => sum + p[1], 0) / 4;
  return corners.map(([x, y]) => {
    const distance = Math.hypot(middleX - x, middleY - y);
    const pull = Math.min(1, distance / 4) / distance;
    return [clamp01((x + (middleX - x) * pull) / width), clamp01((y + (middleY - y) * pull) / height)];
  });
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

// Blur a grid of numbers: each one becomes the average of the square around it (radius steps each way).
// Done across, then down, keeping a running total so it's fast.
function boxBlur(values, width, height, radius) {
  const across = new Float32Array(values.length);
  const result = new Float32Array(values.length);
  const size = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let total = 0;
    // Past the edges, we pretend the edge pixel repeats
    for (let k = -radius; k <= radius; k++) total += values[row + Math.min(width - 1, Math.max(0, k))];
    for (let x = 0; x < width; x++) {
      across[row + x] = total / size;
      total += values[row + Math.min(width - 1, x + radius + 1)] - values[row + Math.max(0, x - radius)];
    }
  }
  for (let x = 0; x < width; x++) {
    let total = 0;
    for (let k = -radius; k <= radius; k++) total += across[Math.min(height - 1, Math.max(0, k)) * width + x];
    for (let y = 0; y < height; y++) {
      result[y * width + x] = total / size;
      total += across[Math.min(height - 1, y + radius + 1) * width + x] - across[Math.max(0, y - radius) * width + x];
    }
  }
  return result;
}

// Otsu's method: the dividing line that best splits a set of numbers into a "low" group and a
// "high" group (it picks the line where the two groups are most different from each other).
function otsuThreshold(values) {
  let lowest = Infinity, highest = -Infinity;
  for (const value of values) {
    if (value < lowest) lowest = value;
    if (value > highest) highest = value;
  }
  if (highest - lowest < 1) return highest;
  // Count how many values fall in each of 256 buckets
  const buckets = new Float64Array(256);
  const step = (highest - lowest) / 255;
  for (const value of values) buckets[Math.round((value - lowest) / step)]++;
  let total = 0, weightedTotal = 0;
  for (let b = 0; b < 256; b++) { total += buckets[b]; weightedTotal += b * buckets[b]; }
  let lowCount = 0, lowWeighted = 0, best = 0, bestSplit = 0;
  for (let b = 0; b < 255; b++) {
    lowCount += buckets[b];
    lowWeighted += b * buckets[b];
    const highCount = total - lowCount;
    if (lowCount === 0 || highCount === 0) continue;
    const lowAverage = lowWeighted / lowCount;
    const highAverage = (weightedTotal - lowWeighted) / highCount;
    const difference = lowCount * highCount * (lowAverage - highAverage) ** 2;
    if (difference > best) { best = difference; bestSplit = b; }
  }
  return lowest + (bestSplit + 0.5) * step;
}

// Grow (grow = true) or shrink a patch of 1s by `radius` pixels in every direction
function growOrShrink(mask, width, height, radius, grow) {
  const across = new Uint8Array(mask.length);
  const result = new Uint8Array(mask.length);
  const pick = grow ? Math.max : Math.min;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let value = mask[y * width + x];
      for (let k = Math.max(0, x - radius); k <= Math.min(width - 1, x + radius); k++) value = pick(value, mask[y * width + k]);
      across[y * width + x] = value;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let value = across[y * width + x];
      for (let k = Math.max(0, y - radius); k <= Math.min(height - 1, y + radius); k++) value = pick(value, across[k * width + x]);
      result[y * width + x] = value;
    }
  }
  return result;
}

// Find the biggest group of touching 1s ("flood fill" from each one we haven't visited yet).
// Returns { mask (1 = in the biggest group), area } or null if there are none.
function biggestPatch(mask, width, height) {
  const label = new Int32Array(mask.length); // which group each pixel is in (0 = none yet)
  const stack = new Int32Array(mask.length);
  let bestLabel = 0, bestArea = 0, nextLabel = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start]) continue;
    nextLabel++;
    let area = 0, top = 0;
    stack[top++] = start;
    label[start] = nextLabel;
    while (top > 0) {
      const i = stack[--top];
      area++;
      const x = i % width;
      // Visit the 4 neighbours: left, right, up, down
      if (x > 0 && mask[i - 1] && !label[i - 1]) { label[i - 1] = nextLabel; stack[top++] = i - 1; }
      if (x < width - 1 && mask[i + 1] && !label[i + 1]) { label[i + 1] = nextLabel; stack[top++] = i + 1; }
      if (i >= width && mask[i - width] && !label[i - width]) { label[i - width] = nextLabel; stack[top++] = i - width; }
      if (i < mask.length - width && mask[i + width] && !label[i + width]) { label[i + width] = nextLabel; stack[top++] = i + width; }
    }
    if (area > bestArea) { bestArea = area; bestLabel = nextLabel; }
  }
  if (bestLabel === 0) return null;
  const best = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) best[i] = label[i] === bestLabel ? 1 : 0;
  return { mask: best, area: bestArea };
}

// How many pixels the patch covers once any holes in it (the writing on the page) are filled in.
// We flood-fill the outside, starting from the photo's edges; whatever the fill can't reach is the patch.
function areaWithHoles(mask, width, height) {
  const outside = new Uint8Array(mask.length);
  const stack = new Int32Array(mask.length);
  let top = 0;
  const visit = (i) => { if (!mask[i] && !outside[i]) { outside[i] = 1; stack[top++] = i; } };
  for (let x = 0; x < width; x++) { visit(x); visit((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { visit(y * width); visit(y * width + width - 1); }
  let outsideCount = 0;
  while (top > 0) {
    const i = stack[--top];
    outsideCount++;
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < mask.length - width) visit(i + width);
  }
  return mask.length - outsideCount;
}

// The pixels on the edge of the patch (ones with a neighbour outside it, or on the photo's edge),
// as [x, y] points at the middle of each pixel
function outlinePoints(mask, width, height) {
  const points = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!mask[i]) continue;
      const onEdge = x === 0 || y === 0 || x === width - 1 || y === height - 1 ||
        !mask[i - 1] || !mask[i + 1] || !mask[i - width] || !mask[i + width];
      if (onEdge) points.push([x + 0.5, y + 0.5]);
    }
  }
  return points;
}

// The "rubber band" around a set of points: the smallest shape with no dents that holds them all.
// (Andrew's monotone chain: sort the points, then build the bottom and top halves of the band.)
function convexHull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const point of sorted) {
    while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const point = sorted[i];
    while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
    upper.push(point);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// The area of a shape given by its corner points (the "shoelace" formula)
function polygonArea(points) {
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    total += x1 * y2 - x2 * y1;
  }
  return Math.abs(total) / 2;
}

// Pick the 4 points of the rubber band that make the biggest 4-cornered shape.
// Start with the points furthest toward each corner of the photo, then keep sliding each one
// along the band to wherever the shape gets biggest, until nothing improves.
function biggestFourCorners(hull) {
  const n = hull.length;
  const furthest = (measure) => {
    let best = 0;
    for (let i = 1; i < n; i++) if (measure(hull[i]) > measure(hull[best])) best = i;
    return best;
  };
  let picks = [
    furthest(([x, y]) => -x - y), // top-left
    furthest(([x, y]) => x - y),  // top-right
    furthest(([x, y]) => x + y),  // bottom-right
    furthest(([x, y]) => y - x),  // bottom-left
  ];
  if (new Set(picks).size < 4) return null;
  picks.sort((a, b) => a - b); // in order around the band
  const areaOf = (indexes) => polygonArea(indexes.map((i) => hull[i]));
  for (let round = 0; round < 20; round++) {
    let improved = false;
    for (let k = 0; k < 4; k++) {
      const before = picks[(k + 3) % 4];
      const after = picks[(k + 1) % 4];
      let bestArea = areaOf(picks);
      // Try every point of the band between this corner's two neighbours
      for (let j = (before + 1) % n; j !== after; j = (j + 1) % n) {
        const trial = picks.slice();
        trial[k] = j;
        const area = areaOf(trial);
        if (area > bestArea + 1e-6) { bestArea = area; picks = trial; improved = true; }
      }
    }
    if (!improved) break;
  }
  return orderCorners(picks.map((i) => hull[i]));
}

// Put 4 points in the order top-left, top-right, bottom-right, bottom-left
function orderCorners(points) {
  const middleX = points.reduce((sum, p) => sum + p[0], 0) / points.length;
  const middleY = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  // Going round the middle by angle gives clockwise order on screen (because y goes down)
  const sorted = [...points].sort((a, b) => Math.atan2(a[1] - middleY, a[0] - middleX) - Math.atan2(b[1] - middleY, b[0] - middleX));
  let first = 0;
  sorted.forEach((p, i) => { if (p[0] + p[1] < sorted[first][0] + sorted[first][1]) first = i; });
  return sorted.slice(first).concat(sorted.slice(0, first));
}

// Make the corners more exact: for each edge of the shape, take the outline points lying along it,
// move each one to exactly where the edge is (edgeAt), fit the best straight line through them,
// and put each corner where two neighbouring lines cross.
// (Corners found from single pixels can be a little off, especially when a page's corner is rounded or bent.)
function fitEdges(corners, outline, size, edgeAt) {
  const nearby = Math.max(2, size * 0.02); // how close to the edge a point must be, in pixels
  const lines = corners.map((start, k) => {
    const end = corners[(k + 1) % 4];
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (length < 1) return null;
    const along = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
    const normal = [-along[1], along[0]]; // straight across the edge
    const points = [];
    for (const point of outline) {
      const [x, y] = point;
      const t = ((x - start[0]) * along[0] + (y - start[1]) * along[1]) / length; // 0 at start, 1 at end
      const distance = Math.abs((x - start[0]) * normal[0] + (y - start[1]) * normal[1]);
      if (t <= 0.12 || t >= 0.88 || distance >= nearby) continue; // the middle part of the edge only
      const exact = edgeAt(point, normal);
      if (exact !== null) points.push(exact);
    }
    return points.length >= 8 ? fitLine(points) : null;
  });
  return corners.map((corner, k) => {
    const crossing = lineCrossing(lines[(k + 3) % 4], lines[k]);
    if (crossing === null) return corner;
    // If the lines cross somewhere far away, something's odd: keep the first guess
    const moved = Math.hypot(crossing[0] - corner[0], crossing[1] - corner[1]);
    return moved < nearby * 3 ? crossing : corner;
  });
}

// Where exactly is the page's edge near this outline point? Pixels are either "paper" or "not", so the
// outline is only right to the nearest pixel. The blurred score changes smoothly from paper to table,
// so we look across the edge (along `normal`): the edge is where the score is halfway between the
// paper's score on one side and the table's on the other. (We use the levels right here, not the
// dividing line for the whole photo, because shadows make the paper darker in some places.)
// Returns that spot, or null if there's no clear edge here.
function exactEdge(score, width, height, [x, y], [nx, ny]) {
  // The score at any spot (blending the 4 pixels around it)
  const at = (px, py) => {
    px = Math.min(width - 1, Math.max(0, px - 0.5));
    py = Math.min(height - 1, Math.max(0, py - 0.5));
    const left = Math.floor(px), top = Math.floor(py);
    const right = Math.min(width - 1, left + 1), bottom = Math.min(height - 1, top + 1);
    const fx = px - left, fy = py - top;
    const upper = score[top * width + left] * (1 - fx) + score[top * width + right] * fx;
    const lower = score[bottom * width + left] * (1 - fx) + score[bottom * width + right] * fx;
    return upper * (1 - fy) + lower * fy;
  };
  const REACH = 3.5; // how far to look each way, in pixels
  const oneSide = at(x - REACH * nx, y - REACH * ny), otherSide = at(x + REACH * nx, y + REACH * ny);
  if (Math.abs(oneSide - otherSide) < 20) return null; // hardly any difference: not a clear edge
  const halfway = (oneSide + otherSide) / 2;
  let best = null;
  let previous = oneSide - halfway;
  for (let t = -REACH + 0.25; t <= REACH; t += 0.25) {
    const now = at(x + t * nx, y + t * ny) - halfway;
    if ((previous > 0) !== (now > 0)) {
      // Crossed between t - 0.25 and t: find the exact spot in between
      const crossing = t - 0.25 + 0.25 * previous / (previous - now);
      if (best === null || Math.abs(crossing) < Math.abs(best)) best = crossing;
    }
    previous = now;
  }
  return best === null ? null : [x + best * nx, y + best * ny];
}

// The straight line that passes closest to a set of points: through their middle, in the
// direction they're most spread out. Returns { point, direction }.
function fitLine(points) {
  let mx = 0, my = 0;
  for (const [x, y] of points) { mx += x; my += y; }
  mx /= points.length;
  my /= points.length;
  let xx = 0, xy = 0, yy = 0;
  for (const [x, y] of points) {
    xx += (x - mx) ** 2;
    xy += (x - mx) * (y - my);
    yy += (y - my) ** 2;
  }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  return { point: [mx, my], direction: [Math.cos(angle), Math.sin(angle)] };
}

// Where two lines cross, or null if one is missing or they're (nearly) parallel
function lineCrossing(a, b) {
  if (a === null || b === null) return null;
  const across = a.direction[0] * b.direction[1] - a.direction[1] * b.direction[0];
  if (Math.abs(across) < 0.1) return null;
  const dx = b.point[0] - a.point[0], dy = b.point[1] - a.point[1];
  const t = (dx * b.direction[1] - dy * b.direction[0]) / across;
  return [a.point[0] + t * a.direction[0], a.point[1] + t * a.direction[1]];
}

// Does the 4-cornered shape have no dents and no crossed-over edges?
function isConvex(corners) {
  let sign = 0;
  for (let k = 0; k < 4; k++) {
    const [ax, ay] = corners[k], [bx, by] = corners[(k + 1) % 4], [cx, cy] = corners[(k + 2) % 4];
    const turn = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(turn) < 1e-9) return false;
    if (sign === 0) sign = Math.sign(turn);
    else if (Math.sign(turn) !== sign) return false;
  }
  return true;
}

// Is every corner a believable page corner (between 35° and 145°, even seen at a slant)?
function cornerAnglesOk(corners) {
  for (let k = 0; k < 4; k++) {
    const [px, py] = corners[(k + 3) % 4], [x, y] = corners[k], [nx, ny] = corners[(k + 1) % 4];
    const a = Math.atan2(py - y, px - x), b = Math.atan2(ny - y, nx - x);
    let angle = Math.abs(a - b) * 180 / Math.PI;
    if (angle > 180) angle = 360 - angle;
    if (angle < 35 || angle > 145) return false;
  }
  return true;
}

// The corners we start with when we couldn't find the page: a little inside the photo's edges
function insetCorners() {
  const a = SCAN_INSET, b = 1 - SCAN_INSET;
  return [[a, a], [b, a], [b, b], [a, b]];
}

// ---------- Straightening ----------

// How wide the real page is compared to its height (width ÷ height), worked out from where its
// corners are in the photo. The far end of a page looks smaller in a photo, so just measuring the
// edges would squash it. This uses the math from "Whiteboard scanning and image enhancement"
// (Zhang and He, 2007), which works out the camera's zoom from the corners and undoes the slant.
// corners are in pixels of a photo that's photoWidth × photoHeight.
function pageShape(corners, photoWidth, photoHeight) {
  const [topLeft, topRight, bottomRight, bottomLeft] = corners;
  const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  // The simple answer: average width ÷ average height
  const simple = (length(topLeft, topRight) + length(bottomLeft, bottomRight)) /
    (length(topLeft, bottomLeft) + length(topRight, bottomRight));

  // Points measured from the middle of the photo, written as [x, y, 1] for the math below
  const cx = photoWidth / 2, cy = photoHeight / 2;
  const m1 = [topLeft[0] - cx, topLeft[1] - cy, 1];
  const m2 = [topRight[0] - cx, topRight[1] - cy, 1];
  const m3 = [bottomLeft[0] - cx, bottomLeft[1] - cy, 1];
  const m4 = [bottomRight[0] - cx, bottomRight[1] - cy, 1];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const n2 = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 * m2[2] - m1[2]];
  const n3 = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 * m3[2] - m1[2]];

  // The camera's zoom ("focal length", squared), in pixels. Phone cameras are all fairly similar
  // (about 0.85 × the photo's longest side), so if the math gives something unbelievable,
  // or can't tell (when the page is seen nearly straight on), we use that typical value.
  const longest = Math.max(photoWidth, photoHeight);
  let focal2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  if (!Number.isFinite(focal2) || focal2 < (0.4 * longest) ** 2 || focal2 > (3 * longest) ** 2) {
    focal2 = (0.85 * longest) ** 2;
  }
  const shape = Math.sqrt((n2[0] ** 2 + n2[1] ** 2 + focal2 * n2[2] ** 2) / (n3[0] ** 2 + n3[1] ** 2 + focal2 * n3[2] ** 2));
  // A last safety check against strange corner positions
  if (!Number.isFinite(shape) || shape <= 0 || shape / simple > 1.6 || simple / shape > 1.6) return simple;
  return shape;
}

// The size in pixels of the straightened page: the right shape, about as sharp as the photo
// allows, and no bigger than maxSide on its longest side
function pageSize(corners, shape, maxSide) {
  const [topLeft, topRight, bottomRight, bottomLeft] = corners;
  const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let width = Math.max(length(topLeft, topRight), length(bottomLeft, bottomRight));
  let height = Math.max(length(topLeft, bottomLeft), length(topRight, bottomRight));
  if (width / height > shape) height = width / shape;
  else width = height * shape;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

// Copy the area inside the 4 corners of a photo onto a flat rectangle, width × height pixels.
// For every pixel of the result we work out where it comes from in the photo (a "perspective
// mapping", from Paul Heckbert's 1989 notes), and blend the 4 photo pixels around that spot
// ("bilinear interpolation") so the result is smooth.
// photo is an ImageData; corners are in its pixels.
function straighten(photo, corners, width, height) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners; // top-left, top-right, bottom-right, bottom-left
  // The mapping from the square (0 to 1 across and down) to the 4 corners
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const below = dx1 * dy2 - dx2 * dy1;
  const g = below === 0 ? 0 : (sx * dy2 - dx2 * sy) / below;
  const h = below === 0 ? 0 : (dx1 * sy - sx * dy1) / below;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0;
  const d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, f = y0;

  const result = new ImageData(width, height);
  const out = result.data;
  const from = photo.data;
  const photoWidth = photo.width, lastX = photo.width - 1, lastY = photo.height - 1;
  let o = 0;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const z = g * u + h * v + 1;
      // Where this pixel comes from in the photo (-0.5 because pixel middles are at 0.5, 1.5, ...)
      let px = (a * u + b * v + c) / z - 0.5;
      let py = (d * u + e * v + f) / z - 0.5;
      px = px < 0 ? 0 : px > lastX ? lastX : px;
      py = py < 0 ? 0 : py > lastY ? lastY : py;
      const left = Math.floor(px), top = Math.floor(py);
      const right = left < lastX ? left + 1 : left, bottom = top < lastY ? top + 1 : top;
      const fx = px - left, fy = py - top;
      const i00 = (top * photoWidth + left) * 4, i10 = (top * photoWidth + right) * 4;
      const i01 = (bottom * photoWidth + left) * 4, i11 = (bottom * photoWidth + right) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const upper = from[i00 + channel] + (from[i10 + channel] - from[i00 + channel]) * fx;
        const lower = from[i01 + channel] + (from[i11 + channel] - from[i01 + channel]) * fx;
        out[o + channel] = upper + (lower - upper) * fy;
      }
      out[o + 3] = 255;
      o += 4;
    }
  }
  return result;
}

// ---------- Looks: Original, Document, Black & white, Gray ----------

// The color of the bare paper all over the page. Photos have shadows and colored light, so the paper
// is never the same color everywhere. Knowing it lets us make all of it white.
// We cut the page into small squares, take each square's average color, then:
//   - use the brightest square nearby (so squares full of writing get the paper color around them),
//   - fill squares that are much darker than paper (pictures, black boxes) from their neighbours,
//   - blur a little so there are no sudden steps.
// Returns a function paperAt(x, y) giving [red, green, blue] of the paper at that pixel.
function paperColors(image) {
  const { width, height, data } = image;
  const cell = Math.max(4, Math.round(Math.max(width, height) / 80)); // square size in pixels
  const across = Math.ceil(width / cell), down = Math.ceil(height / cell);
  const cells = across * down;
  let colors = new Float32Array(cells * 3);
  const counts = new Float32Array(cells);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / cell) * across;
    for (let x = 0; x < width; x++) {
      const k = row + Math.floor(x / cell), i = (y * width + x) * 4;
      colors[k * 3] += data[i];
      colors[k * 3 + 1] += data[i + 1];
      colors[k * 3 + 2] += data[i + 2];
      counts[k]++;
    }
  }
  for (let k = 0; k < cells; k++) for (let c = 0; c < 3; c++) colors[k * 3 + c] /= counts[k];
  const light = (list, k) => brightness(list[k * 3], list[k * 3 + 1], list[k * 3 + 2]);

  // The brightest square within 2 squares each way
  const brightest = new Float32Array(cells * 3);
  for (let cy = 0; cy < down; cy++) {
    for (let cx = 0; cx < across; cx++) {
      let best = cy * across + cx;
      for (let ny = Math.max(0, cy - 2); ny <= Math.min(down - 1, cy + 2); ny++) {
        for (let nx = Math.max(0, cx - 2); nx <= Math.min(across - 1, cx + 2); nx++) {
          if (light(colors, ny * across + nx) > light(colors, best)) best = ny * across + nx;
        }
      }
      const k = cy * across + cx;
      for (let c = 0; c < 3; c++) brightest[k * 3 + c] = colors[best * 3 + c];
    }
  }
  colors = brightest;

  // How bright the paper usually is: the brightness that 90% of squares are darker than
  const levels = Array.from({ length: cells }, (_, k) => light(colors, k)).sort((p, q) => p - q);
  const paperLevel = levels[Math.floor(cells * 0.9)];
  // Squares much darker than that aren't paper: fill them in from paper squares next to them,
  // a ring at a time, until all are filled
  let isPaper = new Uint8Array(cells);
  for (let k = 0; k < cells; k++) isPaper[k] = light(colors, k) >= paperLevel * 0.55 ? 1 : 0;
  for (let pass = 0; pass < across + down; pass++) {
    const nowPaper = isPaper.slice();
    let missing = 0;
    for (let cy = 0; cy < down; cy++) {
      for (let cx = 0; cx < across; cx++) {
        const k = cy * across + cx;
        if (isPaper[k]) continue;
        const sum = [0, 0, 0];
        let found = 0;
        for (let ny = Math.max(0, cy - 1); ny <= Math.min(down - 1, cy + 1); ny++) {
          for (let nx = Math.max(0, cx - 1); nx <= Math.min(across - 1, cx + 1); nx++) {
            const n = ny * across + nx;
            if (!isPaper[n]) continue;
            for (let c = 0; c < 3; c++) sum[c] += colors[n * 3 + c];
            found++;
          }
        }
        if (found === 0) { missing++; continue; }
        for (let c = 0; c < 3; c++) colors[k * 3 + c] = sum[c] / found;
        nowPaper[k] = 1;
      }
    }
    isPaper = nowPaper;
    if (missing === 0) break;
  }
  // Smooth the squares: 3 rounds of averaging each with its neighbours
  for (let round = 0; round < 3; round++) {
    const smooth = new Float32Array(cells * 3);
    for (let cy = 0; cy < down; cy++) {
      for (let cx = 0; cx < across; cx++) {
        let found = 0;
        const k = cy * across + cx;
        for (let ny = Math.max(0, cy - 1); ny <= Math.min(down - 1, cy + 1); ny++) {
          for (let nx = Math.max(0, cx - 1); nx <= Math.min(across - 1, cx + 1); nx++) {
            for (let c = 0; c < 3; c++) smooth[k * 3 + c] += colors[(ny * across + nx) * 3 + c];
            found++;
          }
        }
        for (let c = 0; c < 3; c++) smooth[k * 3 + c] /= found;
      }
    }
    colors = smooth;
  }

  // The paper color at any pixel: blend the 4 nearest squares (so it changes gently)
  const result = [0, 0, 0];
  return function paperAt(x, y) {
    const gx = Math.min(across - 1, Math.max(0, (x + 0.5) / cell - 0.5));
    const gy = Math.min(down - 1, Math.max(0, (y + 0.5) / cell - 0.5));
    const left = Math.floor(gx), top = Math.floor(gy);
    const right = Math.min(across - 1, left + 1), bottom = Math.min(down - 1, top + 1);
    const fx = gx - left, fy = gy - top;
    for (let c = 0; c < 3; c++) {
      const upper = colors[(top * across + left) * 3 + c] * (1 - fx) + colors[(top * across + right) * 3 + c] * fx;
      const lower = colors[(bottom * across + left) * 3 + c] * (1 - fx) + colors[(bottom * across + right) * 3 + c] * fx;
      result[c] = upper * (1 - fy) + lower * fy;
    }
    return result;
  };
}

// Change a straightened page's look, in place:
//   "original"  as photographed
//   "document"  paper made white and writing made darker, keeping colors (like a color scan)
//   "gray"      the Document look in shades of gray
//   "bw"        only pure black and pure white (best for text; smallest files)
function applyLook(image, look) {
  if (look === "original") return;
  const paperAt = paperColors(image);
  const data = image.data;
  // For "document": a pixel this fraction as bright as the paper, or more, becomes white;
  // this fraction or less becomes black; in between is stretched out (more contrast)
  const WHITE_FROM = 0.88, BLACK_UNTIL = 0.25;
  const BW_SPLIT = 0.7; // for "bw": darker than 70% of the paper = ink (black), otherwise paper (white)
  let i = 0;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++, i += 4) {
      const paper = paperAt(x, y);
      if (look === "bw") {
        const ink = brightness(data[i], data[i + 1], data[i + 2]) < BW_SPLIT * brightness(paper[0], paper[1], paper[2]);
        data[i] = data[i + 1] = data[i + 2] = ink ? 0 : 255;
        continue;
      }
      for (let c = 0; c < 3; c++) {
        const ratio = data[i + c] / Math.max(1, paper[c]); // 1 = as bright as the paper here
        data[i + c] = 255 * Math.min(1, Math.max(0, (ratio - BLACK_UNTIL) / (WHITE_FROM - BLACK_UNTIL)));
      }
      if (look === "gray") data[i] = data[i + 1] = data[i + 2] = brightness(data[i], data[i + 1], data[i + 2]);
    }
  }
}

// A canvas of the finished page: the pixels turned clockwise by `rotation` (0, 90, 180 or 270)
function turnedCanvas(pixels, rotation) {
  const flat = canvasFromPixels(pixels);
  if (rotation === 0) return flat;
  const sideways = rotation === 90 || rotation === 270;
  const canvas = document.createElement("canvas");
  canvas.width = sideways ? flat.height : flat.width;
  canvas.height = sideways ? flat.width : flat.height;
  drawTurned(canvas.getContext("2d"), flat, rotation, 0, 0, canvas.width, canvas.height); // js/images.js
  return canvas;
}

// ---------- The scan window ----------

const scanButton = document.getElementById("scanButton");
const scanSavedButton = document.getElementById("scanSavedButton");
const scanInput = document.getElementById("scanInput");
const scanSavedInput = document.getElementById("scanSavedInput");
const scanEditor = document.getElementById("scanEditor");
const scanTitle = document.getElementById("scanTitle");
const scanHint = document.getElementById("scanHint");
const scanStage = document.getElementById("scanStage");
const scanFrame = document.getElementById("scanFrame");
const scanPhoto = document.getElementById("scanPhoto");
const scanShade = document.getElementById("scanShade");
const scanOutline = document.getElementById("scanOutline");
const scanMagnifier = document.getElementById("scanMagnifier");
const scanPreview = document.getElementById("scanPreview");
const scanCornerTools = document.getElementById("scanCornerTools");
const scanLookTools = document.getElementById("scanLookTools");
const scanStatus = document.getElementById("scanStatus");
const scanCloseButton = document.getElementById("scanClose");
const scanWholeButton = document.getElementById("scanWhole");
const scanResetButton = document.getElementById("scanReset");
const scanNextButton = document.getElementById("scanNext");
const scanBackButton = document.getElementById("scanBack");
const scanTurnButton = document.getElementById("scanTurn");
const scanAnotherButton = document.getElementById("scanAnother");
const scanDoneButton = document.getElementById("scanDone");
const scanHandles = [...document.querySelectorAll(".scan-corner")];
const scanLookChoices = [...document.querySelectorAll('input[name="scanLook"]')];

// Everything about the scan in progress
const scan = {
  queue: [],          // photos waiting their turn (when you choose several at once)
  session: 0,         // goes up for every new photo and when the window closes, so slow work for an old photo is ignored
  photo: null,        // { full, small }: canvases of the photo (see loadScanPhoto)
  smallPixels: null,  // the small photo's pixels, kept for quick previews
  found: null,        // the corners we found by ourselves (for "Reset"), or null
  corners: [],        // the 4 corners now, as [x, y] fractions of the photo (0 to 1), clockwise from top-left
  look: "document",   // the look you picked last; the next page starts with it too
  rotation: 0,        // how far you've turned the page clockwise
  straight: null,     // the straightened preview before its look is applied (so changing the look is quick)
  busy: false,        // true while the finished page is being made
};

// Remember the look you like for next time (only the name of the look is stored)
const SCAN_LOOK_KEY = "pdfGlueScanLook";
try {
  const saved = localStorage.getItem(SCAN_LOOK_KEY);
  if (scanLookChoices.some((choice) => choice.value === saved)) scan.look = saved;
} catch (error) {
  // no storage allowed: just start with "Document"
}

// The number for the next scan: one more than the biggest "Scan N" already in the list
function nextScanNumber() {
  let biggest = 0;
  for (const file of selectedFiles) {
    const match = /^Scan (\d+)\.(jpg|png)$/.exec(file.name);
    if (match) biggest = Math.max(biggest, Number(match[1]));
  }
  return biggest + 1;
}

// "Scan paper" opens the camera (phones) or the file picker (computers).
// "Choose a saved photo" (phones only) opens the photo library instead of the camera.
scanButton.addEventListener("click", () => scanInput.click());
scanSavedButton.addEventListener("click", () => scanSavedInput.click());
for (const input of [scanInput, scanSavedInput]) {
  input.addEventListener("change", () => {
    const photos = [...input.files];
    input.value = ""; // reset, so choosing the same photo again still works
    if (photos.length > 0) scanPhotos(photos);
  });
}

// Scan these photos one after another
function scanPhotos(photos) {
  if (jobRunning) {
    jobHint.textContent = "Please wait for this result, then add your files again.";
    return;
  }
  scan.queue.push(...photos);
  // If the window is already open (or busy finishing a page), they wait their turn
  if (!scan.busy && !scanEditor.open) startNextPhoto();
}

// Open the next waiting photo in the scan window (or close the window if there are none left)
async function startNextPhoto() {
  const file = scan.queue.shift();
  if (!file) {
    if (scanEditor.open) scanEditor.close();
    return;
  }
  const session = ++scan.session;
  scan.photo = null;
  scan.straight = null;
  scan.rotation = 0;
  scanTitle.textContent = "Scan " + nextScanNumber();
  scanHint.textContent = "Getting the photo ready…";
  setScanStatus("");
  showScanStep("loading");
  if (!scanEditor.open) scanEditor.showModal(); // a "modal" window: the rest of the page waits until it closes

  let photo;
  try {
    photo = await loadScanPhoto(file);
  } catch (error) {
    if (session !== scan.session) return;
    scan.queue = [];
    scanEditor.close();
    setStatus("Couldn't open " + file.name + " as a photo. Try taking the photo again, or choose a JPG or PNG picture.", true);
    return;
  }
  if (session !== scan.session) return; // the window was closed (or moved on) meanwhile

  scan.photo = photo;
  scan.smallPixels = pixelsOf(photo.small);
  scan.found = findPageCorners(photo.small);
  scan.corners = (scan.found || insetCorners()).map((corner) => corner.slice());
  scanHint.textContent = scan.found
    ? "We found the page. Drag the purple dots if its corners aren't quite right."
    : "We couldn't find the page's edges. Drag the 4 purple dots onto the corners of the page. For best results, put the paper on a darker surface and include all four corners.";
  showScanStep("corners");
  scanNextButton.focus();
}

// Show one step of the scan window: "loading", "corners" (place the dots) or "look" (the result)
function showScanStep(step) {
  scanFrame.hidden = step !== "corners";
  scanCornerTools.hidden = step !== "corners";
  scanPreview.hidden = step !== "look";
  scanLookTools.hidden = step !== "look";
  scanMagnifier.hidden = true;
  scanEditor.dataset.step = step;
  if (step === "corners") {
    fitPhotoToStage();
    drawCorners();
  }
}

function setScanStatus(text, isError = false) {
  scanStatus.textContent = text;
  scanStatus.className = isError ? "error" : "";
}

// Size the photo to fit the space in the window (keeping its shape), and draw it sharply
function fitPhotoToStage() {
  if (!scan.photo) return;
  const space = scanStage.getBoundingClientRect();
  const shape = scan.photo.small.width / scan.photo.small.height;
  let width = space.width, height = width / shape;
  if (height > space.height) { height = space.height; width = height * shape; }
  scanFrame.style.width = width + "px";
  scanFrame.style.height = height + "px";
  const sharpness = Math.min(2, window.devicePixelRatio || 1); // phones have extra-fine screens
  scanPhoto.width = Math.max(1, Math.round(width * sharpness));
  scanPhoto.height = Math.max(1, Math.round(height * sharpness));
  const context = scanPhoto.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(scan.photo.small, 0, 0, scanPhoto.width, scanPhoto.height);
}
window.addEventListener("resize", () => {
  if (scanEditor.open && scanEditor.dataset.step === "corners") fitPhotoToStage();
});

// Put the dots and the outline where the corners are, and darken the photo outside the page
function drawCorners() {
  scan.corners.forEach(([x, y], k) => {
    scanHandles[k].style.left = x * 100 + "%";
    scanHandles[k].style.top = y * 100 + "%";
  });
  const points = scan.corners.map(([x, y]) => (x * 1000).toFixed(1) + " " + (y * 1000).toFixed(1));
  scanOutline.setAttribute("points", points.join(" "));
  scanShade.setAttribute("d", "M0 0H1000V1000H0Z M" + points.join(" L") + "Z");
}

// Move corner number k to x, y (fractions of the photo), staying inside the photo
function moveCorner(k, x, y) {
  scan.corners[k] = [clamp01(x), clamp01(y)];
  drawCorners();
  showMagnifier(k);
}

// The magnifier: a zoomed-in circle showing the photo around the corner you're moving,
// so you can see past your finger. It sits in the top corner away from the dot.
function showMagnifier(k) {
  if (!scan.photo) return;
  const [x, y] = scan.corners[k];
  const full = scan.photo.full;
  scanMagnifier.hidden = false;
  scanMagnifier.classList.toggle("right", x < 0.5);
  const context = scanMagnifier.getContext("2d");
  const size = scanMagnifier.width;
  // Show 3 times bigger than the photo on screen
  const onScreen = scanFrame.getBoundingClientRect().width || 1;
  const region = (scanMagnifier.getBoundingClientRect().width || 112) / 3 * (full.width / onScreen);
  context.fillStyle = "#111827";
  context.fillRect(0, 0, size, size);
  context.drawImage(full, x * full.width - region / 2, y * full.height - region / 2, region, region, 0, 0, size, size);
  // Cross hairs in the middle: that's exactly where the corner is
  context.strokeStyle = "#7042e5";
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(size / 2, size / 2 - 22); context.lineTo(size / 2, size / 2 + 22);
  context.moveTo(size / 2 - 22, size / 2); context.lineTo(size / 2 + 22, size / 2);
  context.stroke();
}

// Dragging the dots with a finger, pen or mouse ("pointer" events cover all three)
let cornerDrag = null; // { k, pointerId, offsetX, offsetY } while dragging
scanHandles.forEach((handle, k) => {
  handle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    handle.focus();
    // Keep getting moves even if the finger slips off the dot
    try { handle.setPointerCapture(event.pointerId); } catch (error) { /* not a real pointer: fine */ }
    const box = scanFrame.getBoundingClientRect();
    // Remember how far from the corner you grabbed the dot, so it doesn't jump to your finger
    cornerDrag = {
      k, pointerId: event.pointerId,
      offsetX: scan.corners[k][0] - (event.clientX - box.left) / box.width,
      offsetY: scan.corners[k][1] - (event.clientY - box.top) / box.height,
    };
    handle.classList.add("dragging");
    showMagnifier(k);
  });
  handle.addEventListener("pointermove", (event) => {
    if (!cornerDrag || cornerDrag.k !== k || cornerDrag.pointerId !== event.pointerId) return;
    const box = scanFrame.getBoundingClientRect();
    moveCorner(k, (event.clientX - box.left) / box.width + cornerDrag.offsetX, (event.clientY - box.top) / box.height + cornerDrag.offsetY);
  });
  const stopDragging = () => {
    cornerDrag = null;
    handle.classList.remove("dragging");
    scanMagnifier.hidden = true;
  };
  handle.addEventListener("pointerup", stopDragging);
  handle.addEventListener("pointercancel", stopDragging);

  // Moving a dot with the arrow keys (Shift moves it further)
  handle.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 0.02 : 0.004;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    moveCorner(k, scan.corners[k][0] + move[0], scan.corners[k][1] + move[1]);
  });
  handle.addEventListener("blur", () => { if (!cornerDrag) scanMagnifier.hidden = true; });
});

scanWholeButton.addEventListener("click", () => {
  scan.corners = [[0, 0], [1, 0], [1, 1], [0, 1]];
  drawCorners();
});
scanResetButton.addEventListener("click", () => {
  scan.corners = (scan.found || insetCorners()).map((corner) => corner.slice());
  drawCorners();
});

// The corners in pixels of a picture that's width × height
function cornersInPixels(width, height) {
  return scan.corners.map(([x, y]) => [x * width, y * height]);
}

// "Next": straighten the page and show it with the chosen look
scanNextButton.addEventListener("click", () => {
  if (!scan.photo) return;
  if (!isConvex(scan.corners) || polygonArea(scan.corners) < 0.003) {
    setScanStatus("The dots cross over each other. Put each one on its own corner of the page, then press Next.", true);
    return;
  }
  setScanStatus("");
  const { width, height } = scan.smallPixels;
  const corners = cornersInPixels(width, height);
  const [pageWidth, pageHeight] = pageSize(corners, pageShape(corners, width, height), SCAN_PREVIEW_MAX);
  scan.straight = straighten(scan.smallPixels, corners, pageWidth, pageHeight);
  scanHint.textContent = "Pick a look, then press Done.";
  showScanStep("look");
  showLookChoice();
  drawPreview();
  scanDoneButton.focus();
});

scanBackButton.addEventListener("click", () => {
  scanHint.textContent = "Drag the purple dots onto the corners of the page." +
    (scan.found ? "" : " For best results, put the paper on a darker surface and include all four corners.");
  setScanStatus("");
  showScanStep("corners");
  scanNextButton.focus();
});

// Draw the preview: the straightened page with its look, turned
function drawPreview() {
  if (!scan.straight) return;
  const pixels = new ImageData(new Uint8ClampedArray(scan.straight.data), scan.straight.width, scan.straight.height);
  applyLook(pixels, scan.look);
  const page = turnedCanvas(pixels, scan.rotation);
  scanPreview.width = page.width;
  scanPreview.height = page.height;
  scanPreview.getContext("2d").drawImage(page, 0, 0);
}

function showLookChoice() {
  for (const choice of scanLookChoices) choice.checked = choice.value === scan.look;
}
for (const choice of scanLookChoices) {
  choice.addEventListener("change", () => {
    if (!choice.checked) return;
    scan.look = choice.value;
    try { localStorage.setItem(SCAN_LOOK_KEY, scan.look); } catch (error) { /* no storage: fine */ }
    drawPreview();
  });
}

scanTurnButton.addEventListener("click", () => {
  scan.rotation = (scan.rotation + 90) % 360;
  drawPreview();
});

// "Done" adds the page to the list. "Add another page" does too, then opens the camera again.
scanDoneButton.addEventListener("click", () => finishPage(false));
scanAnotherButton.addEventListener("click", () => {
  // Open the camera right away: browsers only allow it straight after a tap or click
  if (scan.queue.length === 0) scanInput.click();
  finishPage(true);
});

// Make the finished page at full size and add it to the list
async function finishPage(anotherAfter) {
  if (!scan.photo || scan.busy) return;
  const session = scan.session;
  scan.busy = true;
  setScanButtonsDisabled(true);
  setScanStatus("Making your page…");
  await new Promise((resolve) => setTimeout(resolve, 30)); // let the message show before the hard work
  let file;
  try {
    const pixels = pixelsOf(scan.photo.full);
    const corners = cornersInPixels(pixels.width, pixels.height);
    const [width, height] = pageSize(corners, pageShape(corners, pixels.width, pixels.height), SCAN_PAGE_MAX);
    const page = straighten(pixels, corners, width, height);
    applyLook(page, scan.look);
    const canvas = turnedCanvas(page, scan.rotation);
    // Black & white pages are saved as PNG: sharp edges and small files. The others as JPG (good for photos).
    const type = scan.look === "bw" ? "image/png" : "image/jpeg";
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
    if (blob === null) throw new Error("The browser couldn't save the page.");
    const name = "Scan " + nextScanNumber() + (scan.look === "bw" ? ".png" : ".jpg");
    file = new File([blob], name, { type, lastModified: Date.now() });
  } catch (error) {
    scan.busy = false;
    setScanButtonsDisabled(false);
    if (session === scan.session) setScanStatus("Sorry, this page couldn't be made (" + error.message + "). Try again, or use a smaller photo.", true);
    return;
  }
  scan.busy = false;
  setScanButtonsDisabled(false);
  if (session !== scan.session) return; // closed meanwhile: don't add anything

  // Scanning adds an image to the current task. Never replace the chosen format.
  const hadResult = Boolean(currentResult);
  addFiles([file]);
  const next = anotherAfter ? "Take a photo of the next page."
    : "Scan more pages, or press “" + combineButton.textContent + "” to create your result.";
  if (!jobPlan().problem) setStatus("Added " + file.name + ". " + next + (hadResult ? " " + STALE_RESULT_MESSAGE : ""));
  scan.photo = null;
  startNextPhoto(); // the next waiting photo, or close the window
}

function setScanButtonsDisabled(disabled) {
  for (const button of [scanBackButton, scanTurnButton, scanAnotherButton, scanDoneButton]) button.disabled = disabled;
}

// ✕ and the Escape key both close the window without adding the page.
// (Escape is built into <dialog>: it fires "cancel", then "close".)
scanCloseButton.addEventListener("click", () => scanEditor.close());
scanEditor.addEventListener("close", () => {
  // "close" arrives a moment after closing. If a new photo opened the window again meanwhile, keep it.
  if (scanEditor.open) return;
  scan.session++; // anything still working for this photo is now ignored
  scan.queue = [];
  scan.photo = null;
  scan.smallPixels = null;
  scan.straight = null;
  scan.busy = false;
  setScanButtonsDisabled(false);
  cornerDrag = null;
  scanPhoto.width = scanPhoto.height = 0; // free the memory
  scanPreview.width = scanPreview.height = 0;
});
