// Making a signature: draw it, type your name in a handwriting style, or use a picture of it.
// The result is a PNG picture with a see-through background, cut down to just the signature.
// Used by the sign / fill in window (js/editor.js): chooseSignature() opens this window and
// gives back the picture (as a "data:" address), or null if you cancelled.
// (All the js/ files share one set of names; index.html loads them in order.)

const signaturePad = document.getElementById("signaturePad");
const sigCanvas = document.getElementById("sigCanvas");
const sigClear = document.getElementById("sigClear");
const sigName = document.getElementById("sigName");
const sigStyles = document.getElementById("sigStyles");
const sigChoose = document.getElementById("sigChoose");
const sigFile = document.getElementById("sigFile");
const sigSeeThrough = document.getElementById("sigSeeThrough");
const sigPreview = document.getElementById("sigPreview");
const sigInkRow = document.getElementById("sigInkRow");
const sigRemember = document.getElementById("sigRemember");
const sigSaved = document.getElementById("sigSaved");
const sigSavedPicture = document.getElementById("sigSavedPicture");
const sigMessage = document.getElementById("sigMessage");
const sigTabs = [...signaturePad.querySelectorAll('[role="tab"]')];

// Your saved signature (only if you ticked "Remember my signature on this device") lives in this
// browser's localStorage under this name. Nothing else about you is kept.
const SIGNATURE_KEY = "pdfGlueSignature";

// Handwriting looks for a typed name. They only use fonts already on your device (nothing is
// downloaded): each lists a few handwriting fonts that come with Macs, iPhones, Windows or Android,
// and the browser uses the first one it has. "cursive" is the browser's own handwriting font.
const SIGNATURE_STYLES = [
  { name: "Flowing", font: '"Snell Roundhand", "Segoe Script", "Lucida Handwriting", "Apple Chancery", "Dancing Script", cursive' },
  { name: "Casual", font: '"Bradley Hand", "Segoe Print", "Ink Free", "Noteworthy", "Comic Sans MS", cursive' },
  { name: "Brush", font: '"Brush Script MT", "Brush Script Std", "Savoye LET", "URW Chancery L", cursive' },
  { name: "Plain", font: 'Georgia, "Times New Roman", serif', italic: true },
];

let sigWay = "draw";      // which tab is showing: "draw", "type" or "picture"
let sigStrokes = [];      // the lines you've drawn; each is a list of points { x, y } in screen pixels
let sigStyle = 0;         // which handwriting look (a position in SIGNATURE_STYLES)
let sigPicture = null;    // the picture you chose (already made see-through if asked), as a canvas
let sigUploaded = null;   // the picture exactly as you chose it, so the see-through box can be changed
let sigAnswer = null;     // what chooseSignature hands back when the window closes
let sigFinished = null;   // the function that hands it back

// ---------- Opening and closing ----------

// Open the window. Returns a promise: the signature picture, or null if you cancelled.
function chooseSignature() {
  sigAnswer = null;
  sigStrokes = [];
  sigPicture = sigUploaded = null;
  sigPreview.hidden = true;
  sigFile.value = "";
  sigMessage.textContent = "";
  const saved = savedSignature();
  sigSaved.hidden = !saved;
  if (saved) sigSavedPicture.src = saved;
  sigRemember.checked = Boolean(saved); // ticked = keep remembering (your new one replaces the old one)
  showSigWay(sigWay);
  signaturePad.showModal();
  sizeSigCanvas(); // the drawing area needs its real size, which it only has once the window is open
  return new Promise((resolve) => { sigFinished = resolve; });
}

signaturePad.addEventListener("close", () => {
  if (sigFinished) sigFinished(sigAnswer);
  sigFinished = null;
});
document.getElementById("sigCancel").addEventListener("click", () => signaturePad.close());

// Keep Ctrl+Z, Ctrl+V and dropped files for this window, not the list behind it
signaturePad.addEventListener("keydown", (event) => event.stopPropagation());
signaturePad.addEventListener("paste", (event) => event.stopPropagation());

// "Use this signature": make the picture, remember it if asked, and close
document.getElementById("sigUse").addEventListener("click", () => {
  const picture = makeSignaturePicture();
  if (!picture) {
    sigMessage.classList.remove("success");
    sigMessage.textContent = {
      draw: "Draw your signature in the box first.",
      type: "Type your name first.",
      picture: "Choose a picture of your signature first.",
    }[sigWay];
    return;
  }
  rememberSignature(sigRemember.checked ? picture : null);
  sigAnswer = picture;
  signaturePad.close();
});

// "Use my saved signature"
document.getElementById("sigUseSaved").addEventListener("click", () => {
  sigAnswer = savedSignature();
  signaturePad.close();
});

// "Forget it": delete the saved signature from this device
document.getElementById("sigForget").addEventListener("click", () => {
  rememberSignature(null);
  sigSaved.hidden = true;
  sigRemember.checked = false;
  sigMessage.classList.add("success");
  sigMessage.textContent = "Your saved signature was forgotten on this device.";
});

// ---------- Remembering (only if you ask) ----------

function savedSignature() {
  try {
    return localStorage.getItem(SIGNATURE_KEY);
  } catch (error) {
    return null; // this browser doesn't allow storage here
  }
}

// Save a signature picture, or forget the saved one (null)
function rememberSignature(picture) {
  try {
    if (picture) localStorage.setItem(SIGNATURE_KEY, picture);
    else localStorage.removeItem(SIGNATURE_KEY);
  } catch (error) {
    // Storage is full or not allowed (private windows, pages opened from a folder): it just isn't remembered
  }
}

// ---------- The three tabs: Draw, Type, Picture ----------

function showSigWay(way) {
  sigWay = way;
  for (const tab of sigTabs) {
    const chosen = tab.dataset.way === way;
    tab.setAttribute("aria-selected", String(chosen));
    tab.tabIndex = chosen ? 0 : -1; // Tab goes to the chosen tab; the arrow keys move between them
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !chosen;
  }
  sigInkRow.hidden = way === "picture"; // a picture keeps its own colors
  sigMessage.textContent = "";
  if (way === "draw") sizeSigCanvas();
  if (way === "type") showSigStyles();
}

for (const tab of sigTabs) {
  tab.addEventListener("click", () => {
    showSigWay(tab.dataset.way);
    if (tab.dataset.way === "type") sigName.focus(); // ready to type your name
  });
  tab.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const next = sigTabs[(sigTabs.indexOf(tab) + step + sigTabs.length) % sigTabs.length];
    showSigWay(next.dataset.way);
    next.focus();
  });
}

// The ink color you picked (black or blue)
function sigInk() {
  return signaturePad.querySelector('input[name="sigInk"]:checked').value;
}
for (const choice of signaturePad.querySelectorAll('input[name="sigInk"]')) {
  choice.addEventListener("change", () => {
    drawSigStrokes();
    showSigStyles();
  });
}

// ---------- 1. Drawing ----------

// Make the drawing area as sharp as the screen (phones have 2 or 3 screen dots per pixel)
function sizeSigCanvas() {
  const box = sigCanvas.getBoundingClientRect();
  if (box.width === 0) return; // not showing yet
  const ratio = Math.min(3, window.devicePixelRatio || 1);
  sigCanvas.width = Math.round(box.width * ratio);
  sigCanvas.height = Math.round(box.height * ratio);
  drawSigStrokes();
}

// Draw lines through a list of points, as smooth curves (each point bends the line toward it)
function drawStroke(context, points) {
  context.beginPath();
  context.moveTo(points[0].x, points[0].y);
  if (points.length === 1) context.lineTo(points[0].x + 0.1, points[0].y); // a dot
  for (let i = 1; i < points.length - 1; i++) {
    const middleX = (points[i].x + points[i + 1].x) / 2;
    const middleY = (points[i].y + points[i + 1].y) / 2;
    context.quadraticCurveTo(points[i].x, points[i].y, middleX, middleY);
  }
  if (points.length > 1) context.lineTo(points[points.length - 1].x, points[points.length - 1].y);
  context.stroke();
}

// Draw every line onto a canvas, `scale` canvas pixels per screen pixel
function paintStrokes(canvas, scale) {
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.save();
  context.scale(scale, scale);
  context.strokeStyle = sigInk();
  context.lineWidth = 2.5;
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const stroke of sigStrokes) drawStroke(context, stroke);
  context.restore();
}

function drawSigStrokes() {
  const box = sigCanvas.getBoundingClientRect();
  if (box.width > 0) paintStrokes(sigCanvas, sigCanvas.width / box.width);
}

// Where the pointer is, in screen pixels from the drawing area's top-left corner
function sigPoint(event) {
  const box = sigCanvas.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

// Pointer events work for a mouse, a finger and a pen alike
let sigDrawing = false;
sigCanvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  sigDrawing = true;
  sigStrokes.push([sigPoint(event)]);
  sigMessage.textContent = "";
  drawSigStrokes();
});
sigCanvas.addEventListener("pointermove", (event) => {
  if (!sigDrawing) return;
  // Fast movements can give several points per event; use them all for smoother lines
  const moves = event.getCoalescedEvents ? event.getCoalescedEvents() : [event];
  for (const move of moves.length ? moves : [event]) sigStrokes[sigStrokes.length - 1].push(sigPoint(move));
  drawSigStrokes();
});
const stopDrawing = () => { sigDrawing = false; };
window.addEventListener("pointerup", stopDrawing);
window.addEventListener("pointercancel", stopDrawing);
window.addEventListener("resize", () => { if (signaturePad.open) sizeSigCanvas(); });

sigClear.addEventListener("click", () => {
  sigStrokes = [];
  drawSigStrokes();
});

// ---------- 2. Typing your name ----------

// The choice of handwriting looks, each showing your name
function showSigStyles() {
  sigStyles.innerHTML = "";
  const name = sigName.value.trim() || "Your name";
  SIGNATURE_STYLES.forEach((style, index) => {
    const choice = document.createElement("button");
    choice.type = "button";
    choice.className = "sig-style";
    choice.setAttribute("role", "radio");
    choice.setAttribute("aria-checked", String(index === sigStyle));
    choice.setAttribute("aria-label", style.name + " style");
    choice.tabIndex = index === sigStyle ? 0 : -1;
    choice.style.fontFamily = style.font;
    choice.style.fontStyle = style.italic ? "italic" : "normal";
    choice.style.color = sigInk();
    choice.textContent = name;
    choice.addEventListener("click", () => {
      sigStyle = index;
      showSigStyles();
      sigStyles.children[index].focus();
    });
    choice.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      sigStyle = (index + step + SIGNATURE_STYLES.length) % SIGNATURE_STYLES.length;
      showSigStyles();
      sigStyles.children[sigStyle].focus();
    });
    sigStyles.append(choice);
  });
}
sigName.addEventListener("input", () => {
  sigMessage.textContent = "";
  showSigStyles();
});
sigName.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  // Stop the Enter key there: otherwise, once this window closes, it would also "press" the
  // Signature button that gets the focus back, and open this window again
  event.preventDefault();
  document.getElementById("sigUse").click();
});

// Write text on a new canvas, big, and return the canvas (also used for text boxes and dates).
// font is a list of font names; italic slants the letters.
function writeText(text, font, color, italic = false) {
  const size = 120; // pixels: big, so it stays sharp when printed
  const fontText = (italic ? "italic " : "") + size + "px " + font;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  context.font = fontText;
  const width = context.measureText(text).width;
  canvas.width = Math.ceil(width + size * 0.6); // room for swashes that reach past the letters
  canvas.height = Math.ceil(size * 1.6);
  context.font = fontText; // changing a canvas's size forgets its settings, so set the font again
  context.fillStyle = color;
  context.textBaseline = "middle";
  context.fillText(text, size * 0.3, canvas.height / 2);
  return canvas;
}

// ---------- 3. A picture of your signature ----------

sigChoose.addEventListener("click", () => sigFile.click());
sigFile.addEventListener("change", async () => {
  const file = sigFile.files[0];
  if (!file) return;
  try {
    const bitmap = await createImageBitmap(file);
    // Big photos are made smaller (1200 pixels across is plenty for a signature)
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    sigUploaded = document.createElement("canvas");
    sigUploaded.width = Math.max(1, Math.round(bitmap.width * scale));
    sigUploaded.height = Math.max(1, Math.round(bitmap.height * scale));
    sigUploaded.getContext("2d").drawImage(bitmap, 0, 0, sigUploaded.width, sigUploaded.height);
    bitmap.close();
    sigMessage.textContent = "";
    showSigPicture();
  } catch (error) {
    sigUploaded = null;
    sigPreview.hidden = true;
    sigMessage.classList.remove("success");
    sigMessage.textContent = "That picture couldn't be opened. Try a PNG or JPG file.";
  }
});
sigSeeThrough.addEventListener("change", () => { if (sigUploaded) showSigPicture(); });

// Make the picture (see-through if asked) and show it
function showSigPicture() {
  sigPicture = document.createElement("canvas");
  sigPicture.width = sigUploaded.width;
  sigPicture.height = sigUploaded.height;
  const context = sigPicture.getContext("2d");
  context.drawImage(sigUploaded, 0, 0);
  if (sigSeeThrough.checked) whiteToSeeThrough(context, sigPicture.width, sigPicture.height);
  sigPreview.src = sigPicture.toDataURL("image/png");
  sigPreview.hidden = false;
}

// Make white and nearly-white parts of a picture see-through, like paper behind ink.
// Light grays fade gradually, so the edges of the ink stay smooth.
function whiteToSeeThrough(context, width, height) {
  const pixels = context.getImageData(0, 0, width, height);
  const data = pixels.data; // red, green, blue, see-through-ness: 4 numbers per pixel
  for (let i = 0; i < data.length; i += 4) {
    const lightest = Math.min(data[i], data[i + 1], data[i + 2]); // how light the darkest color part is
    if (lightest >= 225) data[i + 3] = 0;                          // paper: fully see-through
    else if (lightest > 160) data[i + 3] = Math.round(data[i + 3] * (225 - lightest) / 65); // fading edge
  }
  context.putImageData(pixels, 0, 0);
}

// ---------- The finished picture ----------

// Make the signature picture from the chosen tab, or null if there's nothing yet
function makeSignaturePicture() {
  let canvas;
  if (sigWay === "draw") {
    if (sigStrokes.length === 0) return null;
    // Draw it again 3 times bigger than on screen, so it stays sharp when printed
    const box = sigCanvas.getBoundingClientRect();
    canvas = document.createElement("canvas");
    canvas.width = Math.round(box.width * 3);
    canvas.height = Math.round(box.height * 3);
    paintStrokes(canvas, 3);
  } else if (sigWay === "type") {
    const name = sigName.value.trim();
    if (!name) return null;
    const style = SIGNATURE_STYLES[sigStyle];
    canvas = writeText(name, style.font, sigInk(), style.italic);
  } else {
    if (!sigPicture) return null;
    canvas = sigPicture;
  }
  return trimPicture(canvas);
}

// Cut a picture down to the part that isn't see-through (plus a small margin), as a PNG.
// Returns null if the whole picture is see-through.
function trimPicture(canvas) {
  const { width, height } = canvas;
  const data = canvas.getContext("2d").getImageData(0, 0, width, height).data;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 10) { // this pixel shows
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < 0) return null;
  const margin = 4;
  left = Math.max(0, left - margin);
  top = Math.max(0, top - margin);
  right = Math.min(width - 1, right + margin);
  bottom = Math.min(height - 1, bottom + margin);
  const trimmed = document.createElement("canvas");
  trimmed.width = right - left + 1;
  trimmed.height = bottom - top + 1;
  trimmed.getContext("2d").drawImage(canvas, left, top, trimmed.width, trimmed.height, 0, 0, trimmed.width, trimmed.height);
  return trimmed.toDataURL("image/png");
}
