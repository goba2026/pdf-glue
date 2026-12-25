// Tests for how results are put in a .zip and downloaded without keeping extra copies (js/outputs.js)
if (!window.__extraLoaded_zipDownload) {
  window.__extraLoaded_zipDownload = true;

  test("zip: made one file at a time, and byte for byte what zipping everything at once gives", async (h) => {
    // A .zip has the time in it, so stop the clock to be able to compare two of them
    const now = Date.now();
    Date.now = () => now;
    // Watch how much is handed to the zip library in one go
    const zipAll = fflate.zipSync;
    let mostAtOnce = 0;
    fflate.zipSync = (entries, options) => {
      mostAtOnce = Math.max(mostAtOnce, Object.keys(entries).length);
      return zipAll(entries, options);
    };
    // Letters with accents are stored in a special way in a .zip, and two files want the same name
    await h.add(await h.pdf("résumé 日本.pdf", [{}, { text: "two" }, {}]), await h.redBluePicture("photo.png", 40, 20),
      await h.redBluePicture("photo.jpg", 40, 20, "image/jpeg"));
    h.output("split");
    const zip = await h.bytes((await h.runOk()).blob);
    const files = fflate.unzipSync(zip);
    h.equal(Object.keys(files), ["résumé 日本-page-1.pdf", "résumé 日本-page-2.pdf", "résumé 日本-page-3.pdf",
      "photo.pdf", "photo (2).pdf"], "files in the zip");
    h.equal((await h.pdfInfo(files["résumé 日本-page-2.pdf"])).count, 1, "pages in a split PDF");
    h.equal(mostAtOnce, 1, "files handed to the zip library at once");
    const expected = zipAll(files, { level: 0 });
    h.equal(zip.length, expected.length, "size of the zip");
    h.ok(zip.every((byte, i) => byte === expected[i]), "the zip should be the same, byte for byte");
  });

  test("zip: if one result can't be read, nothing is downloaded and the message says so", async (h) => {
    await h.add(await h.pdf("report.pdf", [{}, {}, {}]));
    h.output("split");
    const read = Blob.prototype.arrayBuffer;
    let results = 0;
    Blob.prototype.arrayBuffer = function () {
      const isResult = !(this instanceof File) && this.type === "application/pdf";
      if (isResult && ++results === 2) return Promise.reject(new DOMException("Could not be read", "NotReadableError"));
      return read.call(this);
    };
    const failed = await h.run();
    Blob.prototype.arrayBuffer = read;
    h.equal(failed.downloads.length, 0, "downloads");
    h.ok(failed.isError && failed.message.startsWith("Nothing was split.") && failed.message.includes("try again"),
      "should explain, got: " + failed.message);
    h.equal(Object.keys(await h.unzip((await h.runOk()).blob)).length, 3, "files in the zip when trying again");
  });

  test("zip: results too big for a .zip are refused before any work", async (h) => {
    const huge = (name) => ({ name, blob: { size: 2.5e9, arrayBuffer: () => { throw new Error("shouldn't be read"); } } });
    await deliverResults([huge("a.png"), huge("b.png")], [], "converted");
    h.ok(status.classList.contains("error") && status.textContent.includes("too big for one .zip"),
      "should explain, got: " + status.textContent);
    h.equal(h.downloads.length, 0, "downloads");
  });

  test("download: the temporary address works for minutes, then is taken back", async (h) => {
    const later = []; // long waits are caught here, so the test doesn't have to wait
    const realTimeout = window.setTimeout;
    window.setTimeout = (run, ms, ...rest) => ms >= 60000 ? later.push({ run, ms }) : realTimeout(run, ms, ...rest);
    const made = [];
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => { const url = createObjectURL(blob); made.push(url); return url; };

    download(new Blob(["hello"]), "hello.pdf");
    h.equal(h.downloads.map((each) => each.name), ["hello.pdf"], "downloads");
    h.equal(await (await fetch(made[0])).text(), "hello", "the address straight after the click");
    h.equal(later.length, 1, "addresses waiting to be taken back");
    h.ok(later[0].ms >= 5 * 60000, "an iPhone's question can stay open for a while, got " + later[0].ms + " ms");
    later[0].run();
    const stillThere = await fetch(made[0]).then(() => true, () => false);
    h.ok(!stillThere, "the address should be gone, so the browser can free the file");
  });
}
