---
name: notebooklm-prep
description: Build and upload a hands-free NotebookLM prep bundle for any Black Flag Performance long-form video, Short, or Weekly Live episode. Collects the script/run-of-show, copies local study PDFs, fetches open-access PMC full text or PubMed abstracts for cited PMIDs, writes a custom nuances & counterarguments Audio Overview prompt, and uploads everything to Google Drive (converting Markdown to Google Docs for 1-click NotebookLM import). Use when the creator asks for a NotebookLM prep bundle, hands-free audio prep, or pre-filming study prep.
---

# NotebookLM Hands-Free Prep Skill

Build a complete, verified **NotebookLM prep bundle** so **Coach Andy** can internalize study nuances, methodological caveats, and likely viewer/live-chat counterarguments hands-free (while lifting, walking, or driving) before filming or going live.

> **Non-Negotiable Rule:** NotebookLM Audio Overviews are **strictly for personal hands-free prep** — never published as AI audio.

---

## 1. Before Starting, Inspect
1. The target project folder (`videos/<slug>/` or `live/epXX_<topic>/`):
   - Primary script: `SCRIPT.md` (or `run_of_show.md` for Weekly Lives)
   - Audit & citations: `EDIT_NOTES.md`
   - Local PDFs: `assets_inbox/` (or existing PDFs in the episode folder)
2. Read `brand/about_me/voice.md` to honor Black Flag Performance guardrails (zero invented stats, general education scope only, never use the word `"kill"`, mandatory disclaimer awareness).
3. Check Google Drive sign-in via `list_plugin_accounts` (use the `blackflagperformanceal@gmail.com` account; default for `gdrive`, or prefix with `AGY_ACCOUNT=blackflagperformanceal@gmail.com`).

---

## 2. Stage Study Sources in `notebooklm_prep/`

Create `<project_dir>/notebooklm_prep/` and populate numbered sources (`00_` through `0N_`):

1. **Script / Run of Show (`00_`):**
   - Copy `SCRIPT.md` → `00_<Short_Topic>_Script.md` (or `run_of_show.md` → `00_EpXX_Run_of_Show.md`).
2. **Local Study PDFs (`01_`, …):**
   - Copy any cited PDFs already in `assets_inbox/` with clean filenames: `01_<FirstAuthor>_<Year>_<Journal>_<ShortTopic>.pdf`.
3. **Remaining Cited Studies (PMIDs / DOIs):**
   - Query Europe PMC (`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=EXT_ID:<PMID>%20AND%20SRC:MED&format=json&resultType=core`) using `curl` (avoid Python `urllib` SSL cert issues on macOS).
   - **Priority order for each cited PMID:**
     1. **Open-Access PDF** (verify `%PDF` magic bytes and size `>15 KB`).
     2. **Full PMC Text XML → Markdown** (when `pmcid` exists and direct PDF is gated): fetch `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=<PMCID>&retmode=xml`, parse title, abstract, and body sections into `0X_<Author>_<Year>_<Journal>_<Topic>.md`.
     3. **Verified PubMed Structured Abstract → Markdown** (for paywalled papers with no `pmcid`): fetch `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=<PMID>&retmode=xml` into `0X_<Author>_<Year>_<Journal>_<Topic>.md`, and note in the prompt file that full text is paywalled.
   - **Never** fabricate or pad study text from memory. Only include verified downloaded PDFs, PMC full text, or PubMed abstracts.

---

## 3. Write `NOTEBOOKLM_AUDIO_OVERVIEW_PROMPT.md`

Save `<project_dir>/notebooklm_prep/NOTEBOOKLM_AUDIO_OVERVIEW_PROMPT.md` following the Black Flag Performance benchmark (`live/ep01_protein/notebooklm_prep/NOTEBOOKLM_AUDIO_OVERVIEW_PROMPT.md`):

- **Header:** Episode/video title, format (`16:9` Long-Form / Weekly Live / Short), and the personal-prep-only rule.
- **Sources Included:** Numbered list of every file (`00_` through `0N_`) with `Author et al., Journal (Year) · PMID` and source type (PDF / Full PMC text / PubMed abstract).
- **Quick Setup (~30 seconds):** Exact NotebookLM notebook name, Drive folder path, and Studio → Audio Overview → Customize steps.
- **Copy-Paste Custom Prompt — Deep-Dive Prep (Lifting / Walking / Driving):**
  1. Plain-English physiology/mechanism breakdown (how to explain complex terms cleanly on camera without sounding like a textbook).
  2. Reconciling numbers & findings across all attached studies (where they agree, where protocols or populations differ).
  3. Statistical & methodological caveats Coach Andy must hold cleanly (sample size, population limits, observational vs. RCT, what NOT to overclaim).
  4. Likely YouTube comment / live-chat pushback and edge cases, strictly within general education (no medical or individual prescriptions).
- **Optional 2nd Prompt — Pre-Filming / Pre-Live Q&A Sparring (5–10 Min):**
  - Skeptical viewer grilling Coach Andy on 6–8 tough follow-up questions using **only** the attached papers, staying within general education and respecting the mandatory disclaimer:
    `"General education only, not medical, nutrition, or individual training advice. Talk to your doctor with health questions."`

---

## 4. Upload to Google Drive (1-Click NotebookLM Import)

Use the `gdrive` CLI (see `gdrive` skill):

1. Locate the parent **`NotebookLM Prep`** folder on `blackflagperformanceal@gmail.com` (`gdrive readonly search --name-contains "NotebookLM Prep"` — existing ID: `1qadA9YU1CpGyTU3S6BeJLJ0fsxuAWu9T`).
2. Create a clean subfolder inside it:
   - Long-form / Short: `gdrive mutate mkdir "Long-Form - <Topic> (NotebookLM Prep)" --parent <PARENT_ID>`
   - Weekly Live: `gdrive mutate mkdir "Episode XX - <Topic> (NotebookLM Prep)" --parent <PARENT_ID>`
3. Upload every file in `<project_dir>/notebooklm_prep/`:
   - **Markdown files (`.md`)** → convert to native Google Docs so NotebookLM imports them directly from Drive:
     `gdrive mutate upload "<file.md>" --parent <FOLDER_ID> --mime-type "application/vnd.google-apps.document"`
   - **PDF files (`.pdf`)** → upload directly:
     `gdrive mutate upload "<file.pdf>" --parent <FOLDER_ID>`
4. Fetch the shareable Drive folder URL (`gdrive readonly url <FOLDER_ID>`).

---

## 5. Handoff to Coach Andy
Return:
- Clickable **Google Drive folder link** (`blackflagperformanceal@gmail.com`)
- Clickable links to every local file staged in `notebooklm_prep/` (noting PDF vs. PMC full text vs. PubMed abstract)
- The 3-step NotebookLM import instructions pointing directly to `NOTEBOOKLM_AUDIO_OVERVIEW_PROMPT.md`
