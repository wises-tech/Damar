"""Build and reopen a portable two-layer SVG. Render both versions with Inkscape."""
import base64
from pathlib import Path
from xml.etree import ElementTree as ET
import sys

if sys.argv[1] == "compose":
    photo = base64.b64encode(Path("photo.png").read_bytes()).decode("ascii")
    Path("cover.svg").write_text(f'''<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="320" height="180">
<defs><mask id="crop"><rect x="6" y="6" width="308" height="168" rx="14" fill="white"/></mask></defs>
<g inkscape:groupmode="layer" inkscape:label="Photo" id="photo"><image mask="url(#crop)" width="320" height="180" xlink:href="data:image/png;base64,{photo}"/></g>
<g inkscape:groupmode="layer" inkscape:label="Caption" id="caption"><rect x="20" y="116" width="226" height="46" rx="6" fill="#11253d"/>
<text id="title" x="32" y="146" font-family="DejaVu Sans" font-size="22" fill="white">Damar / Semarang</text></g></svg>''')
else:
    origin = Path("cover.svg").read_bytes()
    title = ET.fromstring(origin).find(".//*[@id='title']")
    if title.text != "Damar / Semarang":
        raise ValueError("stale title")
    Path("updated.svg").write_bytes(origin.replace(b"Damar / Semarang", b"Damar / Jakarta", 1))
