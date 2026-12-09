/**
 * Catalog export reader. The export is an RSS-style XML file: one <item> per post,
 * with namespaced fields (`wp:*` element names are part of the export format) and
 * key/value postmeta.
 *
 * The 73 MB export fits comfortably in memory; splitting on <item> and running
 * targeted regexes avoids a full DOM parse.
 */
import { decodeEntities } from "./text.ts";
import { phpUnserialize } from "./php.ts";

export interface RawItem {
  id: number;
  type: string;
  status: string;
  slug: string;
  title: string;
  content: string;
  dateGmt: string;
  attachmentUrl?: string;
  meta: Map<string, string[]>;
  terms: { domain: string; name: string }[];
}

const cdata = (s: string | undefined) => (s ?? "").replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1");
const tag = (item: string, name: string) => {
  const m = item.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? cdata(m[1]!.trim()) : "";
};

export function* readItems(xml: string): Generator<RawItem> {
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1]!;
    const meta = new Map<string, string[]>();
    for (const pm of it.matchAll(
      /<wp:postmeta>\s*<wp:meta_key>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/wp:meta_key>\s*<wp:meta_value>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/wp:meta_value>\s*<\/wp:postmeta>/g,
    )) {
      const list = meta.get(pm[1]!) ?? [];
      list.push(pm[2]!);
      meta.set(pm[1]!, list);
    }
    const terms = [...it.matchAll(/<category domain="([^"]+)"[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/category>/g)].map(
      (c) => ({ domain: c[1]!, name: decodeEntities(c[2]!.trim()) }),
    );
    yield {
      id: Number(tag(it, "wp:post_id")),
      type: tag(it, "wp:post_type"),
      status: tag(it, "wp:status"),
      slug: tag(it, "wp:post_name"),
      title: decodeEntities(tag(it, "title")),
      content: tag(it, "content:encoded"),
      dateGmt: tag(it, "wp:post_date_gmt"),
      attachmentUrl: tag(it, "wp:attachment_url") || undefined,
      meta,
      terms,
    };
  }
}

export interface Attribute {
  name: string;
  values: string[];
}

/**
 * Product options from `_product_attributes` (PHP-serialized). Global `pa_*`
 * attributes store their values as taxonomy terms on the item instead.
 */
export function readAttributes(item: RawItem): Attribute[] {
  const raw = item.meta.get("_product_attributes")?.[0];
  if (!raw || raw === "a:0:{}") return [];
  let data;
  try {
    data = phpUnserialize(raw);
  } catch {
    return [];
  }
  if (!data || typeof data !== "object") return [];
  const out: Attribute[] = [];
  for (const [key, v] of Object.entries(data)) {
    if (!v || typeof v !== "object") continue;
    const isTaxonomy = String(v.is_taxonomy) === "1" || key.startsWith("pa_");
    let name = decodeEntities(String(v.name ?? key));
    let values: string[];
    if (isTaxonomy) {
      const slug = name.startsWith("pa_") ? name : key;
      values = [...new Set(item.terms.filter((t) => t.domain === slug).map((t) => t.name))];
      name = slug.replace(/^pa_/, "").split("-").pop()!.replace(/^\w/, (c) => c.toUpperCase());
    } else {
      values = String(v.value ?? "")
        .split("|")
        .map((s) => decodeEntities(s.trim()))
        .filter(Boolean);
    }
    values = [...new Set(values)]; // the source has typos like "NCT Dream | … | NCT Dream"
    if (name && values.length) out.push({ name, values });
  }
  return out;
}
