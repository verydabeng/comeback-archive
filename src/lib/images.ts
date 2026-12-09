/**
 * Responsive image markup from the build manifest. Shared by the <Picture>
 * component and the description rewriter so both emit identical HTML.
 *
 * Every <img> gets intrinsic width/height (→ CLS 0) and an AVIF/WebP srcset.
 * No transformation service is involved at request time.
 */
import { thumbHashToDataURL, thumbHashToAverageRGBA } from "thumbhash";
import { images } from "./catalog.ts";

export const IMG_BASE = (import.meta.env.PUBLIC_IMG_BASE ?? "/img").replace(/\/$/, "");

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const placeholderCache = new Map<string, string>();

/** ThumbHash → tiny PNG data URL, used as a CSS background until the real image paints. */
export function placeholder(thumb: string | undefined): string | undefined {
  if (!thumb) return undefined;
  let url = placeholderCache.get(thumb);
  if (!url) {
    url = thumbHashToDataURL(Uint8Array.from(Buffer.from(thumb, "base64")));
    placeholderCache.set(thumb, url);
  }
  return url;
}

/**
 * Placeholder budget: a ThumbHash rendered to a data-URL PNG is ~1–2 KB. Fine once
 * (the product hero), not 48 times in a grid (~70 KB, would break the HTML budget).
 * Grids get the image's average colour instead: ~20 bytes, still no white flash.
 */
export function averageColor(thumb: string | undefined): string | undefined {
  if (!thumb) return undefined;
  const { r, g, b } = thumbHashToAverageRGBA(Uint8Array.from(Buffer.from(thumb, "base64")));
  const h = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

export interface PictureOpts {
  alt: string;
  sizes: string;
  /** LCP candidate: eager + fetchpriority=high. Exactly one per page. */
  priority?: boolean;
  className?: string;
  /** view-transition-name, morphs the card image into the product hero across navigations */
  vt?: string;
  /** "blur" = full ThumbHash (~1.5 KB, use once per page), "color" = average colour (~20 B) */
  ph?: "blur" | "color";
}

export function pictureHtml(key: string, o: PictureOpts): string {
  const e = images[key];
  if (!e) return "";
  const set = (fmt: string) => e.widths.map((w) => `${IMG_BASE}/${e.hash}-${w}.${fmt} ${w}w`).join(", ");
  const fallback = `${IMG_BASE}/${e.hash}-${e.widths.at(-1)}.webp`;
  const ph = o.ph === "blur" ? placeholder(e.thumb) : undefined;
  const bg = o.ph === "color" ? averageColor(e.thumb) : undefined;
  const style = [ph && `background-image:url(${ph})`, bg && `background-color:${bg}`, o.vt && `view-transition-name:${o.vt}`].filter(Boolean).join(";");
  return (
    `<picture>` +
    `<source type="image/avif" srcset="${set("avif")}" sizes="${o.sizes}">` +
    `<source type="image/webp" srcset="${set("webp")}" sizes="${o.sizes}">` +
    `<img src="${fallback}" alt="${esc(o.alt)}" width="${e.w}" height="${e.h}"` +
    (o.className ? ` class="${o.className}"` : "") +
    (style ? ` style="${style}"` : "") +
    (o.priority ? ` fetchpriority="high" loading="eager"` : ` loading="lazy"`) +
    ` decoding="async">` +
    `</picture>`
  );
}

/** Resolve `<img data-key="i:…">` placeholders emitted by the catalog sanitizer. */
export function resolveBodyImages(html: string, alt: string): string {
  return html.replace(/<img data-key="(i:[0-9a-f]{16})" alt="([^"]*)">/g, (_m, key: string, a: string) =>
    pictureHtml(key, { alt: a || alt, sizes: "(min-width: 900px) 640px, 100vw", className: "body-img" }),
  );
}
