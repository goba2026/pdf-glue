// Tests for the installable app (manifest, offline helper sw.js, Install note, Open with, Share)
// and for the result panel (preview, Download, Print, and the "Download straight away" setting).
if (!window.__extraLoaded_appPreview) {
  window.__extraLoaded_appPreview = true;

  // ---------- Small helpers for these tests ----------

  // Wait until the offline helper (sw.js) is installed and looking after this page
  async function offlineHelperReady(h) {
    const registration = await navigator.serviceWorker.ready;
    await h.waitFor(() => navigator.serviceWorker.controller, "sw.js to look after the page");
    return registration;
  }

  // Flip the test server's switches (see the top of tests/run.mjs)
  const internet = (base, on) => fetch(base + "/__test/offline?on=" + (on ? "0" : "1"));

  // Open the app in a frame (like opening it again later) and wait until it has loaded
  async function openAppInFrame(address) {
    const frame = document.createElement("iframe");
    frame.src = address;
    document.body.append(frame);
    await new Promise((resolve, reject) => {
      frame.onload = resolve;
      setTimeout(() => reject(new Error("The app didn't open in the frame")), 10000);
    });
    return frame.contentWindow;
  }

  // Run a job with the preview showing, and wait for the panel to appear
  async function runWithPreview(h) {
    h.usePreview();
    const result = await h.run();
    h.ok(!result.isError, "Expected success, but got: " + result.message);
    h.equal(result.downloads.length, 0, "nothing downloads until you click Download");
    h.ok(!resultPanel.hidden, "the result panel should show");
    return result;
  }

  // Swap the real print window for a pretend one, and remember what was printed
  function watchPrinting() {
    const printed = [];
    window.askBrowserToPrint = (win) => printed.push(win);
    return printed;
  }

  // ---------- The installable app ----------

  test("app: the manifest has everything Chrome needs to install PDF Glue", async (h) => {
    const link = document.querySelector('link[rel="manifest"]');
    h.ok(link, "the page should link to the manifest");
    const response = await fetch(link.href);
    h.ok(response.ok, "manifest.webmanifest should load");
    const manifest = await response.json();
    h.equal([manifest.name, manifest.short_name, manifest.display], ["PDF Glue", "PDF Glue", "standalone"], "name and display");
    h.equal(manifest.theme_color, document.querySelector('meta[name="theme-color"]').content, "theme color matches the page");
    h.equal(manifest.start_url, "./", "start address");
    // The icons exist, are PNGs of the size they say, and one is "maskable" (for Android's round icons)
    for (const icon of manifest.icons) {
      const picture = await h.image(await (await fetch(new URL(icon.src, link.href))).blob());
      h.equal([picture.width, picture.height].join("x"), icon.sizes, icon.src + " size");
    }
    h.equal(manifest.icons.map((icon) => icon.sizes + " " + icon.purpose), ["192x192 any", "512x512 any", "512x512 maskable"], "icons");
    // "Open with" and "Share" accept PDFs and every picture type the app reads
    const accepts = manifest.file_handlers[0].accept;
    h.equal(Object.keys(accepts), ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif", "image/bmp"], "file types for Open with");
    h.equal([manifest.share_target.method, manifest.share_target.enctype], ["POST", "multipart/form-data"], "share target");
    h.ok(manifest.share_target.params.files[0].accept.includes("application/pdf"), "PDFs can be shared to the app");
  });

  test("app: sw.js lists every app file and its version is up to date (run python3 build.py if not)", async (h) => {
    const sw = await (await fetch(h.base + "/sw.js")).text();
    const version = sw.match(/const VERSION = "(\w+)";/)[1];
    const files = JSON.parse(sw.match(/const FILES = (\[[\s\S]*?\]);/)[1].replace(/,\s*\]/, "]"));
    // Everything the page loads must be saved for offline use
    const loaded = [...document.querySelectorAll("script[src], link[rel=stylesheet]")].map((el) => el.getAttribute("src") || el.getAttribute("href"));
    for (const file of [...loaded, "lib/pdfjs/pdf.min.mjs", "lib/pdfjs/pdf.worker.min.mjs", "lib/pdfjs/wasm/jbig2.wasm", "manifest.webmanifest"]) {
      h.ok(files.includes(file), file + " is missing from the list in sw.js. Run python3 build.py");
    }
    // The fingerprint of all of them, worked out the same way as build.py does
    const parts = [];
    for (const name of files) {
      const response = await fetch(new URL(name === "./" ? "index.html" : name, h.base + "/"), { cache: "no-store" });
      h.ok(response.ok, name + " couldn't be loaded");
      parts.push(new TextEncoder().encode(name + "\n"), new Uint8Array(await response.arrayBuffer()), new TextEncoder().encode("\n"));
    }
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await new Blob(parts).arrayBuffer()));
    const expected = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 12);
    h.equal(version, expected, "VERSION in sw.js (an app file changed: run python3 build.py)");
  });

  test("app: with the internet cut, the app opens and turns a PDF into a JPG", async (h) => {
    await offlineHelperReady(h);
    h.ok(updateNote.hidden, "the first install shouldn't say a new version is ready");
    const pdf = await h.pdf("doc.pdf", [{ color: [1, 0, 0] }]);
    await internet(h.base, false);
    try {
      // Prove the internet really is gone: a file that isn't saved for offline use can't load
      const notSaved = await fetch(h.base + "/tests/fixtures/locked.pdf").then(() => "loaded", () => "failed");
      h.equal(notSaved, "failed", "loading a file that isn't saved, with the internet cut");

      // Open the app again with no internet, and convert a PDF page to a JPG
      const app = await openAppInFrame(location.pathname + "?offline-visit");
      h.ok(app.document.title.startsWith("PDF Glue"), "the app opened, got: " + app.document.title);
      const saved = [];
      app.download = (blob, name) => saved.push({ blob, name }); // catch the download
      app.skipPreview.checked = true;
      app.addFiles([new app.File([await pdf.arrayBuffer()], pdf.name, { type: pdf.type })]); // a File from the frame's own page
      const appFileInfo = app.eval("fileInfo"); // (names made with const or let need eval to reach them)
      await h.waitFor(() => [...appFileInfo.values()][0].state === "ok", "the PDF to be checked");
      app.outputFormat.value = "jpg";
      app.outputFormat.dispatchEvent(new Event("change"));
      const appStatus = app.document.getElementById("status"); // (window.status is something else)
      app.combineButton.click();
      await h.waitFor(() => saved.length === 1 || appStatus.classList.contains("error"), "the JPG", 30);
      h.ok(!appStatus.classList.contains("error"), "converting failed offline: " + appStatus.textContent);
      h.equal(saved[0].name, "doc-page-1.jpg", "file name");
      const picture = await h.image(saved[0].blob);
      h.equal([picture.width, picture.height], [1275, 1650], "JPG size");
      h.color(picture.pixel(0.5, 0.03), [255, 0, 0], "the red bar at the top");
    } finally {
      await internet(h.base, true);
    }
  });

  test("app: a new version shows the note, and Reload switches to it", async (h) => {
    const registration = await offlineHelperReady(h);
    let reloaded = false;
    reloadPage = () => { reloaded = true; }; // a real reload would end the test
    try {
      await fetch(h.base + "/__test/new-version"); // the server now has a changed sw.js
      await registration.update();
      await h.waitFor(() => !updateNote.hidden, "the new-version note", 30);
      h.ok(updateNote.textContent.includes("new version"), "the note's words");
      h.ok(registration.waiting, "the new version waits until you click Reload");
      h.ok(!reloaded, "nothing reloads by itself");
      document.getElementById("updateReload").click();
      await h.waitFor(() => reloaded, "the page to reload after the new version takes over");
      h.ok(!registration.waiting, "the new version took over");
    } finally {
      await registration.unregister(); // so the next tests start with the normal sw.js again
    }
  });

  test("app: Not now hides the new-version note", async (h) => {
    showUpdateNote({ postMessage() {} });
    h.ok(!updateNote.hidden, "the note shows");
    document.getElementById("updateLater").click();
    h.ok(updateNote.hidden, "the note hides");
  });

  test("app: Open with → PDF Glue adds the files to the list (launchQueue)", async (h) => {
    const handle = (file) => ({ getFile: async () => file });
    await openLaunchedFiles({ files: [
      handle(await h.pdf("report.pdf", [{}, {}])),
      { getFile: async () => { throw new Error("gone"); } }, // a file that disappeared is skipped
      handle(await h.redBluePicture("photo.webp", 40, 20, "image/webp")),
    ] });
    await h.settle();
    h.equal(h.names(), ["report.pdf", "photo.webp"], "files in the list");
    await openLaunchedFiles({ files: [] }); // opening the app without files changes nothing
    h.equal(h.names().length, 2, "still two files");
    h.equal((await h.pdfInfo((await h.runOk()).blob)).count, 3, "pages in the combined PDF");
  });

  test("app: Share → PDF Glue keeps the files in sw.js and the page picks them up", async (h) => {
    await offlineHelperReady(h);
    const form = new FormData();
    form.append("files", await h.pdf("shared.pdf", [{}]));
    form.append("files", await h.redBluePicture("shared photo.png", 40, 20));
    // What Android does when you share: send the files to share-target. sw.js keeps them and sends
    // the browser on to the app.
    const answer = await fetch("share-target", { method: "POST", body: form });
    h.ok((await answer.text()).includes("<title>PDF Glue"), "the app page comes back (from the offline copy)");
    h.equal((await (await caches.open("pdf-glue-shared")).keys()).length, 2, "files kept for the page");

    history.replaceState(null, "", location.pathname + "?shared=2"); // like arriving at that address
    await pickUpSharedFiles();
    await h.settle();
    h.equal(h.names(), ["shared.pdf", "shared photo.png"], "files in the list");
    h.equal(location.search, "", "the address is tidied, so reloading doesn't add them again");
    h.equal((await (await caches.open("pdf-glue-shared")).keys()).length, 0, "the kept files are cleared away");

    history.replaceState(null, "", location.pathname + "?shared=0"); // the share didn't reach sw.js
    await pickUpSharedFiles();
    h.ok(status.classList.contains("error") && status.textContent.includes("Try sharing them again"), "explains, got: " + status.textContent);
  });

  test("app: Chrome itself offers to install PDF Glue, and the Install note appears", async (h) => {
    await offlineHelperReady(h);
    // Chrome only offers this when the manifest, icons and offline helper are all good enough
    await h.waitFor(() => installPrompt && installPrompt.isTrusted, "Chrome's offer to install (beforeinstallprompt)", 20);
    h.ok(!installNote.hidden, "the Install note shows");
  });

  test("app: the Install note shows only when offered; ✕ is remembered", async (h) => {
    // Chrome's own offer (tested above) arrives a moment after the page opens. Wait for it, then use pretend ones.
    await offlineHelperReady(h);
    await h.waitFor(() => installPrompt && installPrompt.isTrusted, "Chrome's offer to install", 20);
    installPrompt = null;
    installNote.hidden = true;
    const offer = () => {
      const event = new Event("beforeinstallprompt", { cancelable: true });
      event.prompt = () => { event.prompted = true; };
      event.userChoice = Promise.resolve({ outcome: "accepted" });
      window.dispatchEvent(event);
      return event;
    };
    const first = offer();
    h.ok(first.defaultPrevented && !installNote.hidden, "our note replaces the browser's pop-up");
    document.getElementById("installButton").click();
    await h.sleep(10);
    h.ok(first.prompted, "Install asks the browser to install");
    h.ok(installNote.hidden, "the note hides afterwards");

    offer();
    h.ok(!installNote.hidden, "offered again (say, you said no in the browser's question)");
    document.getElementById("installDismiss").click();
    h.ok(installNote.hidden, "✕ hides it");
    offer();
    h.ok(installNote.hidden, "...and it stays hidden");
    h.equal(localStorage.getItem("pdfGlueInstallTipHidden"), "yes", "remembered");
  });

  test("app: the Add to Home Screen tip is only for Safari on iPhones and iPads", async (h) => {
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    const ipad = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    const chromeIphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1";
    h.ok(isIosSafariInBrowser(iphone, "iPhone", 5, false), "Safari on an iPhone");
    h.ok(isIosSafariInBrowser(ipad, "MacIntel", 5, false), "Safari on an iPad (which says it's a Mac)");
    h.ok(!isIosSafariInBrowser(iphone, "iPhone", 5, true), "not once it's on the Home Screen");
    h.ok(!isIosSafariInBrowser(ipad, "MacIntel", 0, false), "not Safari on a Mac");
    h.ok(!isIosSafariInBrowser(chromeIphone, "iPhone", 5, false), "not other browsers on iPhone");
    h.ok(!isIosSafariInBrowser(navigator.userAgent, navigator.platform, navigator.maxTouchPoints, false), "not this Chrome");
    h.ok(iosInstallNote.hidden, "hidden here");
  });

  test("single file: no manifest and no offline helper; the preview still draws PDFs", async (h) => {
    h.ok(!document.querySelector('link[rel="manifest"]'), "the single file has no manifest link");
    await h.sleep(200);
    h.ok(!navigator.serviceWorker || !navigator.serviceWorker.controller, "no service worker from a folder");
    await h.add(await h.pdf("a.pdf", [{}, {}]));
    await runWithPreview(h);
    await h.waitFor(() => resultPreview.querySelectorAll("img.result-page").length === 2, "two page pictures");
  }, { page: "single" });

  // ---------- The result panel ----------

  test("preview: a combined PDF shows its pages, name and size; Download saves it; Close tidies up", async (h) => {
    await h.add(await h.pdf("a.pdf", [{ color: [1, 0, 0] }, {}]), await h.redBluePicture("wide.png", 400, 200));
    const result = await runWithPreview(h);
    h.equal(result.message, "Done! Have a look below, then download or print it.", "message");
    h.equal(resultName.textContent, "combined.pdf", "file name");
    await h.waitFor(() => resultPreview.querySelectorAll("img.result-page").length === 3, "three page pictures");
    h.ok(/^\d+ KB · 3 pages$/.test(resultDetails.textContent), "size and pages, got: " + resultDetails.textContent);
    h.ok(!resultPrint.hidden, "PDFs can be printed");
    const firstPage = await h.image(await (await fetch(resultPreview.querySelector("img").src)).blob());
    h.color(firstPage.pixel(0.5, 0.03), [255, 0, 0], "page 1 is drawn (red bar on top)");

    resultDownload.click();
    h.equal(h.downloads.length, 1, "Download saves the file");
    h.equal(h.downloads[0].name, "combined.pdf", "downloaded name");
    h.equal((await h.pdfInfo(h.downloads[0].blob)).count, 3, "downloaded pages");
    h.ok(!resultPanel.hidden, "the panel stays open after downloading (you might print too)");

    resultClose.click();
    h.ok(resultPanel.hidden, "Close hides the panel");
    h.equal(resultPreview.children.length, 0, "the preview is cleared");
    h.equal(status.textContent, "", "the Done message goes too");
  });

  test("preview: long PDFs show the first 10 pages and say how many there are", async (h) => {
    await h.add(await h.pdf("long.pdf", Array.from({ length: 12 }, () => ({ size: [200, 200] }))));
    await runWithPreview(h);
    await h.waitFor(() => resultPreview.textContent.includes("first 10 of 12 pages"), "the 'first 10 of 12' note");
    h.equal(resultPreview.querySelectorAll("img.result-page").length, 10, "page pictures");
  });

  test("preview: pictures, a zip of pictures, and a zip of PDFs", async (h) => {
    await h.add(await h.redBluePicture("photo.png", 40, 20));
    h.output("jpg");
    await runWithPreview(h);
    h.equal(resultName.textContent, "photo.jpg", "a single picture keeps its name");
    const picture = resultPreview.querySelector("img.result-picture");
    h.ok(picture, "the picture is shown");
    await picture.decode();
    h.equal([picture.naturalWidth, picture.naturalHeight], [40, 20], "picture size");
    h.ok(!resultPrint.hidden, "pictures can be printed");

    await h.add(await h.redBluePicture("second.png", 20, 20));
    await runWithPreview(h);
    h.equal(resultName.textContent, "combined.zip", "zip name");
    h.ok(resultDetails.textContent.endsWith("· 2 files inside"), "details, got: " + resultDetails.textContent);
    h.equal([...resultPreview.querySelectorAll(".result-files .name")].map((el) => el.textContent), ["photo.jpg", "second.jpg"], "files listed");
    h.equal(resultPreview.querySelectorAll(".result-files img").length, 2, "small pictures of each");
    h.ok(!resultPrint.hidden, "a zip of pictures can be printed");
    resultDownload.click();
    h.equal(Object.keys(await h.unzip(h.downloads[0].blob)), ["photo.jpg", "second.jpg"], "the zip downloads");

    clearButton.click();
    await h.add(await h.pdf("report.pdf", [{ color: [0, 0, 1] }, {}]));
    h.output("split");
    await runWithPreview(h);
    h.ok(resultPrint.hidden, "a zip of PDFs can't be printed in one go");
    await h.waitFor(() => resultPreview.querySelectorAll(".result-files canvas").length === 2, "first-page pictures of the PDFs");
  });

  test("preview: a new job replaces the last preview", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}]));
    await runWithPreview(h);
    h.output("png");
    await runWithPreview(h);
    h.equal(document.querySelectorAll("#resultPanel").length, 1, "one panel");
    h.equal(resultName.textContent, "a-page-1.png", "shows the new result");
    h.equal(resultPreview.querySelectorAll("img.result-page").length, 0, "the old PDF pages are gone");
    h.ok(resultPreview.querySelector("img.result-picture"), "the new picture is shown");
  });

  test("preview: the long picture's 'made smaller' note still shows", async (h) => {
    await h.add(await h.pdf("tall.pdf", Array.from({ length: 6 }, () => ({ size: [200, 2000] })))); // too tall for browsers
    h.output("long");
    const result = await runWithPreview(h);
    h.ok(result.message.includes("made smaller to fit") && result.message.includes("Have a look below"), "message, got: " + result.message);
  });

  test("preview: Download straight away skips the panel, and is remembered", async (h) => {
    h.usePreview();
    skipPreview.checked = true;
    skipPreview.dispatchEvent(new Event("change"));
    h.equal(JSON.parse(localStorage.getItem("pdfGlueSettings")).skipPreview, true, "remembered");
    await h.add(await h.pdf("a.pdf", [{}]));
    const result = await h.run();
    h.equal(result.downloads.length, 1, "downloads straight away");
    h.equal(result.message, "Done! Your download should start.", "message");
    h.ok(resultPanel.hidden, "no panel");

    // Next visit: still ticked. Untick it, and the preview comes back.
    skipPreview.checked = false;
    restoreSettings();
    h.ok(skipPreview.checked, "ticked again on the next visit");
    skipPreview.checked = false;
    skipPreview.dispatchEvent(new Event("change"));
    h.equal(JSON.parse(localStorage.getItem("pdfGlueSettings")).skipPreview, false, "unticking is remembered too");
    await runWithPreview(h);
  });

  test("preview: starts off showing the preview (the setting isn't ticked)", async (h) => {
    const app = await openAppInFrame(location.pathname + "?fresh");
    h.ok(!app.skipPreview.checked, "Download straight away is off at first");
    h.ok(app.document.getElementById("resultPanel").hidden, "the panel starts hidden");
  });

  test("print: a picture goes on paper by itself", async (h) => {
    const printed = watchPrinting();
    await h.add(await h.redBluePicture("photo.png", 40, 20));
    h.output("png");
    await runWithPreview(h);
    resultPrint.click();
    await h.waitFor(() => printed.length === 1, "the print window");
    h.ok(printed[0] === window, "prints this page");
    h.equal(printArea.querySelectorAll("img").length, 1, "the picture is in the print area");
    h.ok(document.body.classList.contains("printing-result"), "only the print area is printed");
    window.dispatchEvent(new Event("afterprint"));
    h.ok(!document.body.classList.contains("printing-result"), "after printing, Ctrl+P prints the page normally");
    resultClose.click();
    h.equal(printArea.children.length, 0, "Close clears the print area");
  });

  test("print: a zip of pictures prints every picture", async (h) => {
    const printed = watchPrinting();
    await h.add(await h.redBluePicture("one.png", 40, 20), await h.redBluePicture("two.png", 40, 20));
    h.output("jpg");
    await runWithPreview(h);
    resultPrint.click();
    await h.waitFor(() => printed.length === 1, "the print window");
    h.equal(printArea.querySelectorAll("img").length, 2, "both pictures are in the print area");
  });

  test("print: a PDF prints with Chrome's PDF viewer on computers, and as pictures elsewhere", async (h) => {
    const printed = watchPrinting();
    await h.add(await h.pdf("a.pdf", [{}, {}, {}]));
    await runWithPreview(h);

    // Chrome or Edge on a computer: an invisible frame with the PDF, printed by the browser's viewer
    browserPrintsPdfsItself = () => true;
    resultPrint.click();
    await h.waitFor(() => printed.length === 1, "the PDF frame to print");
    const frame = document.querySelector("iframe.print-frame");
    h.ok(frame && printed[0] === frame.contentWindow, "prints the frame with the PDF in it");
    h.ok(frame.src.startsWith("blob:"), "the frame shows the result");

    // Phones, Safari, Firefox: pictures of every page
    browserPrintsPdfsItself = () => false;
    resultPrint.click();
    await h.waitFor(() => printed.length === 2, "the print window", 20);
    h.ok(printed[1] === window, "prints the page");
    h.ok(!document.querySelector("iframe.print-frame"), "the old frame is cleared away");
    h.equal(printArea.querySelectorAll("img").length, 3, "a picture of each page");
    h.equal(status.textContent, "Done! Your print window should open.", "message");
  });

  test("print: the real check for Chrome's own PDF printing", async (h) => {
    // This Chrome on a computer should use its own PDF viewer for printing
    h.equal(browserPrintsPdfsItself(), navigator.pdfViewerEnabled === true, "uses Chrome's viewer when it has one");
  });

  test("preview: index.html opened from a folder explains there's no PDF preview, Download still works", async (h) => {
    await h.add(await h.pdf("a.pdf", [{}]));
    await runWithPreview(h);
    await h.waitFor(() => resultPreview.textContent.includes("preview isn't available here"), "the explanation");
    resultDownload.click();
    h.equal(h.downloads.length, 1, "downloads");
  }, { page: "indexFile" });
}
