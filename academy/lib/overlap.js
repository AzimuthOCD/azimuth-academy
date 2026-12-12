// Verbatim check for BTTI paraphrases.
//
// The spec says BTTI slides are not reproduced verbatim in the app. The
// drafting prompt says so too, but a prompt is a request, not a guarantee, so
// every paraphrase is compared with the slide it came from and dropped if it
// shares a run of RUN_LIMIT or more words with it. Short shared runs are
// normal (clinical terms, "exposure and response prevention"); long ones are
// copying.

export const RUN_LIMIT = 8;

const words = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);

/** Length of the longest run of consecutive words that appears in both texts. */
export function longestSharedRun(a, b) {
  const x = words(a);
  const y = words(b);
  if (!x.length || !y.length) return 0;
  // Classic longest common substring over word arrays, one row at a time.
  let best = 0;
  let prev = new Array(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const cur = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) {
      if (x[i - 1] === y[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev = cur;
  }
  return best;
}

/** Every string in a payload, checked against the source. */
export function copiesSource(payload, source) {
  if (!source) return 0;
  let worst = 0;
  const walk = (v) => {
    if (typeof v === "string") worst = Math.max(worst, longestSharedRun(v, source));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(payload);
  return worst;
}
