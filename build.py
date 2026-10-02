"""Build a single-file version of the PDF Combiner that you can share.

It reads index.html, replaces the line that loads lib/pdf-lib.min.js with the
library's full text pasted straight into the page, and writes the result to
dist/pdf-combiner.html.

Run it from this folder with:   python3 build.py
"""

from pathlib import Path

here = Path(__file__).parent
page = (here / "index.html").read_text(encoding="utf-8")

# The libraries to paste into the page: (script line in index.html, label, file, license file)
libraries = [
    ('<script src="lib/pdf-lib.min.js"></script>', "pdf-lib (@cantoo/pdf-lib 2.11.1)",
     "lib/pdf-lib.min.js", "lib/LICENSE.txt"),
    ('<script src="lib/fflate.min.js"></script>', "fflate 0.8.3",
     "lib/fflate.min.js", "lib/fflate-LICENSE.txt"),
]

# The section of index.html to replace: from the library comment to the last library <script> line
start = page.find("<!-- The library:")
last_tag = libraries[-1][0]
end = page.find(last_tag) + len(last_tag)
if start == -1 or page.count(last_tag) != 1 or end < start:
    raise SystemExit("Could not find the library section in index.html.")
old_section = page[start:end]
for tag, *_ in libraries:
    if tag not in old_section:
        raise SystemExit(f"Could not find {tag} in the library section of index.html.")

inline = "<!-- The libraries (pdf-lib and fflate) are included below, so this file works on its own. -->\n"
for tag, label, library_file, license_file in libraries:
    library = (here / library_file).read_text(encoding="utf-8")
    license_text = (here / license_file).read_text(encoding="utf-8")
    # Text that would end or confuse an inline <script> if it appeared inside the library
    for bad in ("</script", "<script"):
        if bad in library:
            raise SystemExit(f"{library_file} contains {bad!r}, so it can't be pasted into a page safely.")
    inline += (
        "  <script>\n"
        f"/* {label}, included under the MIT license:\n"
        + license_text.replace("*/", "* /")
        + "\n*/\n"
        + library
        + "\n</script>\n"
    )
inline = inline.rstrip("\n")

out = here / "dist" / "pdf-combiner.html"
out.parent.mkdir(exist_ok=True)
out.write_text(page.replace(old_section, inline), encoding="utf-8")
print(f"Wrote {out} ({out.stat().st_size / 1024:.0f} KB)")
