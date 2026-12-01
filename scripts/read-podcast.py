"""Read a bounded public RSS document. Never resolve DTDs or external entities."""
import json
import sys
import xml.etree.ElementTree as ET
from html import unescape
from html.parser import HTMLParser


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def plain(value, limit=600):
    parser = PlainText()
    parser.feed(value or "")
    return " ".join(unescape(" ".join(parser.parts)).split())[:limit]


raw = sys.stdin.buffer.read(2 * 1024 * 1024 + 1)
if len(raw) > 2 * 1024 * 1024 or b"<!DOCTYPE" in raw.upper() or b"<!ENTITY" in raw.upper():
    raise ValueError("Unsupported RSS")
root = ET.fromstring(raw)
channel = root.find("channel")
if channel is None:
    raise ValueError("Missing RSS channel")
items = []
for item in channel.findall("item")[:100]:
    enclosure = item.find("enclosure")
    if enclosure is None or enclosure.get("type") not in ("audio/mpeg", "audio/mp3"):
        continue
    items.append({
        "guid": (item.findtext("guid") or enclosure.get("url", ""))[:1000],
        "title": plain(item.findtext("title"), 240),
        "description": plain(item.findtext("description")),
        "url": enclosure.get("url", "")[:2000],
        "published": (item.findtext("pubDate") or "")[:100],
    })
print(json.dumps({"title": plain(channel.findtext("title"), 160), "episodes": items}, ensure_ascii=False))
