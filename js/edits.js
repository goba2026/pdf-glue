// Signing and filling in: what your edits to a PDF are, and how they get written into the PDF.
// The window where you make them is in js/editor.js; making a signature is in js/signature.js.
// (All the js/ files share one set of names; index.html loads them in order.)
//
// Your edits to a PDF are kept in its fileInfo, as info.edits (it's missing when there are none):
//   items    the things you put on pages: signatures, text boxes and dates. Each one is
//              { kind: "signature", "text" or "date",
//                picture: a PNG picture of it (as text, a "data:" address),
//                text:    the words (text boxes and dates only),
//                page:    which page (0 is the first),
//                x, y:    where its MIDDLE is, in PDF points (72 per inch) measured from the page's
//                         bottom-left corner, the way PDFs measure (before any turning),
//                width, height: its size in points, the right way up,
//                angle:   0, 90, 180 or 270: how far it's turned (counter-clockwise, like PDFs count)
//                         so it looks the right way up on a page that's turned }
//   fields   the form answers you changed: { "field name": answer }. Answers are text for text boxes,
//            lists and round "radio" buttons, and true/false for tick boxes.
//   flatten  true to make the answers permanent (they become part of the page and can't be changed)
//
// Every output asks pdfBytesFor (js/pdfs.js) for a PDF's bytes, and that uses applyEdits below,
// so the edits show up in every kind of result and in the row's small picture.

// Does this PDF have any edits?
function hasEdits(edits) {
  return Boolean(edits) && (edits.items.length > 0 || Object.keys(edits.fields).length > 0 || edits.flatten);
}

// The short note shown in the file's row, like "✍ Signed · 2 fields filled"
function editsSummary(edits) {
  if (!hasEdits(edits)) return "";
  const parts = [];
  const signatures = edits.items.filter((item) => item.kind === "signature").length;
  const others = edits.items.length - signatures;
  const fields = Object.keys(edits.fields).length;
  if (signatures > 0) parts.push("Signed");
  if (others > 0) parts.push(others + (others === 1 ? " text box" : " text boxes"));
  if (fields > 0) parts.push(fields + (fields === 1 ? " field filled" : " fields filled"));
  if (edits.flatten) parts.push(fields > 0 ? "answers made permanent" : "form made permanent");
  return "✍ " + parts.join(" · ");
}

// Write a PDF's edits into a copy of it. Returns the new PDF's bytes.
// The copy is saved without a password, so once you've unlocked a PDF and edited it,
// the result doesn't need the password again.
async function applyEdits(file, edits) {
  const info = fileInfo.get(file);
  // Always start from the ORIGINAL file, so edits never pile up on top of older edits
  const doc = await PDFLib.PDFDocument.load(await file.arrayBuffer(), { password: info.password });

  // 1. Fill in the form, and make it permanent if you asked
  if (Object.keys(edits.fields).length > 0 || edits.flatten) {
    const form = doc.getForm();
    for (const [name, answer] of Object.entries(edits.fields)) setFieldAnswer(form, name, answer);
    try {
      if (edits.flatten) form.flatten();
    } catch (error) {
      throw new Error(formProblem(error));
    }
  }

  // 2. Put the signatures, text boxes and dates on their pages (on top of everything else)
  const pages = doc.getPages();
  const pictures = new Map(); // each different picture goes into the PDF once, however often it's used
  for (const item of edits.items) {
    const page = pages[item.page];
    if (!page) continue; // can't happen, but never crash over it
    if (!pictures.has(item.picture)) pictures.set(item.picture, await doc.embedPng(item.picture));
    drawItem(page, pictures.get(item.picture), item);
  }

  try {
    return await doc.save();
  } catch (error) {
    throw new Error(formProblem(error));
  }
}

// Put one answer into a form field. Fields that have gone missing are skipped.
function setFieldAnswer(form, name, answer) {
  let field;
  try {
    field = form.getField(name);
  } catch (error) {
    return; // no field with this name
  }
  if (field instanceof PDFLib.PDFTextField) {
    if (!fitsFormFont(answer)) {
      throw new Error('Your answer "' + answer + '" has letters or symbols this PDF\'s form can\'t show ' +
        "(form fields here can only show Western letters). Clear that field and add your words with a Text box instead.");
    }
    field.setText(answer === "" ? undefined : answer); // an empty answer empties the box
  } else if (field instanceof PDFLib.PDFCheckBox) {
    if (answer) field.check();
    else field.uncheck();
  } else if (field instanceof PDFLib.PDFRadioGroup) {
    if (answer === "") field.clear();
    else field.select(answer);
  } else if (field instanceof PDFLib.PDFDropdown || field instanceof PDFLib.PDFOptionList) {
    if (answer === "") field.clear();
    else field.select(answer);
  }
}

// Can the form's standard font (Helvetica) show this text? It only knows Western letters and
// common symbols (the "WinAnsi" set). Anything else would come out as "???".
function fitsFormFont(text) {
  return /^[\t\n\r\x20-\x7E\xA0-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/.test(text);
}

// Explain a problem with a form in plain English
function formProblem(error) {
  const message = String(error && error.message);
  // The form's text is written with a standard font that only knows Western letters
  if (/WinAnsi|cannot encode/i.test(message)) {
    return "One of your answers has letters or symbols this PDF's form can't show. " +
      "Try plain letters, or add your words with a Text box instead.";
  }
  return "This PDF's form couldn't be filled in (" + message + "). Try leaving the form as it was and adding Text boxes instead.";
}

// Draw a signature, text box or date on a page, turned by item.angle around its middle.
// (pdf-lib turns pictures around their bottom-left corner, so we work out where that corner goes.)
function drawItem(page, picture, item) {
  const turn = (item.angle * Math.PI) / 180;
  const cos = Math.round(Math.cos(turn)); // angles are whole quarter turns, so these are -1, 0 or 1
  const sin = Math.round(Math.sin(turn));
  const halfWidth = item.width / 2, halfHeight = item.height / 2;
  page.drawImage(picture, {
    x: item.x - halfWidth * cos + halfHeight * sin,
    y: item.y - halfWidth * sin - halfHeight * cos,
    width: item.width,
    height: item.height,
    rotate: PDFLib.degrees(item.angle),
  });
}

// ---------- Keeping forms fillable in results ----------

// When pages are copied into a new PDF (combining or splitting), pdf-lib brings their form fields
// along as boxes on the page, but doesn't add them to the new PDF's list of fields. They'd look
// filled in but couldn't be changed any more. This adds them to the list, so they still work.
// `pages` are the new copies; `source` is the PDF they came from.
function keepFormFields(doc, source, pages) {
  try {
    const { PDFDict, PDFName } = PDFLib;
    const fields = new Set(); // each field once, even if it shows up in several places
    for (const page of pages) {
      const annotations = page.node.Annots(); // the boxes, links and notes on the page
      if (!annotations) continue;
      for (let i = 0; i < annotations.size(); i++) {
        let field = annotations.lookupMaybe(i, PDFDict);
        if (!field || field.get(PDFName.of("Subtype")) !== PDFName.of("Widget")) continue; // not a form box
        // A box can belong to a group (like one round button of several): use the top of the group
        while (field.lookupMaybe(PDFName.of("Parent"), PDFDict)) field = field.lookup(PDFName.of("Parent"), PDFDict);
        if (field.has(PDFName.of("T"))) fields.add(field); // real fields have a name ("T")
      }
    }
    if (fields.size === 0) return;

    const form = doc.catalog.getOrCreateAcroForm();
    const listed = new Set(form.Fields() ? form.Fields().asArray().map(String) : []); // fields it has already
    for (const field of fields) {
      const ref = doc.context.getObjectRef(field);
      if (ref && !listed.has(String(ref))) {
        form.addField(ref);
        listed.add(String(ref));
      }
    }
    // The form's fonts and text settings, so PDF viewers can draw answers you type later
    const sourceForm = source.catalog.getAcroForm();
    if (sourceForm) {
      const copier = PDFLib.PDFObjectCopier.for(source.context, doc.context);
      for (const key of ["DR", "DA"]) {
        const value = sourceForm.dict.get(PDFName.of(key));
        if (value && !form.dict.has(PDFName.of(key))) form.dict.set(PDFName.of(key), copier.copy(value));
      }
    }
  } catch (error) {
    // An unusual form: the pages are still fine, the fields just won't be fillable in the result
  }
}
