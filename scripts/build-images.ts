/**
 * Archived originals → responsive AVIF + WebP variants, content-addressed.
 *
 *   npm run images
 *
 * Why build-time and not on-the-fly: Cloudflare's free tier allows 5,000 unique
 * image transformations a month; this catalog needs ~40,000 variants. Encoding
 * them once here costs $0 forever and every variant is a plain static object.
 *
 * Output: <archive>/derived/<sha256[:12]>-<width>.<avif|webp>   (upload to R2 as-is)
 *         src/data/images.json   key → { hash, w, h, widths, thumb, bytes, outBytes }
 *
 * Incremental: an image whose hash already has all variants on disk is skipped,
 * and its ThumbHash is reused from the previous manifest. Re-runs take seconds.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { availableParallelism } from "node:os";
import { resolve, dirname } from "node:path";
import sharp from "sharp";
import { rgbaToThumbHash } from "thumbhash";
import type { Catalog, ImageManifest, ImageEntry } from "../src/lib/schema.ts";
import { writeStats } from "./lib/stats.ts";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
const ARCHIVE = resolve(process.env.IMAGE_ARCHIVE ?? resolve(ROOT, "../image-archive"));
const OUT = resolve(ARCHIVE, "derived");
const MANIFEST = resolve(ROOT, "src/data/images.json");
mkdirSync(OUT, { recursive: true });

/** Product shots: grid card (≈2-4 columns) → detail hero. Description images are long infographics. */
const WIDTHS = { a: [320, 640, 1000], i: [640, 1000] } as const;
const AVIF = { quality: 50, effort: 4 } as const; // effort 4: ~2x faster than default 4→9 range, <3% larger
const WEBP = { quality: 74, effort: 4 } as const;

sharp.concurrency(1); // parallelism comes from the pool below — one libvips thread per job avoids oversubscription
sharp.cache(false);

const catalog: Catalog = JSON.parse(readFileSync(resolve(ROOT, "src/data/catalog.json"), "utf8"));
const prev: ImageManifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : {};

const thumbFiles: Record<string, { file: string }> = JSON.parse(readFileSync(`${ARCHIVE}/manifest.json`, "utf8"));
const inlineFiles = new Map(
  existsSync(`${ARCHIVE}/inline`) ? readdirSync(`${ARCHIVE}/inline`).filter((f) => !f.endsWith(".part")).map((f) => [f.split(".")[0]!, f]) : [],
);
const sourcePath = (key: string) => {
  const [kind, id] = key.split(":") as ["a" | "i", string];
  if (kind === "a") return thumbFiles[id] ? `${ARCHIVE}/originals/${thumbFiles[id].file}` : null;
  const f = inlineFiles.get(id);
  return f ? `${ARCHIVE}/inline/${f}` : null;
};

const keys = [...new Set(catalog.products.flatMap((p) => [...p.images, ...p.bodyImages]))].sort();
const manifest: ImageManifest = {};
let encoded = 0, skipped = 0, failed = 0, inBytes = 0, outBytes = 0;
const failures: string[] = [];

async function processKey(key: string) {
  const src = sourcePath(key);
  if (!src || !existsSync(src)) { failed++; failures.push(`${key} missing source`); return; }
  const buf = readFileSync(src);
  const hash = createHash("sha256").update(buf).digest("hex").slice(0, 12);
  const kind = key[0] as "a" | "i";

  const meta = await sharp(buf).metadata();
  const swap = (meta.orientation ?? 1) >= 5; // EXIF 5-8 = rotated 90°
  const w = (swap ? meta.height : meta.width) ?? 0;
  const h = (swap ? meta.width : meta.height) ?? 0;
  if (!w || !h) { failed++; failures.push(`${key} unreadable`); return; }

  // Never upscale. Keep widths below the original plus the original-capped max.
  const max = WIDTHS[kind].at(-1)!;
  const widths = [...new Set([...WIDTHS[kind].filter((x) => x < w), Math.min(w, max)])].sort((a, b) => a - b);

  const old = prev[key];
  const targets = widths.flatMap((x) => (["avif", "webp"] as const).map((f) => ({ x, f, path: `${OUT}/${hash}-${x}.${f}` })));
  const todo = targets.filter((t) => !existsSync(t.path));

  for (const t of todo) {
    const pipeline = sharp(buf, { animated: false }).rotate().resize({ width: t.x, withoutEnlargement: true });
    await (t.f === "avif" ? pipeline.avif(AVIF) : pipeline.webp(WEBP)).toFile(t.path);
  }
  todo.length ? encoded++ : skipped++;

  let thumb = old?.hash === hash ? old.thumb : undefined;
  if (kind === "a" && !thumb) {
    const { data, info } = await sharp(buf).rotate().resize(100, 100, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    thumb = Buffer.from(rgbaToThumbHash(info.width, info.height, data)).toString("base64");
  }

  const ob = targets.reduce((n, t) => n + statSync(t.path).size, 0);
  inBytes += buf.length;
  outBytes += ob;
  const entry: ImageEntry & { outBytes: number } = { hash, w, h, widths, bytes: buf.length, outBytes: ob, ...(thumb ? { thumb } : {}) };
  manifest[key] = entry;
}

const t0 = performance.now();
const POOL = Math.max(2, availableParallelism() - 1);
let next = 0, done = 0;
await Promise.all(
  Array.from({ length: POOL }, async () => {
    while (next < keys.length) {
      const key = keys[next++]!;
      try { await processKey(key); } catch (e) { failed++; failures.push(`${key} ${(e as Error).message}`); }
      if (++done % 250 === 0) {
        const s = (performance.now() - t0) / 1000;
        console.log(`${done}/${keys.length}  encoded ${encoded}  skipped ${skipped}  failed ${failed}  ${s.toFixed(0)}s  ~${((keys.length - done) * s / done / 60).toFixed(1)} min left`);
        writeFileSync(MANIFEST, JSON.stringify(Object.fromEntries(Object.entries({ ...prev, ...manifest }).sort())));
      }
    }
  }),
);

writeFileSync(MANIFEST, JSON.stringify(Object.fromEntries(Object.entries(manifest).sort())));
const files = Object.values(manifest).reduce((n, e) => n + e.widths.length * 2, 0);
console.log(`\nimages  ${keys.length} keys · ${encoded} encoded · ${skipped} unchanged · ${failed} failed   (pool ${POOL})`);
console.log(`bytes   originals ${(inBytes / 1e6).toFixed(0)} MB → variants ${(outBytes / 1e6).toFixed(0)} MB across ${files.toLocaleString()} files`);
console.log(`time    ${((performance.now() - t0) / 1000).toFixed(1)}s`);
for (const f of failures.slice(0, 20)) console.log("  ! " + f);

// Measured from disk over the UNIQUE set: identical images shared by two products are one
// hash, and the same hash can be used at different width sets (card vs description).
{
  const variants = new Set<string>();
  const uniq = new Map<string, number>();
  for (const e of Object.values(manifest)) {
    uniq.set(e.hash, e.bytes);
    for (const w of e.widths) for (const f of ["avif", "webp"]) variants.add(`${e.hash}-${w}.${f}`);
  }
  let avif = 0, webp = 0;
  for (const v of variants) {
    const n = statSync(`${OUT}/${v}`).size;
    v.endsWith(".avif") ? (avif += n) : (webp += n);
  }
  writeStats("images", {
    keys: keys.length,
    uniqueImages: uniq.size,
    productPhotos: keys.filter((k) => k.startsWith("a:")).length,
    descriptionImages: keys.filter((k) => k.startsWith("i:")).length,
    variantFiles: variants.size,
    originalBytes: [...uniq.values()].reduce((a, b) => a + b, 0),
    variantBytes: avif + webp,
    avifBytes: avif,
    webpBytes: webp,
    widths: WIDTHS,
    encodedThisRun: encoded,
    msThisRun: Math.round(performance.now() - t0),
  });
}
