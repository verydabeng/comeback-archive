/**
 * Push image variants to R2, incrementally.
 *
 *   npm run upload-images            # upload what's new
 *   npm run upload-images -- --dry   # just report
 *
 * Only variants referenced by src/data/images.json are sent (orphans from older
 * runs stay local). Filenames are content hashes, so an object that exists never
 * changes: the uploaded-set log is the only state we need, no remote listing.
 * Every object gets `Cache-Control: public, max-age=31536000, immutable`.
 *
 * Rate limit: wrangler goes through the account API (~1,200 requests / 5 min).
 * We send 1,000 per window and wait out the rest, retrying a chunk on 429.
 * AVIF first: browsers that support it never request the WebP fallback.
 *
 * Fast path: if .env.r2 exists (R2 S3 API token, bucket-scoped), uploads go
 * straight to R2's S3 endpoint with 64 in flight: no account-API rate limit,
 * ~28k objects in a few minutes. Credentials are read, never logged.
 */
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve, dirname, join } from "node:path";
import type { ImageManifest } from "../src/lib/schema.ts";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
const ARCHIVE = resolve(process.env.IMAGE_ARCHIVE ?? resolve(ROOT, "../image-archive"));
const BUCKET = process.env.R2_BUCKET ?? "comeback-archive-img";
const LOG = resolve(ARCHIVE, "r2-uploaded.txt");
const DRY = process.argv.includes("--dry");
const CHUNK = 1000; // requests per rate-limit window
const WINDOW_S = 305;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const manifest: ImageManifest = JSON.parse(readFileSync(resolve(ROOT, "src/data/images.json"), "utf8"));
const done = new Set(existsSync(LOG) ? readFileSync(LOG, "utf8").split("\n").filter(Boolean) : []);

const wanted = new Set<string>();
for (const e of Object.values(manifest)) for (const w of e.widths) for (const f of ["avif", "webp"]) wanted.add(`${e.hash}-${w}.${f}`);
const todo = [...wanted].filter((k) => !done.has(k)).sort();
const missing = todo.filter((k) => !existsSync(join(ARCHIVE, "derived", k)));
if (missing.length) throw new Error(`${missing.length} variants referenced but not on disk, run \`npm run images\` first (e.g. ${missing[0]})`);

console.log(`bucket ${BUCKET} · ${wanted.size.toLocaleString()} variants referenced · ${done.size.toLocaleString()} already uploaded · ${todo.length.toLocaleString()} to upload`);
if (DRY || !todo.length) process.exit(0);

const ENV_R2 = resolve(ROOT, ".env.r2");
if (existsSync(ENV_R2)) {
  await uploadS3(todo);
  process.exit(0);
}

async function uploadS3(keys: string[]) {
  const env = Object.fromEntries(
    readFileSync(ENV_R2, "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && l.includes("="))
      .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
  );
  for (const k of ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_ENDPOINT"]) if (!env[k]) throw new Error(`.env.r2 is missing ${k}`);
  const { S3Client, PutObjectCommand } = await import("@aws-sdk/client-s3");
  const s3 = new S3Client({
    region: "auto",
    endpoint: env.R2_ENDPOINT,
    credentials: { accessKeyId: env.R2_ACCESS_KEY_ID!, secretAccessKey: env.R2_SECRET_ACCESS_KEY! },
  });
  // AVIF first (see header)
  const ordered = [...keys.filter((k) => k.endsWith(".avif")), ...keys.filter((k) => k.endsWith(".webp"))];
  const POOL = 64;
  let next = 0, ok = 0, failed = 0, bytes = 0;
  const pending: string[] = [];
  const flush = () => { if (pending.length) appendFileSync(LOG, pending.splice(0).join("\n") + "\n"); };
  const t0 = performance.now();
  console.log(`s3 mode · ${ordered.length.toLocaleString()} objects · ${POOL} concurrent`);
  await Promise.all(
    Array.from({ length: POOL }, async () => {
      while (next < ordered.length) {
        const key = ordered[next++]!;
        const body = readFileSync(join(ARCHIVE, "derived", key));
        for (let attempt = 1; ; attempt++) {
          try {
            await s3.send(new PutObjectCommand({
              Bucket: BUCKET, Key: key, Body: body,
              ContentType: key.endsWith(".avif") ? "image/avif" : "image/webp",
              CacheControl: "public, max-age=31536000, immutable",
            }));
            ok++; bytes += body.length; pending.push(key);
            break;
          } catch (e) {
            if (attempt >= 4) { failed++; console.log(`  ! ${key} ${(e as Error).name}`); break; }
            await sleep(500 * 2 ** attempt);
          }
        }
        if ((ok + failed) % 1000 === 0) {
          flush();
          const s = (performance.now() - t0) / 1000;
          console.log(`  ${ok + failed}/${ordered.length}  ${(bytes / 1e6).toFixed(0)} MB  ${s.toFixed(0)}s  ${((ok + failed) / s).toFixed(0)}/s`);
        }
      }
    }),
  );
  flush();
  console.log(`done · ${ok.toLocaleString()} uploaded · ${failed} failed · ${((performance.now() - t0) / 1000).toFixed(0)}s`);
  if (failed) process.exitCode = 1;
}

const tmp = mkdtempSync(join(tmpdir(), "r2-"));
for (const [fmt, type] of [["avif", "image/avif"], ["webp", "image/webp"]] as const) {
  const keys = todo.filter((k) => k.endsWith(`.${fmt}`));
  // chunk so a failure mid-way loses at most one chunk of progress
  for (let i = 0; i < keys.length; i += CHUNK) {
    const chunk = keys.slice(i, i + CHUNK);
    const started = Date.now();
    const list = join(tmp, `${fmt}-${i}.json`);
    writeFileSync(list, JSON.stringify(chunk.map((k) => ({ key: k, file: join(ARCHIVE, "derived", k) }))));
    console.log(`→ ${fmt} ${i + 1}–${i + chunk.length} of ${keys.length}`);
    for (let attempt = 1; ; attempt++) {
      try {
        execFileSync(
          "npx",
          ["wrangler", "r2", "bulk", "put", BUCKET, "--remote", "-f", list, "--ct", type, "--cc", "public, max-age=31536000, immutable", "--concurrency", "6"],
          { stdio: ["ignore", "ignore", "pipe"], cwd: ROOT },
        );
        break;
      } catch (e) {
        if (attempt >= 5) throw e;
        console.log(`  rate-limited or failed (attempt ${attempt}), waiting ${WINDOW_S}s`);
        await sleep(WINDOW_S * 1000);
      }
    }
    appendFileSync(LOG, chunk.join("\n") + "\n");
    const wait = WINDOW_S * 1000 - (Date.now() - started);
    if (i + CHUNK < keys.length && wait > 0) await sleep(wait);
  }
}
console.log("done");
