import { products } from "../lib/catalog.ts";

const norm = (s: string) =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** [slug, title, artist, kind, haystack] — haystack pre-normalised so the worker does no per-row prep. */
export function GET() {
  const rows = products.map((p) => [p.slug, p.title, p.artist?.name ?? "", p.kind, norm(`${p.artist?.name ?? ""} ${p.title} ${p.kind}`)]);
  return new Response(JSON.stringify(rows), { headers: { "Content-Type": "application/json" } });
}
