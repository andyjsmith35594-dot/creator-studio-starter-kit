(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.VoiceMatcher = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const STOPWORDS = new Set([
    'a', 'an', 'the', 'to', 'of', 'in', 'on', 'is', 'it', 'i', 'and', 'or',
    'but', 'for', 'at', 'by', 'be', 'as', 'we', 'so', 'if', 'do', 'my', 'me',
    'up', 'no', 'im', 'you', 'your', 'that', 'this', 'with', 'are', 'was',
    'uh', 'um', 'like', 'just', 'well',
  ]);

  const NUMBER_WORDS = {
    '0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four',
    '5': 'five', '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine',
    '10': 'ten', '11': 'eleven', '12': 'twelve', '13': 'thirteen',
    '14': 'fourteen', '15': 'fifteen', '16': 'sixteen', '17': 'seventeen',
    '18': 'eighteen', '19': 'nineteen', '20': 'twenty', '30': 'thirty',
    '40': 'forty', '50': 'fifty', '60': 'sixty', '70': 'seventy',
    '80': 'eighty', '90': 'ninety', '100': 'hundred',
  };

  function normalizeWord(raw) {
    if (!raw) return '';
    let w = String(raw)
      .toLowerCase()
      .replace(/[’'`]/g, '')
      .replace(/[^a-z0-9]/g, '');
    if (NUMBER_WORDS[w]) {
      w = NUMBER_WORDS[w];
    }
    return w;
  }

  function tokenizeSpoken(text) {
    if (!text) return [];
    const parts = String(text).split(/\s+/);
    const out = [];
    for (const part of parts) {
      const norm = normalizeWord(part);
      if (norm) out.push(norm);
    }
    return out;
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    const al = a.length;
    const bl = b.length;
    if (al === 0) return bl;
    if (bl === 0) return al;
    if (Math.abs(al - bl) > 2) return 3;

    let prev = new Array(bl + 1);
    let curr = new Array(bl + 1);
    for (let j = 0; j <= bl; j += 1) prev[j] = j;

    for (let i = 1; i <= al; i += 1) {
      curr[0] = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= bl; j += 1) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      }
      const tmp = prev;
      prev = curr;
      curr = tmp;
    }
    return prev[bl];
  }

  function wordSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1.0;

    const minLen = Math.min(a.length, b.length);
    const maxLen = Math.max(a.length, b.length);

    // Stem / prefix match (e.g. scroll / scrolling, muscle / muscles)
    if (minLen >= 4 && (a.startsWith(b) || b.startsWith(a)) && maxLen - minLen <= 4) {
      return 0.86;
    }

    // Small typo / phonetic edit distance
    if (minLen >= 4) {
      const dist = levenshtein(a, b);
      if (dist === 1) return 0.8;
      if (dist === 2 && minLen >= 7) return 0.72;
    }
    return 0;
  }

  function wordWeight(norm) {
    if (!norm) return 0;
    if (STOPWORDS.has(norm) || norm.length <= 2) return 0.55;
    if (norm.length >= 6) return 1.45;
    return 1.25;
  }

  class VoiceScriptMatcher {
    constructor() {
      this.words = []; // [{ raw, norm, weight }]
      this.cursor = 0; // Index of current word in script (0..words.length-1)
      this.state = 'idle'; // 'idle' | 'tracking' | 'paused' | 'adlib'
      this.lastMatchAt = 0;
      this.missStreak = 0;
    }

    setScriptWords(rawWords) {
      this.words = (rawWords || []).map((raw) => {
        const norm = normalizeWord(raw);
        return { raw, norm, weight: wordWeight(norm) };
      });
      this.cursor = 0;
      this.state = 'idle';
      this.missStreak = 0;
      this.lastMatchAt = 0;
    }

    setCursor(index) {
      if (!this.words.length) {
        this.cursor = 0;
        return;
      }
      this.cursor = Math.max(0, Math.min(this.words.length - 1, index));
      this.missStreak = 0;
    }

    getPromptContext(lookBehind = 5, lookAhead = 40) {
      if (!this.words.length) return '';
      const start = Math.max(0, this.cursor - lookBehind);
      const end = Math.min(this.words.length, this.cursor + lookAhead);
      return this.words
        .slice(start, end)
        .map((w) => w.raw)
        .join(' ');
    }

    /**
     * Align the latest rolling transcript tail against the script near this.cursor.
     * Returns { matched, cursor, state, confidence, matchedCount }.
     */
    processTranscript(transcriptText, nowMs = Date.now()) {
      if (!this.words.length) {
        return { matched: false, cursor: 0, state: 'idle', confidence: 0, matchedCount: 0 };
      }

      const spoken = tokenizeSpoken(transcriptText);
      if (!spoken.length) {
        return { matched: false, cursor: this.cursor, state: this.state, confidence: 0, matchedCount: 0 };
      }

      // Use the tail of the rolling window (what the speaker JUST said)
      const tail = spoken.slice(-7);
      const isAdlib = this.state === 'adlib' || this.missStreak >= 3;

      const forwardLookahead = isAdlib ? 45 : 26;
      const backwardLookbehind = 14;

      const minEnd = Math.max(0, this.cursor - backwardLookbehind);
      const maxEnd = Math.min(this.words.length - 1, this.cursor + forwardLookahead);

      let best = null;

      for (let endIdx = minEnd; endIdx <= maxEnd; endIdx += 1) {
        // Anchor check: the very last spoken word (or second-to-last, in case of trailing filler)
        // must match the candidate landing word `endIdx`.
        const lastSim = wordSimilarity(tail[tail.length - 1], this.words[endIdx].norm);
        const prevSim =
          tail.length >= 2 ? wordSimilarity(tail[tail.length - 2], this.words[endIdx].norm) : 0;

        let tailPos = tail.length - 1;
        let anchorSim = lastSim;
        let anchorMultiplier = 1.0;
        if (anchorSim < 0.7 && prevSim >= 0.78) {
          tailPos = tail.length - 2;
          anchorSim = prevSim;
          anchorMultiplier = 0.82;
        }
        if (anchorSim < 0.7) continue;

        // Walk backward aligning up to 5 preceding spoken words, allowing 1 skipped or inserted word
        let score = anchorSim * this.words[endIdx].weight * anchorMultiplier;
        let matchedCount = 1;
        let contentMatches = !STOPWORDS.has(this.words[endIdx].norm) ? 1 : 0;

        let sIdx = endIdx - 1;
        let tIdx = tailPos - 1;
        let steps = 0;

        while (sIdx >= 0 && tIdx >= 0 && steps < 5) {
          steps += 1;
          const simDirect = wordSimilarity(tail[tIdx], this.words[sIdx].norm);
          if (simDirect >= 0.7) {
            score += simDirect * this.words[sIdx].weight;
            matchedCount += 1;
            if (!STOPWORDS.has(this.words[sIdx].norm)) contentMatches += 1;
            sIdx -= 1;
            tIdx -= 1;
            continue;
          }

          // Allow 1 inserted filler word in speech (e.g. "um", "you know")
          const simSkipSpoken =
            tIdx - 1 >= 0 ? wordSimilarity(tail[tIdx - 1], this.words[sIdx].norm) : 0;
          if (simSkipSpoken >= 0.78) {
            score += simSkipSpoken * this.words[sIdx].weight * 0.82;
            matchedCount += 1;
            if (!STOPWORDS.has(this.words[sIdx].norm)) contentMatches += 1;
            sIdx -= 1;
            tIdx -= 2;
            continue;
          }

          // Allow 1 skipped script word
          const simSkipScript =
            sIdx - 1 >= 0 ? wordSimilarity(tail[tIdx], this.words[sIdx - 1].norm) : 0;
          if (simSkipScript >= 0.78) {
            score += simSkipScript * this.words[sIdx - 1].weight * 0.82;
            matchedCount += 1;
            if (!STOPWORDS.has(this.words[sIdx - 1].norm)) contentMatches += 1;
            sIdx -= 2;
            tIdx -= 1;
            continue;
          }

          break;
        }

        const delta = endIdx - this.cursor;

        // Distance / direction gating
        let requiredScore = 1.1;
        let requiredMatches = 1;
        let penalty = 0;

        if (delta >= 0 && delta <= 6) {
          // Immediate forward progression
          if (delta <= 2 && contentMatches >= 1) {
            requiredScore = 0.95;
            requiredMatches = 1;
          } else {
            requiredScore = 1.3;
            requiredMatches = 2;
          }
          penalty = delta * 0.04;
        } else if (delta > 6 && delta <= 16) {
          // Medium forward step (fast speech or skipped a short phrase)
          requiredScore = 1.85;
          requiredMatches = 2;
          penalty = 0.25 + (delta - 6) * 0.06;
        } else if (delta > 16) {
          // Far forward jump (e.g. re-entering after ad-lib or skipping a sentence)
          requiredScore = 2.4;
          requiredMatches = 3;
          penalty = 0.85 + (delta - 16) * 0.05;
        } else {
          // Backward retake (fluffed a line and restarted the sentence).
          // Prevent tiny partial-hypothesis flicker from bouncing backward during continuous forward speech.
          const sinceLastMatch = nowMs - this.lastMatchAt;
          if (Math.abs(delta) <= 4 && sinceLastMatch < 1100) {
            continue;
          }
          requiredScore = 2.4;
          requiredMatches = 3;
          penalty = 0.75 + Math.abs(delta) * 0.05;
        }

        if (isAdlib && delta > 2) {
          // When off-script, require at least 2 matches + 1 content word to re-lock
          requiredMatches = Math.max(requiredMatches, 2);
          requiredScore = Math.max(requiredScore, 1.75);
        }

        if (matchedCount < requiredMatches) continue;
        if (score < requiredScore) continue;
        if (matchedCount >= 2 && contentMatches === 0 && delta > 3) continue;

        const netScore = score - penalty;
        if (!best || netScore > best.netScore) {
          best = {
            endIdx,
            score,
            netScore,
            matchedCount,
            contentMatches,
          };
        }
      }

      if (best) {
        this.cursor = best.endIdx;
        this.state = 'tracking';
        this.missStreak = 0;
        this.lastMatchAt = nowMs;
        return {
          matched: true,
          cursor: this.cursor,
          state: this.state,
          confidence: Number(best.score.toFixed(2)),
          matchedCount: best.matchedCount,
        };
      }

      this.missStreak += 1;
      if (this.missStreak >= 3) {
        this.state = 'adlib';
      }
      return {
        matched: false,
        cursor: this.cursor,
        state: this.state,
        confidence: 0,
        matchedCount: 0,
      };
    }

    markPaused() {
      if (this.state !== 'idle') {
        this.state = 'paused';
      }
    }
  }

  return {
    VoiceScriptMatcher,
    normalizeWord,
    tokenizeSpoken,
    wordSimilarity,
  };
});
