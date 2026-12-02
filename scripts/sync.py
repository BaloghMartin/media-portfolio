#!/usr/bin/env python3
"""
Helyi ellenőrző és szinkronizáló segédszkript a portfólióhoz.

Használat:
    python3 scripts/sync.py --check   # csak ellenőrzés (nem ír fájlokat)
    python3 scripts/sync.py           # frissíti a #featuredGrid-et és a dátumokat
"""

from collections import Counter
from datetime import datetime
import html
import json
from pathlib import Path
import re
import struct
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent.parent
MONTHS = [
    "január", "február", "március", "április", "május", "június",
    "július", "augusztus", "szeptember", "október", "november", "december",
]
FEATURED_CONFIG = [
    ("hvg", "Legfrissebb HVG Cikk", "Cikk olvasása a hvg.hu-n"),
    ("youtube", "Legfrissebb YouTube Műsor", "Megtekintés a YouTube-on"),
    ("podcast", "Legfrissebb Podcast Adás", "Adás meghallgatása"),
]
ALLOWED_SUBCATEGORIES = {
    "hvg": {"hvg360", "tech", "pulzus", "gazdasag"},
    "youtube": {"own", "guest"},
    "podcast": {"guest", "reporter", "editor"},
}
REQUIRED_FIELDS = (
    "platform", "subCategory", "platformLabel", "column",
    "title", "lead", "date", "readTime", "thumbnail", "url", "tags",
)


def read_image_size(path: Path) -> tuple[int, int]:
    """Read pixel dimensions from JPEG or PNG binary headers."""
    data = path.read_bytes()
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return struct.unpack(">II", data[16:24])
    if data[:2] == b"\xff\xd8":
        i = 2
        while i < len(data) - 9:
            if data[i] != 0xFF:
                break
            marker = data[i + 1]
            if marker in (0xC0, 0xC1, 0xC2):
                h, w = struct.unpack(">HH", data[i + 5:i + 9])
                return w, h
            if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
                i += 2
                continue
            seg_len = struct.unpack(">H", data[i + 2:i + 4])[0]
            i += 2 + seg_len
    raise ValueError(f"Unsupported image format: {path}")


def load_and_validate_db() -> list[dict]:
    raw = (ROOT / "data.js").read_text(encoding="utf-8")
    m = re.search(r"const MEDIA_DATABASE = (\[.*\]);", raw, re.S)
    if not m:
        raise ValueError("MEDIA_DATABASE array not found in data.js")
    db = json.loads(m.group(1))
    prev_date = "9999-99-99"
    referenced_thumbs: set[str] = set()

    for idx, item in enumerate(db):
        for key in REQUIRED_FIELDS:
            if key not in item:
                raise ValueError(f"Item #{idx} missing field: {key}")

        platform = item["platform"]
        sub = item["subCategory"]
        if platform not in ALLOWED_SUBCATEGORIES:
            raise ValueError(f"Item #{idx} invalid platform: {platform!r}")
        if sub not in ALLOWED_SUBCATEGORIES[platform]:
            raise ValueError(f"Item #{idx} invalid subCategory {sub!r} for platform {platform!r}")

        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", item["date"]):
            raise ValueError(f"Item #{idx} invalid ISO date: {item['date']}")
        datetime.strptime(item["date"], "%Y-%m-%d")
        if item["date"] > prev_date:
            raise ValueError(f"Item #{idx} out of descending chronological order: {item['date']} > {prev_date}")
        prev_date = item["date"]

        if not isinstance(item["url"], str) or not item["url"].startswith("https://"):
            raise ValueError(f"Item #{idx} url must start with https://: {item['url']!r}")

        tags = item["tags"]
        if not isinstance(tags, list) or not tags or not all(isinstance(t, str) and t.strip() for t in tags):
            raise ValueError(f"Item #{idx} tags must be a non-empty list of non-empty strings")

        thumb_rel = item["thumbnail"]
        thumb = ROOT / thumb_rel
        if not thumb.is_file():
            raise FileNotFoundError(f"Missing thumbnail for item #{idx}: {thumb_rel}")
        referenced_thumbs.add(thumb_rel)

    for folder in ("hvg", "youtube", "podcasts"):
        for img_path in sorted((ROOT / "assets" / folder).glob("*.jpg")):
            rel = img_path.relative_to(ROOT).as_posix()
            if rel not in referenced_thumbs:
                raise ValueError(f"Orphan thumbnail not referenced in data.js: {rel}")

    return db


def validate_site_files(db: list[dict], index_text: str) -> None:
    ld_match = re.search(r'<script type="application/ld\+json">(.*?)</script>', index_text, re.S)
    if not ld_match:
        raise ValueError("JSON-LD block not found in index.html")
    ld = json.loads(ld_match.group(1))

    faq_node = next((node for node in ld.get("@graph", []) if node.get("@type") == "FAQPage"), None)
    if not faq_node:
        raise ValueError("FAQPage node not found in JSON-LD")

    ld_faqs = [(q["name"], q["acceptedAnswer"]["text"]) for q in faq_node.get("mainEntity", [])]
    html_qs = [html.unescape(x) for x in re.findall(r'<h4 class="faq-question">(.*?)</h4>', index_text, re.S)]
    html_as = [html.unescape(x) for x in re.findall(r'<p class="faq-answer">(.*?)</p>', index_text, re.S)]
    html_faqs = list(zip(html_qs, html_as))
    if len(html_qs) != len(html_as) or ld_faqs != html_faqs:
        raise ValueError("FAQPage in JSON-LD does not match visible HTML FAQ items in index.html")

    counts = Counter(item["platform"] for item in db)
    readme_text = (ROOT / "README.md").read_text(encoding="utf-8")
    expected_readme_counts = [
        ("HVG Cikkek", counts["hvg"], r"\|\s*📰\s*HVG Cikkek\s*\|\s*(\d+)\s*\|"),
        ("YouTube Videók", counts["youtube"], r"\|\s*🎬\s*YouTube Videók\s*\|\s*(\d+)\s*\|"),
        ("Podcastok", counts["podcast"], r"\|\s*🎙️\s*Podcastok\s*\|\s*(\d+)\s*\|"),
        ("Összesen", len(db), r"\*\*Összesen:\s*(\d+)\s+ellenőrzött médiatartalom\.\*\*"),
    ]
    for label, expected, pattern in expected_readme_counts:
        m = re.search(pattern, readme_text)
        if not m or int(m.group(1)) != expected:
            found = m.group(1) if m else "missing"
            raise ValueError(f"README.md count mismatch for {label}: expected {expected}, found {found}")

    ET.fromstring((ROOT / "sitemap.xml").read_text(encoding="utf-8"))


def format_hu_date(iso: str) -> str:
    y, m, d = iso.split("-")
    return f"{y}. {MONTHS[int(m) - 1]} {int(d)}."


def esc(val: str) -> str:
    return html.escape(val, quote=True)


def build_featured_grid(db: list[dict]) -> str:
    cards = []
    for platform, pill_text, action_label in FEATURED_CONFIG:
        item = next((entry for entry in db if entry["platform"] == platform), None)
        if not item:
            continue
        is_pulzus = platform == "hvg" and item["subCategory"] == "pulzus"
        pill_cls = "hvg-pulzus" if is_pulzus else platform
        resolved_pill = "Legfrissebb HVG Pulzus Cikk" if is_pulzus else pill_text
        resolved_action = "Cikk olvasása a HVG Pulzuson" if is_pulzus else action_label
        alt = esc(item["title"]) if platform == "youtube" and item["subCategory"] == "own" else ""
        w, h = read_image_size(ROOT / item["thumbnail"])
        cards.append(
            f'                <a href="{esc(item["url"])}" target="_blank" rel="noopener noreferrer" class="featured-card">\n'
            f'                    <div class="featured-thumb-wrap">\n'
            f'                        <img src="{esc(item["thumbnail"])}" alt="{alt}" width="{w}" height="{h}" decoding="async">\n'
            f'                        <div class="featured-badge-top">\n'
            f'                            <span class="platform-pill {pill_cls}"><span aria-hidden="true">★</span> {resolved_pill}</span>\n'
            f'                        </div>\n'
            f'                        <div class="featured-metric-top">{esc(item["readTime"])}</div>\n'
            f'                    </div>\n'
            f'                    <div class="featured-body">\n'
            f'                        <div class="featured-meta-line">\n'
            f'                            <time datetime="{esc(item["date"])}">{esc(format_hu_date(item["date"]))}</time>\n'
            f'                            <span>{esc(item["column"])}</span>\n'
            f'                        </div>\n'
            f'                        <h3 class="featured-headline">{esc(item["title"])}</h3>\n'
            f'                        <p class="featured-lead">{esc(item["lead"])}</p>\n'
            f'                        <div class="featured-footer">\n'
            f'                            <span class="platform-source-label">{esc(item["platformLabel"])}</span>\n'
            f'                            <span class="action-trigger-text">{resolved_action} <span aria-hidden="true">↗</span></span>\n'
            f'                        </div>\n'
            f'                    </div>\n'
            f'                </a>'
        )
    return '<div class="featured-grid" id="featuredGrid">\n' + "\n".join(cards) + "\n            </div>"


def main() -> int:
    check_only = "--check" in sys.argv[1:]
    db = load_and_validate_db()
    expected_grid = build_featured_grid(db)

    index_path = ROOT / "index.html"
    index_text = index_path.read_text(encoding="utf-8")
    validate_site_files(db, index_text)

    grid_re = re.compile(r'<div class="featured-grid" id="featuredGrid">.*?</div>\s*(?=</section>)', re.S)
    m = grid_re.search(index_text)
    if not m:
        raise ValueError("#featuredGrid not found in index.html")
    current_grid = m.group(0).rstrip()

    if check_only:
        if current_grid != expected_grid:
            print("OUT OF SYNC: #featuredGrid in index.html differs from data.js. Run: python3 scripts/sync.py", file=sys.stderr)
            return 1
        print(f"OK: {len(db)} items validated; #featuredGrid, JSON-LD/FAQ, README, and sitemap are in sync.")
        return 0

    now = datetime.now().astimezone().replace(microsecond=0)
    today = now.strftime("%Y-%m-%d")

    updated_index = grid_re.sub(lambda _: expected_grid + "\n        ", index_text, count=1)
    updated_index = re.sub(
        r'("dateModified":\s*")[^"]+(")',
        lambda m_mod: f"{m_mod.group(1)}{now.isoformat()}{m_mod.group(2)}",
        updated_index,
        count=1,
    )
    index_path.write_text(updated_index, encoding="utf-8")

    sitemap_path = ROOT / "sitemap.xml"
    sitemap_path.write_text(
        re.sub(r"(<lastmod>)[^<]+(</lastmod>)", lambda m_sm: f"{m_sm.group(1)}{today}{m_sm.group(2)}", sitemap_path.read_text(encoding="utf-8"), count=1),
        encoding="utf-8",
    )

    llms_path = ROOT / "llms.txt"
    llms_path.write_text(
        re.sub(r"(Last updated:\s*)\d{4}-\d{2}-\d{2}", lambda m_ll: f"{m_ll.group(1)}{today}", llms_path.read_text(encoding="utf-8"), count=1),
        encoding="utf-8",
    )

    print(f"Synced {len(db)} items -> updated #featuredGrid and dates ({today}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
