#!/usr/bin/env python3
"""Generate a cropped PubMed-style research study title card (transparent PNG).

Supports:
  - PubMed URLs (https://pubmed.ncbi.nlm.nih.gov/39542373/) or bare PMIDs
  - DOIs (10.1016/j.chemosphere.2024.143736 or https://doi.org/...)
  - Generic article URLs (citation_* / OpenGraph / <title> meta tags)
  - Manual flags (--title, --authors, --pmid, --doi, --journal)
"""
import argparse
import html
import json
import os
import re
import ssl
import subprocess
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

UA = "StudyCardGenerator/1.0 (mailto:creator@local.dev)"


def http_get(url: str, timeout: int = 15) -> bytes:
    ctx = None
    try:
        import certifi
        ctx = ssl.create_default_context(cafile=certifi.where())
    except Exception:
        ctx = ssl.create_default_context()
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            return resp.read()
    except Exception:
        # Fallback to system curl (uses OS keychain certs on macOS)
        return subprocess.check_output(
            ["curl", "-fsSL", "-A", UA, "--max-time", str(timeout), url]
        )


def fetch_pubmed(pmid: str) -> dict:
    url = f"https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id={pmid}&retmode=xml"
    xml_bytes = http_get(url)
    root = ET.fromstring(xml_bytes)
    article = root.find(".//PubmedArticle")
    if article is None:
        raise ValueError(f"PubMed article not found for PMID {pmid}")

    title_el = article.find(".//ArticleTitle")
    title = "".join(title_el.itertext()).strip().rstrip(".") if title_el is not None else ""

    # Authors & affiliation index mapping
    aff_map = {}
    authors = []
    for au in article.findall(".//AuthorList/Author"):
        last = (au.findtext("LastName") or "").strip()
        fore = (au.findtext("ForeName") or au.findtext("Initials") or "").strip()
        coll = (au.findtext("CollectiveName") or "").strip()
        name = f"{fore} {last}".strip() if (fore or last) else coll
        if not name:
            continue
        affs = []
        for aff_el in au.findall("AffiliationInfo/Affiliation"):
            aff_txt = "".join(aff_el.itertext()).strip()
            if aff_txt:
                if aff_txt not in aff_map:
                    aff_map[aff_txt] = len(aff_map) + 1
                affs.append(str(aff_map[aff_txt]))
        authors.append({"name": name, "affs": affs})

    doi = ""
    for aid in article.findall(".//ArticleIdList/ArticleId"):
        if aid.attrib.get("IdType") == "doi" and aid.text:
            doi = aid.text.strip()
            break

    journal = (article.findtext(".//Journal/ISOAbbreviation") or article.findtext(".//Journal/Title") or "").strip()
    year = (article.findtext(".//JournalIssue/PubDate/Year") or article.findtext(".//JournalIssue/PubDate/MedlineDate") or "").strip()

    return {
        "title": title,
        "authors": authors,
        "pmid": pmid,
        "doi": doi,
        "journal": f"{journal} · {year}".strip(" ·"),
        "has_affiliations": bool(aff_map),
    }


def fetch_crossref(doi: str) -> dict:
    clean_doi = re.sub(r"^https?://(?:dx\.)?doi\.org/", "", doi.strip(), flags=re.I)
    url = f"https://api.crossref.org/works/{urllib.parse.quote(clean_doi)}"
    data = json.loads(http_get(url).decode("utf-8"))["message"]

    title = html.unescape((data.get("title") or [""])[0].strip())
    title = re.sub(r"<[^>]+>", "", title)

    authors = []
    aff_map = {}
    for a in data.get("author", []):
        given = html.unescape((a.get("given") or "").strip())
        family = html.unescape((a.get("family") or "").strip())
        name = f"{given} {family}".strip() or html.unescape((a.get("name") or "").strip())
        if not name:
            continue
        affs = []
        for af in a.get("affiliation", []):
            af_name = (af.get("name") or "").strip()
            if af_name:
                if af_name not in aff_map:
                    aff_map[af_name] = len(aff_map) + 1
                affs.append(str(aff_map[af_name]))
        authors.append({"name": name, "affs": affs})

    journal = html.unescape((data.get("short-container-title") or data.get("container-title") or [""])[0].strip())
    year = ""
    for k in ("published-print", "published-online", "issued"):
        parts = data.get(k, {}).get("date-parts", [[]])
        if parts and parts[0]:
            year = str(parts[0][0])
            break

    return {
        "title": title,
        "authors": authors,
        "pmid": "",
        "doi": clean_doi,
        "journal": f"{journal} · {year}".strip(" ·"),
        "has_affiliations": bool(aff_map),
    }


def fetch_webpage(url: str) -> dict:
    raw = http_get(url).decode("utf-8", errors="replace")

    def meta_all(name: str) -> list[str]:
        pat = rf'<meta[^>]+(?:name|property)=["\']{re.escape(name)}["\'][^>]+content=["\']([^"\']+)["\']'
        pat2 = rf'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:name|property)=["\']{re.escape(name)}["\']'
        hits = re.findall(pat, raw, flags=re.I) + re.findall(pat2, raw, flags=re.I)
        return [html.unescape(h).strip() for h in hits if h.strip()]

    title = (meta_all("citation_title") or meta_all("og:title") or [""])[0]
    if not title:
        m = re.search(r"<title[^>]*>(.*?)</title>", raw, flags=re.I | re.S)
        title = html.unescape(re.sub(r"\s+", " ", m.group(1))).strip() if m else ""

    author_names = meta_all("citation_author") or meta_all("author")
    authors = [{"name": a, "affs": []} for a in author_names]
    doi = (meta_all("citation_doi") or [""])[0]
    journal = (meta_all("citation_journal_title") or meta_all("og:site_name") or [urllib.parse.urlparse(url).netloc])[0]
    pub_date = (meta_all("citation_publication_date") or meta_all("article:published_time") or [""])[0][:4]

    return {
        "title": title,
        "authors": authors,
        "pmid": "",
        "doi": doi,
        "journal": f"{journal} · {pub_date}".strip(" ·"),
        "has_affiliations": False,
    }


def resolve_source(source: str) -> dict:
    s = source.strip()
    # PubMed URL or bare PMID
    m_pm = re.search(r"pubmed\.ncbi\.nlm\.nih\.gov/(\d+)", s)
    if m_pm:
        return fetch_pubmed(m_pm.group(1))
    if re.fullmatch(r"\d{6,10}", s):
        return fetch_pubmed(s)
    # DOI
    if re.match(r"^(?:https?://(?:dx\.)?doi\.org/)?10\.\d{4,9}/\S+$", s, flags=re.I):
        return fetch_crossref(s)
    # Generic URL
    if re.match(r"^https?://", s, flags=re.I):
        return fetch_webpage(s)
    raise ValueError(f"Unrecognized source format: {s}")


def load_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont:
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    return ImageFont.load_default()


FONT_BOLD_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/HelveticaNeue.ttc",
    "/Library/Fonts/Arial Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
FONT_REG_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/HelveticaNeue.ttc",
    "/Library/Fonts/Arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]
FONT_SERIF_BOLD_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Georgia Bold.ttf",
    "/System/Library/Fonts/Supplemental/Times New Roman Bold.ttf",
    *FONT_BOLD_CANDIDATES,
]


def wrap_words(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, max_w: int) -> list[str]:
    words = text.split()
    lines, cur = [], ""
    for w in words:
        trial = f"{cur} {w}".strip()
        if draw.textlength(trial, font=font) <= max_w or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def render_card(
    meta: dict,
    out_path: str,
    theme: str = "pubmed",
    width: int = 960,
    highlight: str | None = None,
    max_authors: int = 12,
) -> Path:
    scale = width / 960.0
    pad_x = int(38 * scale)
    pad_y = int(34 * scale)
    margin = int(28 * scale)  # transparent margin for soft drop shadow
    radius = int(14 * scale)
    inner_w = width - 2 * pad_x

    if theme == "dark":
        bg = (24, 24, 24, 255)
        border = (54, 54, 58, 255)
        title_col = (248, 248, 248, 255)
        link_col = (136, 224, 248, 255)
        muted_col = (160, 166, 178, 255)
        label_col = (224, 176, 96, 255)
        hl_col = (224, 176, 96, 75)
        f_title = load_font(FONT_SERIF_BOLD_CANDIDATES, int(40 * scale))
    else:
        bg = (255, 255, 255, 255)
        border = (226, 232, 240, 255)
        title_col = (33, 33, 33, 255)
        link_col = (0, 113, 188, 255)
        muted_col = (91, 97, 107, 255)
        label_col = (33, 33, 33, 255)
        hl_col = (255, 235, 110, 160)
        f_title = load_font(FONT_BOLD_CANDIDATES, int(40 * scale))

    f_author = load_font(FONT_REG_CANDIDATES, int(21 * scale))
    f_sup = load_font(FONT_REG_CANDIDATES, int(14 * scale))
    f_meta = load_font(FONT_REG_CANDIDATES, int(20 * scale))
    f_meta_bold = load_font(FONT_BOLD_CANDIDATES, int(20 * scale))

    dummy = ImageDraw.Draw(Image.new("RGBA", (10, 10)))

    # 1. Title lines
    title_lines = wrap_words(dummy, meta["title"], f_title, inner_w)
    title_lh = int(50 * scale)

    # 2. Author runs (inline wrapped with superscripts)
    authors = meta.get("authors") or []
    truncated = False
    if len(authors) > max_authors:
        authors = authors[:max_authors]
        truncated = True

    author_tokens = []
    for idx, a in enumerate(authors):
        is_last = (idx == len(authors) - 1) and not truncated
        sep = "" if is_last else ", "
        aff_str = ",".join(a.get("affs") or [])
        author_tokens.append((a["name"], aff_str, sep))
    if truncated:
        author_tokens.append(("et al.", "", ""))

    author_lines = []
    cur_line = []
    cur_w = 0.0
    for name, aff_str, sep in author_tokens:
        nw = dummy.textlength(name, font=f_author)
        aw = (dummy.textlength(" " + aff_str, font=f_sup) if aff_str else 0)
        sw = dummy.textlength(sep, font=f_author)
        tok_w = nw + aw + sw
        if cur_line and cur_w + tok_w > inner_w:
            author_lines.append(cur_line)
            cur_line = [(name, aff_str, sep)]
            cur_w = tok_w
        else:
            cur_line.append((name, aff_str, sep))
            cur_w += tok_w
    if cur_line:
        author_lines.append(cur_line)
    author_lh = int(31 * scale)

    # 3. Affiliations line (PubMed style)
    show_aff = bool(meta.get("has_affiliations") or meta.get("pmid"))
    aff_h = int(30 * scale) if show_aff else 0

    # 4. Footer line (PMID / DOI / Journal)
    footer_parts = []
    if meta.get("pmid"):
        footer_parts.append(("PMID: ", meta["pmid"], False))
    if meta.get("doi"):
        footer_parts.append(("DOI: ", meta["doi"], True))
    if not footer_parts and meta.get("journal"):
        footer_parts.append(("Source: ", meta["journal"], False))
    elif meta.get("journal") and not meta.get("pmid"):
        footer_parts.insert(0, ("", meta["journal"], False))
    footer_h = int(28 * scale) if footer_parts else 0

    # Calculate total card height
    y_cursor = pad_y
    y_title = y_cursor
    y_cursor += len(title_lines) * title_lh
    if author_lines:
        y_cursor += int(16 * scale)
        y_authors = y_cursor
        y_cursor += len(author_lines) * author_lh
    else:
        y_authors = y_cursor
    if show_aff:
        y_cursor += int(14 * scale)
        y_aff = y_cursor
        y_cursor += aff_h
    else:
        y_aff = y_cursor
    if footer_parts:
        y_cursor += int(8 * scale)
        y_footer = y_cursor
        y_cursor += footer_h
    else:
        y_footer = y_cursor

    card_h = y_cursor + pad_y
    canvas_w = width + 2 * margin
    canvas_h = card_h + 2 * margin

    canvas = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))

    # Soft drop shadow
    shadow = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow)
    sdraw.rounded_rectangle(
        [margin, margin + int(6 * scale), margin + width, margin + card_h + int(6 * scale)],
        radius=radius,
        fill=(0, 0, 0, 115),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=int(12 * scale)))
    canvas.alpha_composite(shadow)

    # Card rectangle
    draw = ImageDraw.Draw(canvas)
    draw.rounded_rectangle(
        [margin, margin, margin + width, margin + card_h],
        radius=radius,
        fill=bg,
        outline=border,
        width=max(1, int(1.5 * scale)),
    )

    ox = margin + pad_x
    oy = margin

    # Draw title (with optional highlight)
    hl_lower = highlight.lower().strip() if highlight else ""
    for i, line in enumerate(title_lines):
        ly = oy + y_title + i * title_lh
        if hl_lower and hl_lower in line.lower():
            idx = line.lower().index(hl_lower)
            pre = line[:idx]
            match = line[idx : idx + len(hl_lower)]
            hx0 = ox + draw.textlength(pre, font=f_title) - int(4 * scale)
            hx1 = hx0 + draw.textlength(match, font=f_title) + int(8 * scale)
            draw.rounded_rectangle(
                [hx0, ly + int(2 * scale), hx1, ly + int(44 * scale)],
                radius=int(6 * scale),
                fill=hl_col,
            )
        draw.text((ox, ly), line, font=f_title, fill=title_col)

    # Draw authors
    for i, line_tokens in enumerate(author_lines):
        lx = float(ox)
        ly = oy + y_authors + i * author_lh
        for name, aff_str, sep in line_tokens:
            draw.text((lx, ly), name, font=f_author, fill=link_col)
            lx += draw.textlength(name, font=f_author)
            if aff_str:
                sup_txt = " " + aff_str
                draw.text((lx, ly - int(4 * scale)), sup_txt, font=f_sup, fill=muted_col)
                lx += draw.textlength(sup_txt, font=f_sup)
            if sep:
                draw.text((lx, ly), sep, font=f_author, fill=muted_col)
                lx += draw.textlength(sep, font=f_author)

    # Draw Affiliations + expand
    if show_aff:
        ay = oy + y_aff
        draw.text((ox, ay), "Affiliations", font=f_meta, fill=muted_col)
        ax = ox + draw.textlength("Affiliations   ", font=f_meta)
        draw.text((ax, ay), "+ expand", font=f_meta, fill=muted_col)

    # Draw Footer (PMID / DOI / Journal)
    if footer_parts:
        fx = float(ox)
        fy = oy + y_footer
        gap = int(20 * scale)
        for lbl, val, is_link in footer_parts:
            if lbl:
                draw.text((fx, fy), lbl, font=f_meta_bold, fill=label_col)
                fx += draw.textlength(lbl, font=f_meta_bold)
            col = link_col if is_link else muted_col
            draw.text((fx, fy), val, font=f_meta, fill=col)
            fx += draw.textlength(val, font=f_meta) + gap

    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out, "PNG")
    return out


def main():
    p = argparse.ArgumentParser(description="Create a cropped PubMed-style study title card PNG.")
    p.add_argument("source", nargs="?", help="PubMed URL, PMID, DOI, or article URL")
    p.add_argument("-o", "--output", default="03_graphics/overlays/study_card.png", help="Output PNG path")
    p.add_argument("--theme", choices=["pubmed", "dark"], default="pubmed")
    p.add_argument("--width", type=int, default=960)
    p.add_argument("--highlight", default=None, help="Optional phrase in title to softly highlight")
    p.add_argument("--max-authors", type=int, default=12)
    p.add_argument("--title", default=None)
    p.add_argument("--authors", default=None, help="Comma-separated author names")
    p.add_argument("--pmid", default=None)
    p.add_argument("--doi", default=None)
    p.add_argument("--journal", default=None)
    args = p.parse_args()

    meta = {"title": "", "authors": [], "pmid": "", "doi": "", "journal": "", "has_affiliations": False}
    if args.source:
        meta = resolve_source(args.source)

    if args.title:
        meta["title"] = args.title.strip()
    if args.authors:
        meta["authors"] = [{"name": a.strip(), "affs": []} for a in args.authors.split(",") if a.strip()]
    if args.pmid:
        meta["pmid"] = args.pmid.strip()
    if args.doi:
        meta["doi"] = args.doi.strip()
    if args.journal:
        meta["journal"] = args.journal.strip()

    if not meta["title"]:
        sys.exit("Error: No study title found. Pass a PubMed URL/PMID/DOI or --title.")

    out = render_card(
        meta,
        out_path=args.output,
        theme=args.theme,
        width=args.width,
        highlight=args.highlight,
        max_authors=args.max_authors,
    )
    print(f"Saved: {out.resolve()}")
    print(f"Title: {meta['title']}")
    print(f"Authors: {len(meta['authors'])} | PMID: {meta['pmid'] or '-'} | DOI: {meta['doi'] or '-'}")


if __name__ == "__main__":
    main()
