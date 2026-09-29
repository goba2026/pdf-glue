"""Build a single-file version of the PDF Combiner that you can share.

It reads index.html, replaces the line that loads lib/pdf-lib.min.js with the
library's full text pasted straight into the page, and writes the result to
dist/pdf-combiner.html.

Run it from this folder with:   python3 build.py
"""

from pathlib import Path

here = Path(__file__).parent
page = (here / "index.html").read_text(encoding="utf-8")
library = (here / "lib" / "pdf-lib.min.js").read_text(encoding="utf-8")
license_text = (here / "lib" / "LICENSE.txt").read_text(encoding="utf-8")

# The library comment plus <script> line in index.html that we are going to replace
start = page.find("<!-- The library:")
tag = '<script src="lib/pdf-lib.min.js"></script>'
end = page.find(tag) + len(tag)
if start == -1 or page.count(tag) != 1 or end < start:
    raise SystemExit("Could not find the library section in index.html.")
old_section = page[start:end]

# Text that would end or confuse an inline <script> if it appeared inside the library
for bad in ("</script", "<script"):
    if bad in library:
        raise SystemExit(f"The library contains {bad!r}, so it can't be pasted into a page safely.")

inline = (
    "<!-- The library (pdf-lib) is included below, so this file works on its own. -->\n"
    "  <script>\n"
    "/* pdf-lib (@cantoo/pdf-lib 2.11.1), included under the MIT license:\n"
    + license_text.replace("*/", "* /")
    + "\n*/\n"
    + library
    + "\n</script>"
)

out = here / "dist" / "pdf-combiner.html"
out.parent.mkdir(exist_ok=True)
out.write_text(page.replace(old_section, inline), encoding="utf-8")
print(f"Wrote {out} ({out.stat().st_size / 1024:.0f} KB)")
