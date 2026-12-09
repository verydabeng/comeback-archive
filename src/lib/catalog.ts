/**
 * Build-time data access. Everything here runs once during `astro build`;
 * none of it ships to the browser.
 */
import raw from "../data/catalog.json";
import rawImages from "../data/images.json";
import type { Catalog, Product, ImageManifest, ImageEntry } from "./schema.ts";

export const SITE_NAME = "Comeback Archive";
export const REPO_URL = "https://github.com/verydabeng/comeback-archive";
export const PAGE_SIZE = 48;

export const catalog = raw as unknown as Catalog;
export const images = rawImages as unknown as ImageManifest & Record<string, ImageEntry & { outBytes?: number }>;
export const products: Product[] = catalog.products;

/** Only reference images that were actually built — a missing variant would be a broken <img>. */
export const hasImage = (key: string | undefined): key is string => !!key && !!images[key];
export const coverOf = (p: Product) => p.images.find(hasImage);

export const bySlug = new Map(products.map((p) => [p.slug, p]));

export interface ArtistGroup {
  name: string;
  slug: string;
  /** name without the group prefix: "RED VELVET IRENE" → "IRENE" */
  short: string;
  group?: { name: string; slug: string };
  members: ArtistGroup[];
  products: Product[];
}
export const artists: ArtistGroup[] = (() => {
  const m = new Map<string, ArtistGroup>();
  for (const p of products) {
    if (!p.artist) continue;
    const a = m.get(p.artist.slug) ?? { name: p.artist.name, slug: p.artist.slug, short: p.artist.name, group: p.artist.group, members: [], products: [] };
    a.products.push(p);
    m.set(p.artist.slug, a);
  }
  for (const a of m.values()) {
    if (!a.group) continue;
    const g = m.get(a.group.slug);
    if (!g) { a.group = undefined; continue; }
    g.members.push(a);
    const gw = g.name.split(/\s+/).length;
    a.short = a.name.split(/\s+/).slice(gw).join(" ").replace(/^[-:·\s]+/, "") || a.name;
  }
  const byName = (x: ArtistGroup, y: ArtistGroup) => x.name.localeCompare(y.name, "en", { sensitivity: "base" });
  for (const a of m.values()) a.members.sort(byName);
  return [...m.values()].sort(byName);
})();
export const artistBySlug = new Map(artists.map((a) => [a.slug, a]));

export const KIND_ORDER = ["Album", "Merch", "Concert MD", "Season's Greetings", "Photobook", "Lightstick", "Vinyl", "Video", "Other"];
export const kindSlug = (k: string) => k.toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-");
export const kinds = KIND_ORDER.map((name) => ({
  name,
  slug: kindSlug(name),
  products: products.filter((p) => p.kind === name),
})).filter((k) => k.products.length);

const sgd = new Intl.NumberFormat("en-SG", { style: "currency", currency: "SGD", maximumFractionDigits: 2, minimumFractionDigits: 0 });
export function priceLabel(p: Product): string {
  if (!p.price) return "—";
  const { min, max } = p.price;
  return min === max ? sgd.format(min) : `${sgd.format(min)} – ${sgd.format(max)}`;
}

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
export const fmtDate = (iso: string) => dateFmt.format(new Date(iso));

export const fmtBytes = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`;
