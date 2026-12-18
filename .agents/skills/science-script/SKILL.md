---
name: science-script
description: Turn exercise science research articles, PubMed papers, PDFs, or textbook chapters into high-retention video scripts in the Black Flag Performance voice. Defaults to 9:16 Shorts (45–60s) with optional long-form YouTube deep-dives (5–12 min). Outputs teleprompter-ready scripts with [PAUSE]/[B-ROLL]/[STUDY CARD] cues, citation anchors, and a mandatory Claims & Conflicts audit.
---

# Science Script Skill (Research / Textbook → Video Script)

Turn peer-reviewed exercise science papers, PubMed/DOI links, PDFs, or textbook chapters into sharp, credible, teleprompter-ready video scripts for **Black Flag Performance**.

- **Default format:** `9:16` Short / Reel / TikTok (`45–60s`, ~`110–145` spoken words at `145–150 WPM`).
- **Optional format:** `16:9` Long-form YouTube deep-dive (`6–8 min` default ≈ `900–1,200` spoken words, or any user-specified length).

---

## 1. Before Writing, Read
1. `brand/about_me/who_i_am.md` (audience: driven lifters/professionals 25–45 + parents of youth athletes; 4 content pillars).
2. `brand/about_me/voice.md` (**Sharp · Credible · Unflinching**; zero hype, zero yelling, zero invented numbers).
3. `brand/design.md` (visual rules, proof expectations, mandatory disclaimer).
4. `brand/hook_rubric.md` if it exists.

---

## 2. Intake & Source Extraction

Accept any of the following inputs:
- A **PubMed URL, PMID, DOI, or journal link** (fetch/read the abstract or full text directly via web search, PubMed/Crossref lookup, or the URL; never fabricate details not present).
- A **local PDF, markdown, or text file** (read the research article or textbook chapter directly).
- **Pasted text** (abstract, methods/results, or textbook excerpt).
- **Multiple sources** to compare or synthesize.

### Clarify Only What's Missing
- **Default to a Short** unless the creator asks for long-form, a deep dive, a YouTube video, or a specific minute count.
- If the source is broad (e.g., an entire textbook chapter or a long review paper), ask **one quick option question** (best guess first) to pick the single sharpest angle/takeaway and confirm whether they want a **Short (default)** or **Long-form**.

### Extract a Source Brief (Internal Check)
Before drafting, pull these facts strictly from the provided source(s):
- **Citation:** First Author et al., *Journal* / *Textbook*, Year, `PMID`/`DOI` (or chapter/edition).
- **Study Type & Evidence Tier:** Meta-analysis / Systematic Review > RCT > Cohort/Observational > Acute/Mechanistic > Animal/In-Vitro > Textbook consensus.
- **Population & Sample (`n`):** Who was studied (trained vs. untrained, age, sex, youth vs. adult, clinical vs. healthy)?
- **Protocol & Duration:** Exact intervention, dosage, sets/reps, or timeframe.
- **Primary Result:** Exact numbers/effect sizes AND whether the difference is practically meaningful (not just statistically significant).
- **Key Limitations / Caveats:** What this study *cannot* prove.

> If a key detail (like `n`, population, or control group) is missing from an abstract or excerpt, **do not guess or fill it in from memory**—mark it `[VERIFY: missing from provided source]` and flag it in the Claims & Conflicts Audit.

---

## 3. Format Blueprints

### A. Short Form — Default (`9:16`, 45–60s, ~110–145 spoken words)
Follow the **H.I.D.E. rhythm** (`Hook → Intrigue → Delivery → Exit`) with **strictly one idea and one practical takeaway per Short**:
1. **Hook (`0:00–0:03`, 1 crisp sentence + Sound-Off Text Hook):** Open mid-thought on the tension or question. Pair with a `3–5` word `[TEXT HOOK: ...]` in the upper third so silent scrollers instantly know what the video is about without giving away the answer (editorial, never clickbait). Never start with "Hey guys", "In today's video", "A new study says…", or "Most people think…".
2. **Intrigue (`0:03–0:07`, 1 sentence):** Make the viewer *feel* the real-world frustration or confusion before you bring in the paper — stand *beside* them looking at the same problem (*"If you've ever…"*), not *in front of* them lecturing.
3. **Delivery (`0:07–0:50` — One Study, One Takeaway):**
   - **The Study (`0:07–0:18`):** What the paper or textbook actually examined (`population`, `n`, `protocol`), anchored with `[STUDY CARD: ...]`.
   - **The Data (`0:18–0:38`):** State the exact finding in plain English (~8th-grade readability, one idea per sentence) with `[CHART: ...]`, plus the key nuance/limitation honestly.
   - **Practical Takeaway (`0:38–0:50`):** Give **1** clear, general-education takeaway everyday lifters or youth-athlete parents can apply without crossing into individualized medical or nutrition prescription (no vague "listen to your body" filler, and no prescribing specific gram doses or supplements). If a second idea tries to sneak in, save it for another Short.
4. **Active Exit (`0:50–0:58`, 1 sentence):** Don't just stop talking and don't beg for likes/subscribes. Give the viewer a **scope-safe** active prompt — a myth-check habit, awareness shift, or specific comment question (never prescribe specific nutrient doses or individual diet/medical changes; defer personal targets to an RD or physician).

### B. Long Form — On Request (`16:9`, 6–8 min default ≈ 900–1,200 spoken words)
1. **Cold Open Hook (`0:00–0:20`):** Name the myth or real-world frustration, establish stakes, and tease the payoff without spoiling the answer ("…and by the end, you'll know the exact threshold that actually moves the needle").
2. **Mechanism / Textbook Foundation (`0:20–1:30`):** Explain *how* the physiology works using a concrete everyday example before introducing technical terms.
3. **Evidence Deep-Dive (`1:30–5:30`, 2–4 chapters):**
   - Link sections with **"but"** or **"so"** (never "and then").
   - Anchor each chapter with a real study (`Journal · Year · n`), a `[STUDY CARD]` / `[CHART]` / `[B-ROLL]` cue, and honest methodological critique (sample size, trained status, acute vs. long-term).
   - Place a **rehook** around `2:30–3:00` to re-open curiosity.
   - Include a direct question to the viewer roughly every 30–60s to keep conversational tension.
4. **Practical Application / Protocol (`5:30–7:00`):** Translate the science into clear, actionable guidance (call out differences for everyday lifters vs. youth athletes when relevant).
5. **Reassurance Close & Subtle Outro:** Leave the viewer clearer and calmer than when they clicked, followed by a brief, self-aware CTA (if desired).

---

## 4. Writing & Teleprompter Format Rules

Write every script so it drops straight into the **Black Flag Teleprompter** (`tools/teleprompter/`):

- **Section headers:** Use `# HOOK`, `# INTRIGUE`, `# THE STUDY`, `# THE DATA`, `# TAKEAWAY`, `# EXIT` (rendered as cyan headers in the teleprompter and excluded from the WPM timer).
- **Beat dividers:** Put `---` between visual/edit beats.
- **Bracket cues (gold pills in teleprompter, excluded from WPM timer):**
  - `[TEXT HOOK: 3–5 WORD SOUND-OFF HOOK]` — upper-third editorial text hook for the first 1–3 seconds (never blocks the face or lower captions).
  - `[PAUSE]` — deliberate beat before a reveal or stat.
  - `[STUDY CARD: First Author et al., Journal Year · n=XX]` — triggers the `study-card` skill later.
  - `[CHART: brief description of bars/data]` — data visual cue.
  - `[B-ROLL: brief visual description]` — cutaway visual cue (also signals the creator their face is off-screen).
  - `[PUNCH IN]` — 108–112% camera punch-in for emphasis.
- **Voice & Teleprompter Delivery Discipline (`2026-12-02`):**
  - **Screen carries the jargon; voice talks like a coach:** Put formal study terms, exact journals, and `PMID`/`DOI` on `[STUDY CARD]` and `[CHART]` graphics; keep the spoken words dead simple (~5th–6th grade everyday speech) so there are zero tongue-twisters.
  - **Natural contractions by default:** Use `don't`, `here's`, `you're`, `it's`, `that's` — avoid stiff `do not` or `here is`.
  - **One short thought per line + blank line:** Break every spoken thought onto its own short line with a blank line after it (no 3-sentence walls of text) so VoiceTrack follows cleanly and leaves natural breathing room to pause, glance away, or ad-lib.
  - Calm, direct, editorial authority. Never overclaim observational, acute, or animal data as human causation.
  - Preserve any lines the creator writes verbatim (fix grammar only, never silently rewrite).

### Script Template
```markdown
<!--
Title: <Working Title>
Format: Short (45–60s) | Long-form (X min)
Target Audience: Everyday lifters / professionals | Parents of youth athletes
Primary Source(s): <Author et al., Journal, Year, PMID/DOI or Textbook Chapter>
On-Screen Disclaimer (Mandatory): "General education only, not medical, nutrition, or individual training advice. Talk to your doctor with health questions."
-->

# HOOK
[TEXT HOOK: <3–5 WORD OPEN-LOOP HOOK>]
<1 crisp spoken hook line> [PAUSE]

---

# INTRIGUE
<1 sentence naming the real-world confusion/frustration beside the viewer—no "most people think">

---

# THE STUDY
[STUDY CARD: Author et al., Journal Year · n=XX]
<Plain-English breakdown of who was tested and what they did.>

---

# THE DATA
[CHART: <Exact numbers from source>]
<Exact finding + key caveat/limitation.> [PAUSE]

---

# TAKEAWAY
[B-ROLL: <Relevant training/nutrition visual>]
<1 clear, actionable takeaway they can use today.>

---

# EXIT
<1 active closing prompt—something to try or a specific comment question; no begging for likes/follows.>
```

---

## 5. Finish & Mandatory Quality Gates

1. **Save (when creating a project script):** Save to `videos/<slug>/script.md` (or show in chat first if the creator is still iterating).
2. **Run Script Check:**
   - For Shorts: `python tools/script_check.py <script.md> --short`
   - For Long-form: `python tools/script_check.py <script.md>`
   - Fix every `FAIL` item; review warnings and report word count + estimated runtime at `145–150 WPM`.
3. **Claims & Conflicts Gate (`2026-11-25`):**
   - Directly audit every factual, physiological, nutrition, medical, or training claim, number, and cited DOI/PMID against the provided source(s) (or verify via quick PubMed/web lookup).
   - List a brief **Source & Claims Audit** table/bullets showing: verified claims (with exact citation), any `[VERIFY]` gaps missing from the source, and any conflicts with prior scripts or other studies.
   - **Question the creator** on every flagged item before locking the script.
4. **Handoff Notes:**
   - List the exact `[STUDY CARD]` items ready to generate via the `study-card` skill.
   - Remind/confirm that the finished video will include the mandatory on-screen disclaimer:
     `"General education only, not medical, nutrition, or individual training advice. Talk to your doctor with health questions."`
