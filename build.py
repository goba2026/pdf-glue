"""Build a single-file version of PDF Glue that you can share.

It reads index.html and pastes everything it loads (the css and js folders, the
libraries in lib, and pdf.js with its helper files) straight into the page, then
writes the result to dist/pdf-combiner.html (and a copy to dist/site/index.html).

Run it from this folder with:   python3 build.py
"""

import re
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
# pdf.js is a "module" (a newer kind of script) and is only started when needed, so it's stored
# as plain text here; the page turns it back into code when you first convert a PDF to pictures.
import base64

pdfjs_license = (here / "lib/pdfjs/LICENSE.txt").read_text(encoding="utf-8")
for element_id, library_file in (("inline-pdfjs", "lib/pdfjs/pdf.min.mjs"),
                                 ("inline-pdfjs-worker", "lib/pdfjs/pdf.worker.min.mjs")):
    code = (here / library_file).read_text(encoding="utf-8")
    for bad in ("</script", "<script", "<!--"):
        if bad in code.lower():
            raise SystemExit(f"{library_file} contains {bad!r}, so it can't be pasted into a page safely.")
    inline += f'  <script type="text/plain" id="{element_id}">\n{code}\n</script>\n'

# Helper files pdf.js asks for (decoders for scanned pages, and form checkmark fonts), stored as base64 text
for helper in ("wasm/jbig2.wasm", "wasm/openjpeg.wasm",
               "standard_fonts/FoxitSymbol.pfb", "standard_fonts/FoxitDingbats.pfb"):
    data = base64.b64encode((here / "lib/pdfjs" / helper).read_bytes()).decode("ascii")
    inline += f'  <script type="text/plain" data-helper="{helper}">{data}</script>\n'

# Licenses for pdf.js and its helper files (Apache 2.0, BSD), kept with the code as the licenses ask
licenses = pdfjs_license
for license_file in ("wasm/LICENSE_PDFJS_JBIG2", "wasm/LICENSE_JBIG2", "wasm/LICENSE_PDFJS_OPENJPEG",
                     "wasm/LICENSE_OPENJPEG", "standard_fonts/LICENSE_FOXIT"):
    licenses += f"\n\n===== {license_file} =====\n" + (here / "lib/pdfjs" / license_file).read_text(encoding="utf-8")
if "</script" in licenses.lower():
    raise SystemExit("A license file contains </script.")
inline += f'  <script type="text/plain" id="pdfjs-licenses">\npdf.js 6.5.438 by Mozilla and its helper files:\n\n{licenses}\n</script>\n'

inline = inline.rstrip("\n")
page = page.replace(old_section, inline)


# The installable-app link (manifest) only works on the website, so the single file leaves it out.
# (Its icons are already written into the page, and js/app.js skips the offline helper on file://.)
manifest_link = '<link rel="manifest" href="manifest.webmanifest">'
if page.count(manifest_link) != 1:
    raise SystemExit("Could not find the manifest link in index.html.")
page = re.sub(r"\n[ \t]*<!-- The app manifest:.*?-->", "", page, flags=re.S)
page = re.sub(r"\n[ \t]*" + re.escape(manifest_link), "", page)


# Our own files: the look (css folder) and the behavior (js folder)
def paste_css(match):
    css = (here / match.group(1)).read_text(encoding="utf-8")
    if "</style" in css.lower():
        raise SystemExit(f"{match.group(1)} contains </style.")
    return f"<style>\n/* {match.group(1)} */\n{css}</style>"


def paste_js(match):
    code = (here / match.group(1)).read_text(encoding="utf-8")
    if "</script" in code.lower() or "<!--" in code:
        raise SystemExit(f"{match.group(1)} contains </script or <!--, so it can't be pasted into a page safely.")
    return f"<script>\n/* {match.group(1)} */\n{code}</script>"


page = re.sub(r'<link rel="stylesheet" href="(css/[\w-]+\.css)">', paste_css, page)
page = re.sub(r'<script src="(js/[\w-]+\.js)"></script>', paste_js, page)

# Anything still pointing at a local file would be missing when the single file is shared
leftovers = re.findall(r'(?:src|href)="(?!https?:|data:|#)([^"]+)"', page)
if leftovers:
    raise SystemExit(f"These files are still loaded separately: {leftovers}")

out = here / "dist" / "pdf-combiner.html"
out.parent.mkdir(exist_ok=True)
out.write_text(page, encoding="utf-8")
# Same file as index.html in its own folder, ready to drag onto Netlify if ever needed
site = here / "dist" / "site" / "index.html"
site.parent.mkdir(exist_ok=True)
site.write_text(page, encoding="utf-8")
print(f"Wrote {out} ({out.stat().st_size / 1024:.0f} KB)")


# ---------- The offline copy list in sw.js (the website's service worker) ----------
# sw.js saves a copy of every file below so the website works with no internet. Its VERSION is a
# fingerprint of all those files: when any of them changes, VERSION changes, and that's how
# browsers know a new version is ready. So run this script after changing any app file.
import hashlib

app_files = ["./", "manifest.webmanifest"]
for folder, pattern in (("css", "*.css"), ("js", "*.js"), ("lib", "*.js"), ("lib/pdfjs", "*.mjs"),
                        ("lib/pdfjs/wasm", "*.wasm"), ("lib/pdfjs/standard_fonts", "*.pfb"), ("icons", "*.png")):
    app_files += sorted(f"{folder}/{file.name}" for file in (here / folder).glob(pattern)
                        if file.name != "share.png")  # the link-preview picture isn't needed offline

fingerprint = hashlib.sha256()
for name in app_files:
    data = (here / ("index.html" if name == "./" else name)).read_bytes()
    fingerprint.update(name.encode("utf-8") + b"\n" + data + b"\n")
version = fingerprint.hexdigest()[:12]

sw_file = here / "sw.js"
sw = sw_file.read_text(encoding="utf-8")
start_marker = "// ---- build.py writes the lines below."
end_marker = "// ---- end of the lines build.py writes ----"
first = sw.index("\n", sw.index(start_marker)) + 1
last = sw.index(end_marker)
listing = "".join(f'  "{name}",\n' for name in app_files)
new_sw = sw[:first] + f'const VERSION = "{version}";\nconst FILES = [\n{listing}];\n' + sw[last:]
if new_sw != sw:
    sw_file.write_text(new_sw, encoding="utf-8")
print(f"sw.js: version {version}, {len(app_files)} files saved for offline use")
