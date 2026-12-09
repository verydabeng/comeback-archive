/*
 * Search worker. Runs off the main thread, so typing never janks rendering.
 *
 * Index: /search-index.json, built at `astro build` — rows of
 *   [slug, title, artist, kind, haystack]
 * where haystack is a pre-normalised lowercase string (diacritics stripped,
 * punctuation collapsed) so per-keystroke work is just substring checks.
 *
 * Scoring, highest first: every query token must match (AND). Bonus for a token
 * matching at a word start, for matching the artist exactly, and for shorter titles
 * (more specific). ~3,400 rows × a few tokens ≈ well under 1 ms per keystroke.
 */
let rows = null;
let pending = null;

const norm = (s) =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

async function load() {
  if (rows) return rows;
  pending ??= fetch("/search-index.json").then((r) => r.json()).then((d) => (rows = d));
  return pending;
}

function search(q) {
  const tokens = norm(q).split(" ").filter(Boolean);
  if (!tokens.length) return [];
  const out = [];
  for (const r of rows) {
    const hay = r[4];
    let score = 0;
    let ok = true;
    for (const t of tokens) {
      const i = hay.indexOf(t);
      if (i < 0) { ok = false; break; }
      score += i === 0 || hay[i - 1] === " " ? 3 : 1;
    }
    if (!ok) continue;
    if (r[2] && norm(r[2]) === tokens.join(" ")) score += 5;
    score -= r[1].length / 200;
    out.push([score, r]);
  }
  out.sort((a, b) => b[0] - a[0]);
  return out.slice(0, 12).map(([, r]) => [r[0], r[1], r[2], r[3]]);
}

self.onmessage = async (e) => {
  await load();
  self.postMessage({ seq: e.data.seq, hits: search(e.data.q) });
};
load(); // start the download as soon as the worker boots (on first focus)
