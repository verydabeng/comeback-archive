/**
 * Performance budget gate. Measures the real build output and exits non-zero on
 * any breach, so a regression fails CI instead of shipping.
 *
 *   npm run build && npm run budget
 *
 * Also writes src/data/budget.json, which the colophon renders ("measured on the
 * previous build"), so the numbers on the page are measured, not claimed.
 */
import { readdirSync, readFileSync, statSync, lstatSync, writeFileSync } from "node:fs";
import { gzipSync, brotliCompressSync, constants } from "node:zlib";
import { resolve, relative, dirname, extname } from "node:path";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
const DIST = resolve(ROOT, "dist");

const BUDGET = {
  htmlBrotliMaxKB: 30, // any single page, brotli (what Cloudflare serves to modern browsers)
  jsPerPageMaxKB: 3, // JS executed on every page, brotli
  fileCountMax: 20_000, // Workers static assets, free plan
  searchIndexMaxKB: 150, // lazy-loaded on first search focus, brotli
};

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = resolve(d, f);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) return []; // dist/img → image archive (local preview only, never deployed)
    return st.isDirectory() ? walk(p) : [p];
  });

const br = (b: Buffer) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const files = walk(DIST);
const html = files.filter((f) => f.endsWith(".html"));
const sizes = html.map((f) => {
  const b = readFileSync(f);
  return { f: relative(DIST, f), raw: b.length, gz: gzipSync(b, { level: 9 }).length, br: br(b) };
}).sort((a, b) => b.br - a.br);

const scripts = files.filter((f) => extname(f) === ".js" && !f.endsWith("search-worker.js"));
// Astro inlines small module scripts into the HTML; count those too or the number lies.
const inlineJs = (readFileSync(resolve(DIST, "index.html"), "utf8").match(/<script type="module"[^>]*>([\s\S]*?)<\/script>/g) ?? []).join("");
const jsBr = scripts.reduce((n, f) => n + br(readFileSync(f)), 0) + (inlineJs ? br(Buffer.from(inlineJs)) : 0);
const worker = br(readFileSync(resolve(DIST, "search-worker.js")));
const index = br(readFileSync(resolve(DIST, "search-index.json")));
const pct = (q: number) => sizes[Math.floor((1 - q) * (sizes.length - 1))]!.br;

const result = {
  measuredAt: new Date().toISOString(),
  files: files.length,
  pages: html.length,
  distBytes: files.reduce((n, f) => n + statSync(f).size, 0),
  html: { medianBr: pct(0.5), p95Br: pct(0.95), maxBr: sizes[0]!.br, maxPage: sizes[0]!.f },
  jsPerPageBr: jsBr,
  searchWorkerBr: worker,
  searchIndexBr: index,
  budget: BUDGET,
};
writeFileSync(resolve(ROOT, "src/data/budget.json"), JSON.stringify(result, null, 2));

const kb = (n: number) => (n / 1024).toFixed(1) + " KB";
const checks: [string, boolean, string][] = [
  [`largest page ≤ ${BUDGET.htmlBrotliMaxKB} KB br`, result.html.maxBr <= BUDGET.htmlBrotliMaxKB * 1024, `${kb(result.html.maxBr)} (${result.html.maxPage})`],
  [`JS per page ≤ ${BUDGET.jsPerPageMaxKB} KB br`, jsBr <= BUDGET.jsPerPageMaxKB * 1024, kb(jsBr)],
  [`files ≤ ${BUDGET.fileCountMax.toLocaleString()}`, files.length <= BUDGET.fileCountMax, files.length.toLocaleString()],
  [`search index ≤ ${BUDGET.searchIndexMaxKB} KB br`, index <= BUDGET.searchIndexMaxKB * 1024, kb(index)],
];
console.log(`pages ${html.length.toLocaleString()} · median ${kb(result.html.medianBr)} · p95 ${kb(result.html.p95Br)} · worker ${kb(worker)}`);
for (const [name, ok, got] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(28)} ${got}`);
console.log("top 3:", sizes.slice(0, 3).map((s) => `${s.f} ${kb(s.br)}`).join(" · "));
if (checks.some(([, ok]) => !ok)) process.exit(1);
