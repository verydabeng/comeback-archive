/**
 * Turns source product HTML into a small, safe, archive-friendly subset.
 *
 * - Allow-list of tags and attributes. Everything else is unwrapped (text kept).
 * - Images hosted on the source site's uploads dir are replaced by an
 *   `<img data-key="i:<hash>">` placeholder. The site resolves the key at build
 *   time into a responsive, pre-sized <picture> served from R2. Hash = sha1(url)[:16],
 *   the same name the archiver used, so no lookup table is needed.
 * - Links back into the source site are unwrapped (it isn't part of this archive).
 *
 * Regex-based on purpose: the input is our own store's content, not hostile, and a
 * DOM parser would add a dependency and ~10x the runtime over 3,400 products.
 */
import { shortHash } from "./text.ts";

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const KEEP: Record<string, Set<string>> = {
  p: new Set(), br: new Set(), strong: new Set(), b: new Set(), em: new Set(), i: new Set(), u: new Set(),
  ul: new Set(), ol: new Set(), li: new Set(), h2: new Set(), h3: new Set(), h4: new Set(),
  blockquote: new Set(), hr: new Set(),
  table: new Set(), thead: new Set(), tbody: new Set(), tr: new Set(),
  th: new Set(["colspan", "rowspan"]), td: new Set(["colspan", "rowspan"]),
  a: new Set(["href"]), img: new Set(["src", "alt", "width", "height"]),
};
const RENAME: Record<string, string> = { h1: "h2", h5: "h4", h6: "h4" };

export interface SanitizeResult {
  html: string;
  imageKeys: string[];
}

function attrs(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of raw.matchAll(/([a-zA-Z-:]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    out[m[1]!.toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? "";
  }
  return out;
}

const esc = (s: string) => s.replace(/&(?!(#\d+|#x[0-9a-f]+|[a-z]+);)/gi, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export interface SanitizeOptions {
  /** hostname of the site the export came from, e.g. "shop.example" (www. optional) */
  sourceHost?: string;
  /** path prefix of that site's media uploads, e.g. "/uploads/" */
  uploadsPath?: string;
}

export function sanitize(input: string, { sourceHost, uploadsPath = "/uploads/" }: SanitizeOptions = {}): SanitizeResult {
  const host = sourceHost ? `^https?:\\/\\/(?:www\\.)?${reEsc(sourceHost)}` : "^(?!)"; // (?!) never matches
  const HOST_RE = new RegExp(host, "i");
  const UPLOAD_RE = new RegExp(`${host}${reEsc(uploadsPath)}.+\\.(?:jpe?g|png|gif|webp|avif)$`, "i");
  const imageKeys: string[] = [];
  let html = input
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|object|embed|form|noscript)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<(script|style|iframe|object|embed|input|button|select)\b[^>]*\/?>/gi, "")
    .replace(/\[\/?[a-z_]+[^\]]*\]/g, ""); // stray [shortcode] markup

  // Unwrap <a> around an <img> that just points at the full-size image ("link to media file").
  html = html.replace(/<a\b[^>]*>\s*(<img\b[^>]*>)\s*<\/a>/gi, "$1");

  html = html.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*?)(\/?)>/g, (_m, close: string, tag: string, rawAttrs: string) => {
    let t = tag.toLowerCase();
    t = RENAME[t] ?? t;
    const allowed = KEEP[t];
    if (!allowed) return "";
    if (close) return t === "br" || t === "img" || t === "hr" ? "" : `</${t}>`;

    const a = attrs(rawAttrs);
    if (t === "img") {
      const src = (a.src ?? "").trim();
      if (UPLOAD_RE.test(src)) {
        const key = `i:${shortHash(src)}`;
        imageKeys.push(key);
        return `<img data-key="${key}" alt="${esc(a.alt ?? "")}">`;
      }
      if (/^https:\/\//i.test(src)) {
        return `<img src="${esc(src)}" alt="${esc(a.alt ?? "")}" loading="lazy" decoding="async">`;
      }
      return ""; // http:// or relative — would be mixed content or broken
    }
    if (t === "a") {
      const href = (a.href ?? "").trim();
      if (!/^https?:\/\//i.test(href) || HOST_RE.test(href)) return "<a>"; // marker, unwrapped below
      return `<a href="${esc(href)}" rel="noopener nofollow">`;
    }
    const kept = Object.entries(a)
      .filter(([k]) => allowed.has(k))
      .map(([k, v]) => ` ${k}="${esc(v)}"`)
      .join("");
    return `<${t}${kept}>`;
  });

  html = html
    .replace(/<a>([\s\S]*?)<\/a>/g, "$1") // unwrap dead links
    .replace(/<a>/g, "")
    .replace(/<(p|li|strong|b|em|i|u|h[234])>\s*(?:&nbsp;| |\s)*<\/\1>/g, "") // empty wrappers
    .replace(/(<br>\s*){3,}/g, "<br><br>")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { html, imageKeys };
}
