import { createHash } from "node:crypto";

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", middot: "·", times: "×", copy: "©", reg: "®", trade: "™",
};

/** Decode HTML/XML entities. Applied until stable: export titles are sometimes double-encoded (`&amp;#8211;`). */
export function decodeEntities(input: string): string {
  let prev: string;
  let s = input;
  do {
    prev = s;
    s = s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
      }
      return NAMED[e.toLowerCase()] ?? m;
    });
  } while (s !== prev);
  return s;
}

/** Lowercase alnum only — for fuzzy comparisons (artist prefix matching). */
export const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** URL slug. ASCII-folds, keeps CJK/Hangul (valid in URLs, readable in the address bar). */
export function slugify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Source slugs for Korean titles are percent-encoded (`love-yourself-%e8%bd%89-tear`).
 * We map `%` → `-` so URLs stay ASCII and stable across rebuilds.
 */
export const productSlug = (sourceSlug: string) =>
  sourceSlug.trim().toLowerCase().replace(/%/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

export const shortHash = (s: string | Buffer, n = 16) => createHash("sha1").update(s).digest("hex").slice(0, n);
