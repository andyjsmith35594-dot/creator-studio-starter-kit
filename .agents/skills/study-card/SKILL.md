---
name: study-card
description: >-
  Generate a clean, cropped PubMed-style research study title card (transparent PNG)
  from a PubMed URL, PMID, DOI, arXiv link, web article URL, or manual citation fields,
  matching the exact lower-third proof card style used in high-retention science Shorts.
  Use when the creator shares a study/paper/article and asks for a study card, cropped
  paper title, citation overlay, or proof graphic for a video.
---

# Study Card Generator

Creates a crisp, high-resolution, transparent-background PNG of a cropped research paper header (title, blue author list with superscript affiliations, `Affiliations + expand`, and `PMID` / `DOI` footer) ready to drop into `1080×1920` Shorts, `1920×1080` YouTube videos, or HyperFrames compositions.

## Quick Usage

Run the bundled script [make_study_card.py](./scripts/make_study_card.py):

```bash
# From a PubMed URL or PMID (fetches real metadata via NCBI E-utilities)
python3 .agents/skills/study-card/scripts/make_study_card.py "https://pubmed.ncbi.nlm.nih.gov/39542373/" -o 03_graphics/overlays/study_39542373.png
python3 .agents/skills/study-card/scripts/make_study_card.py 39542373 -o 03_graphics/overlays/study_39542373.png

# From a DOI (fetches real metadata via Crossref)
python3 .agents/skills/study-card/scripts/make_study_card.py "10.1016/j.chemosphere.2024.143736" -o 03_graphics/overlays/study.png

# From any web article URL (parses citation/OpenGraph meta tags)
python3 .agents/skills/study-card/scripts/make_study_card.py "https://example.com/article" -o 03_graphics/overlays/article.png

# Manual override or custom fields
python3 .agents/skills/study-card/scripts/make_study_card.py \
  --title "Your exact study title" \
  --authors "Jane Doe, John Smith" \
  --journal "Nature Medicine · 2025" \
  --pmid "12345678" \
  --doi "10.1038/example" \
  -o 03_graphics/overlays/custom_study.png
```

## Options

| Flag | Default | Description |
| :--- | :--- | :--- |
| `source` | *(optional)* | PubMed URL, bare PMID, DOI (`10.xxxx/...`), or article URL |
| `-o, --output` | `03_graphics/overlays/study_card.png` | Output PNG path (transparent background with soft drop shadow) |
| `--theme` | `pubmed` | `pubmed` (crisp white card, `#0071BC` links — matches `I7ySwYfrjM4`) or `dark` (`#181818` charcoal card with `#E0B060` gold accents) |
| `--width` | `960` | Card width in pixels (`960` fits cleanly inside `1080×1920` with `60px` side margins) |
| `--highlight` | *(none)* | Optional exact phrase in the title to highlight softly (e.g., `--highlight "micro/nanoplastics"`) |
| `--max-authors` | `12` | Maximum authors shown before appending `et al.` |
| `--title / --authors / --pmid / --doi / --journal` | *(auto)* | Override any fetched field or build a card manually |

## Workflow

1. **Fetch & Render:** Run `make_study_card.py` with the paper's URL, PMID, DOI, or pasted details. Save the PNG to `03_graphics/overlays/` (or the active video's `assets/` folder).
2. **Verify Visually:** Always inspect the generated PNG with `read_file` to confirm:
   - The title is complete, unclipped, and uses the exact paper wording.
   - Author names, superscripts, and PMID/DOI wrap cleanly with no overlap.
3. **Placement in Video (9:16 Shorts):**
   - Place in the lower third (`y ≈ 72%–88%`, right below the captions) or center-lower third.
   - Animate with a `180ms` slide-up (`+24px → 0`) + subtle `whoosh` or `pop` SFX (`-12 dB`), holding `3.5–5.5s` while the speaker cites the study.

## Rules
- Never invent authors, PMIDs, DOIs, or study titles. Only render real fetched metadata or text explicitly supplied by the creator.
- If a paywalled article blocks scraping, ask the creator to paste the title/authors/journal or provide its DOI/PMID.
