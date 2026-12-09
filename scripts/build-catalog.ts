/**
 * catalog export (XML) → src/data/catalog.json
 *
 *   npm run catalog -- [path/to/export.xml]
 *
 * Deterministic: same input → byte-identical output (stable sort, no timestamps
 * other than `builtAt`), so a git diff of two runs shows exactly what changed.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, basename, dirname } from "node:path";
import { readItems, readAttributes, type RawItem } from "./lib/export-reader.ts";
import { autoParagraph } from "./lib/paragraphs.ts";
import { sanitize } from "./lib/sanitize.ts";
import { detectArtist, detectKind, parseRelease } from "./lib/classify.ts";
import { productSlug, norm, slugify } from "./lib/text.ts";
import { Catalog, Product } from "../src/lib/schema.ts";
import { ALIASES, DISTINCT } from "./artists.config.ts";
import { writeStats } from "./lib/stats.ts";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
const ARCHIVE = resolve(process.env.IMAGE_ARCHIVE ?? resolve(ROOT, "../image-archive"));
/*
 * Source-specific settings live in a git-ignored .env.source (see .env.source.example):
 *   SOURCE_XML_DIR   folder holding the exports; the newest *.YYYY-MM-DD.xml is used
 *   SOURCE_HOST      the source site's hostname: its image URLs are archived, its links unwrapped
 *   SOURCE_UPLOADS   path prefix of the source site's media uploads (default "/uploads/")
 *   SOURCE_BRAND     regex for the source's own name; sentences mentioning it are dropped
 */
if (existsSync(resolve(ROOT, ".env.source"))) process.loadEnvFile(resolve(ROOT, ".env.source"));
const XML_DIR = process.env.SOURCE_XML_DIR ? resolve(ROOT, process.env.SOURCE_XML_DIR) : null;
const SOURCE_HOST = process.env.SOURCE_HOST;
const SOURCE_UPLOADS = process.env.SOURCE_UPLOADS;
const BRAND = process.env.SOURCE_BRAND ? new RegExp(`[^<>.!?]*(?:${process.env.SOURCE_BRAND})[^<>]*?(?:[.!?]|(?=<))`, "gi") : null;

function latestExport(): string {
  if (!XML_DIR) throw new Error("pass an export path, or set SOURCE_XML_DIR in .env.source");
  const files = readdirSync(XML_DIR).filter((f) => /\.\d{4}-\d{2}-\d{2}\.xml$/.test(f)).sort((a, b) => a.slice(-14).localeCompare(b.slice(-14)));
  if (!files.length) throw new Error(`no *.YYYY-MM-DD.xml export in ${XML_DIR}`);
  return resolve(XML_DIR, files.at(-1)!);
}

const t0 = performance.now();
const xmlPath = resolve(process.argv[2] ?? latestExport());
const buf = readFileSync(xmlPath);
const xml = buf.toString("utf8");
console.log(`source  ${basename(xmlPath)}  ${(buf.length / 1e6).toFixed(1)} MB`);

// Which images actually exist in the archive — never emit a key we can't serve.
const thumbs = new Set(
  existsSync(`${ARCHIVE}/manifest.json`)
    ? Object.entries(JSON.parse(readFileSync(`${ARCHIVE}/manifest.json`, "utf8")) as Record<string, { ok: boolean }>)
        .filter(([, v]) => v.ok)
        .map(([k]) => `a:${k}`)
    : [],
);
const inline = new Set(
  existsSync(`${ARCHIVE}/inline_manifest.json`)
    ? Object.values(JSON.parse(readFileSync(`${ARCHIVE}/inline_manifest.json`, "utf8")) as Record<string, { ok: boolean; file?: string }>)
        .filter((v) => v.ok && v.file)
        .map((v) => `i:${v.file!.split(".")[0]}`)
    : [],
);

const num = (s: string | undefined) => (s != null && s.trim() !== "" && Number.isFinite(Number(s)) ? Number(s) : null);
function price(item: RawItem): Product["price"] {
  const vals = ["_price", "_regular_price", "_min_variation_price", "_max_variation_price"]
    .flatMap((k) => item.meta.get(k) ?? [])
    .map(num)
    .filter((n): n is number => n != null && n > 0);
  return vals.length ? { min: Math.min(...vals), max: Math.max(...vals) } : null;
}

const STORE_ONLY = /^(gift card|poster tube|shipping fee|top ?up)\b/i;
const problems: string[] = [];
let droppedBodyImages = 0;
const products: Product[] = [];
const seenSlugs = new Map<string, number>();
const items = [...readItems(xml)];

for (const item of items) {
  if (item.type !== "product" || item.status !== "publish") continue;
  if (STORE_ONLY.test(item.title.trim())) continue; // store utilities, not releases
  const cats = item.terms.filter((t) => t.domain === "product_cat").map((t) => t.name);
  const tags = item.terms.filter((t) => t.domain === "product_tag").map((t) => t.name);

  const release = parseRelease(item.content.replace(/<[^>]+>/g, " ").slice(0, 400));
  const body = item.content.replace(/^\s*(<[^>]+>\s*)*release(?:\s*date)?\s*:[^\n<]*/i, "");
  const { html, imageKeys } = sanitize(autoParagraph(body), { sourceHost: SOURCE_HOST, uploadsPath: SOURCE_UPLOADS });
  const bodyImages = imageKeys.filter((k) => inline.has(k));
  droppedBodyImages += imageKeys.length - bodyImages.length;
  // a placeholder we can't resolve would render as nothing; strip it now
  const finalHtml = html
    .replace(/<img data-key="(i:[0-9a-f]{16})"[^>]*>/g, (m, k: string) => (inline.has(k) ? m : ""))
    // the source's own name only appears in its promotions; drop those sentences
    .replace(BRAND ?? /(?!)/g, "")
    .replace(/<(p|li|strong|b|em)>(?:\s|&nbsp;|\u00a0|<br>)*<\/\1>/g, "")
    .trim();

  const thumb = item.meta.get("_thumbnail_id")?.[0];
  const gallery = (item.meta.get("_product_image_gallery")?.[0] ?? "").split(",").filter(Boolean);
  const images = [...new Set([thumb, ...gallery].filter(Boolean).map((id) => `a:${id}`))].filter((k) => thumbs.has(k));

  let slug = productSlug(item.slug);
  if (seenSlugs.has(slug)) {
    problems.push(`slug collision ${slug} (ids ${seenSlugs.get(slug)}, ${item.id}) — suffixed`);
    slug = `${slug}-${item.id}`;
  }
  seenSlugs.set(slug, item.id);

  const candidate = {
    id: item.id,
    slug,
    title: item.title.trim(),
    artist: detectArtist(item.title, cats),
    kind: detectKind(tags, item.title),
    tags,
    categories: cats,
    price: price(item),
    inStock: item.meta.get("_stock_status")?.[0] !== "outofstock",
    options: readAttributes(item),
    release,
    listed: new Date(item.dateGmt.replace(" ", "T") + "Z").toISOString(),
    images,
    html: finalHtml,
    bodyImages,
  };
  const parsed = Product.safeParse(candidate);
  if (!parsed.success) {
    problems.push(`INVALID ${item.slug}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
    continue;
  }
  products.push(parsed.data);
}

let artistStats = { renames: 0, linked: 0 };
// ── Artist identity pass ────────────────────────────────────────────────────
// Runs after every product has a raw artist. Order matters:
//   1. curated aliases (renames, typos)          artists.config.ts
//   2. canonical casing (prefer category casing)  "NCT WISH" ≡ "NCT Wish"
//   3. drop "(Real Name)" suffixes                 "WOODZ (Cho Seungyeon)" → "WOODZ"
//   4. infer artist for titles w/o convention      "XIKERS 2027 SEASON'S GREETINGS" → XIKERS
//   5. member-only names → GROUP MEMBER            "Taemin" → "SHINee TAEMIN"
//   6. link soloists / sub-units to their group    "BTS JIN".group = BTS
{
  const key = (s: string) => norm(s.replace(/&/g, "and"));
  const words = (s: string) => s.toLowerCase().replace(/&/g, " and ").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const alias = new Map(Object.entries(ALIASES).map(([k, v]) => [key(k), v]));
  const distinct = new Set(DISTINCT.flatMap(([a, b]) => [`${key(a)}|${key(b)}`, `${key(b)}|${key(a)}`]));
  const related = (a: string, b: string) => !distinct.has(`${key(a)}|${key(b)}`);
  const log: string[] = [];
  const rename = (p: Product, name: string, why: string) => {
    if (p.artist?.name !== name) log.push(`${why}: ${p.artist?.name ?? "∅"} → ${name}`);
    p.artist = { name, slug: slugify(name) };
  };

  // 1 + 2
  const catNames = new Set(products.flatMap((p) => p.categories));
  const votes = new Map<string, Map<string, number>>();
  for (const p of products) {
    if (!p.artist) continue;
    const a = alias.get(key(p.artist.name));
    if (a) rename(p, a, "alias");
    const m = votes.get(key(p.artist.name)) ?? new Map<string, number>();
    m.set(p.artist.name, (m.get(p.artist.name) ?? 0) + (catNames.has(p.artist.name) ? 1000 : 1));
    votes.set(key(p.artist.name), m);
  }
  const canon = new Map([...votes].map(([k, m]) => [k, [...m].sort((a, b) => b[1] - a[1])[0]![0]]));
  for (const p of products) if (p.artist) p.artist = { name: canon.get(key(p.artist.name))!, slug: slugify(canon.get(key(p.artist.name))!) };

  const names = () => [...new Set(products.flatMap((p) => (p.artist ? [p.artist.name] : [])))];

  // 3. "(…)" suffix (also unclosed) when the bare name exists as its own artist
  {
    const known = new Map(names().map((n) => [key(n), n]));
    for (const p of products) {
      const m = p.artist?.name.match(/^(.+?)\s*\(.*$/);
      const base = m && known.get(key(m[1]!));
      if (base && related(base, p.artist!.name)) rename(p, base, "suffix");
    }
  }

  // 4. title starts with a known artist
  {
    const known = names().map((n) => [key(n), n] as const).filter(([k]) => k.length >= 3).sort((a, b) => b[0].length - a[0].length);
    for (const p of products) {
      if (p.artist) continue;
      const hit = known.find(([k]) => norm(p.title).startsWith(k));
      if (hit) rename(p, hit[1], "inferred");
    }
  }

  // 5 + 6. Group links. A "group" is another artist whose words are a strict prefix of this one's.
  const all = names();
  const groupOf = new Map<string, string>();
  for (const n of all) {
    const w = words(n);
    const g = all
      .filter((o) => o !== n && related(o, n) && words(o).length < w.length && words(o).every((x, i) => x === w[i]))
      .sort((a, b) => words(b).length - words(a).length)[0];
    if (g) groupOf.set(n, g);
  }
  // member-only name ("Taemin") whose words are the tail of exactly one GROUP+MEMBER artist
  for (const n of all) {
    if (groupOf.has(n) || key(n).length < 3) continue;
    const w = words(n);
    const hits = [...groupOf.keys()].filter((o) => related(o, n) && words(o).length > w.length && words(o).slice(-w.length).join(" ") === w.join(" "));
    if (hits.length === 1) for (const p of products) if (p.artist?.name === n) rename(p, hits[0]!, "member");
  }
  for (const p of products) {
    const g = p.artist && groupOf.get(p.artist.name);
    if (g && p.artist) p.artist.group = { name: g, slug: slugify(g) };
  }

  const tally = log.reduce<Record<string, number>>((m, l) => ((m[l] = (m[l] ?? 0) + 1), m), {});
  console.log(`artist  ${Object.keys(tally).length} distinct renames · ${groupOf.size} artists linked to a group`);
  artistStats = { renames: Object.keys(tally).length, linked: groupOf.size };
  if (process.env.VERBOSE) for (const [l, n] of Object.entries(tally).sort()) console.log(`        ${l}  ×${n}`);
}

products.sort((a, b) => b.listed.localeCompare(a.listed) || a.slug.localeCompare(b.slug));

const exportedAt = xmlPath.match(/(\d{4}-\d{2}-\d{2})\.xml$/)?.[1] ?? "unknown";
const catalog = Catalog.parse({
  source: { file: basename(xmlPath), sha256: createHash("sha256").update(buf).digest("hex"), exportedAt },
  builtAt: new Date().toISOString(),
  products,
});
const out = resolve(ROOT, "src/data/catalog.json");
writeFileSync(out, JSON.stringify(catalog));

const invalid = problems.filter((p) => p.startsWith("INVALID"));
const artists = new Set(products.map((p) => p.artist?.slug).filter(Boolean));
const kinds = products.reduce<Record<string, number>>((m, p) => ((m[p.kind] = (m[p.kind] ?? 0) + 1), m), {});
console.log(`items   ${items.length.toLocaleString()} in export`);
console.log(`products ${products.length.toLocaleString()} published + valid   (${invalid.length} invalid)`);
console.log(`artists ${artists.size}   no-artist ${products.filter((p) => !p.artist).length}`);
console.log(`kinds   ${Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(" · ")}`);
console.log(`priced  ${products.filter((p) => p.price).length}   unpriced ${products.filter((p) => !p.price).length}`);
console.log(`images  ${products.reduce((n, p) => n + p.images.length, 0)} product · ${products.reduce((n, p) => n + p.bodyImages.length, 0)} in descriptions · ${droppedBodyImages} unresolved (not archived) · ${products.filter((p) => !p.images.length).length} products without image`);
console.log(`release ${products.filter((p) => p.release).length} with release date`);
for (const p of problems.slice(0, 20)) console.log("  ! " + p);
console.log(`wrote   ${out}  ${(JSON.stringify(catalog).length / 1e6).toFixed(1)} MB  in ${((performance.now() - t0) / 1000).toFixed(2)}s`);
writeStats("catalog", {
  ms: Math.round(performance.now() - t0),
  sourceBytes: buf.length,
  sourceItems: items.length,
  products: products.length,
  artists: artists.size,
  artistRenames: artistStats.renames,
  artistsLinkedToGroup: artistStats.linked,
  unresolvedBodyImages: droppedBodyImages,
  productsWithoutImage: products.filter((p) => !p.images.length).length,
});
if (invalid.length) process.exit(1);
