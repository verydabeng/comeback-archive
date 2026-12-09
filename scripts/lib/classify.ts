import { norm, slugify } from "./text.ts";

/** Source categories that describe a release cycle, not an artist. */
const NON_ARTIST_CAT = /season'?s greetings|^\d{4}\b|uncategori[sz]ed|^(album|merch|md|lightstick|pre-?order|in ?stocks?|sale)$/i;

/**
 * Artist detection, most to least reliable:
 *  1. The longest artist category whose name is a prefix of the title.
 *     ("NCT DREAM – …" matches "NCT Dream" over "NCT"; display uses the category's casing.)
 *  2. Title convention `ARTIST – TITLE` / `ARTIST - TITLE`.
 *  3. Any artist category on the product.
 * The old storefront used only (2), which turned "KIIIKIII OFFICIAL LIGHTSTICK" into an artist.
 */
export function detectArtist(title: string, categories: string[]): { name: string; slug: string } | null {
  const cats = categories.filter((c) => !NON_ARTIST_CAT.test(c.trim()));
  const nt = norm(title);
  const prefixed = cats
    .filter((c) => norm(c).length >= 2 && nt.startsWith(norm(c)))
    .sort((a, b) => norm(b).length - norm(a).length)[0];
  if (prefixed) return { name: prefixed, slug: slugify(prefixed) };

  const sep = title.match(/^(.+?)\s+[–—-]\s+/);
  if (sep) {
    const name = sep[1]!.trim();
    const cat = cats.find((c) => norm(c) === norm(name));
    return { name: cat ?? name, slug: slugify(cat ?? name) };
  }
  if (cats[0]) return { name: cats[0], slug: slugify(cats[0]) };
  return null;
}

/** Map the store's free-form product tags onto a small, stable set of kinds. First match wins. */
const KINDS: [kind: string, test: RegExp][] = [
  ["Lightstick", /lightstick/i],
  ["Season's Greetings", /season'?s greetings/i],
  ["Photobook", /photobook|magazine/i],
  ["Vinyl", /^lp$/i],
  ["Video", /dvd|blu-?ray|kit/i],
  ["Concert MD", /concert merch/i],
  ["Merch", /merch|anniversary md/i],
  ["Album", /album|ost|digital code|drama/i],
];

export function detectKind(tags: string[], title: string): string {
  for (const [kind, re] of KINDS) if (tags.some((t) => re.test(t))) return kind;
  for (const [kind, re] of KINDS) if (re.test(title)) return kind;
  if (/\b(MD|POP-?UP|GOODS|BRACELET|KEYRING|PLUSH|DOLL)\b/i.test(title)) return "Merch";
  return "Other";
}

/** "Release: 1 Apr 27" → 2027-04-01. Two-digit years are 20xx (store opened 2018). */
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
export function parseRelease(text: string): string | null {
  const m = text.match(/release(?:\s*date)?\s*:\s*(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{2,4})/i);
  if (!m) return null;
  const mon = MONTHS.indexOf(m[2]!.toLowerCase());
  if (mon < 0) return null;
  const y = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = Number(m[1]);
  if (d < 1 || d > 31) return null;
  return `${y}-${String(mon + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
