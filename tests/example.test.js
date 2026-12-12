// Example of a separate test file. Copy this pattern for a new feature: tests/<feature>.test.js
if (!window.__extraLoaded_example) {
  window.__extraLoaded_example = true;

  test("example: the privacy note is on the page", async (h) => {
    h.ok(document.querySelector(".privacy").textContent.includes("never leave your computer"), "privacy note missing");
  });
}
