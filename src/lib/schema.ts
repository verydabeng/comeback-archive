/**
 * The catalog contract. `npm run catalog` validates every product against this
 * before writing, so malformed source data fails the build instead of shipping
 * a broken page. Shared by the pipeline (Node) and the site (Astro).
 */
import { z } from "zod";

export const ImageKey = z.string().regex(/^(a:\d+|i:[0-9a-f]{16})$/);

export const Product = z.object({
  id: z.number().int().positive(),
  slug: z.string().regex(/^[a-z0-9_]+(?:-[a-z0-9_]+)*$/),
  title: z.string().min(1).max(300),
  artist: z
    .object({
      name: z.string().min(1),
      slug: z.string().min(1),
      /** set for soloists / sub-units: "BTS JIN" → { name: "BTS", slug: "bts" } */
      group: z.object({ name: z.string(), slug: z.string() }).optional(),
    })
    .nullable(),
  kind: z.string(),
  tags: z.array(z.string()),
  categories: z.array(z.string()),
  /** SGD. null = no price stored at the source (typically sold-out items). */
  price: z.object({ min: z.number().nonnegative(), max: z.number().nonnegative() }).nullable(),
  inStock: z.boolean(),
  options: z.array(z.object({ name: z.string(), values: z.array(z.string()) })),
  release: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  listed: z.iso.datetime(),
  images: z.array(ImageKey),
  html: z.string(),
  bodyImages: z.array(ImageKey),
});
export type Product = z.infer<typeof Product>;

export const Catalog = z.object({
  source: z.object({ file: z.string(), sha256: z.string(), exportedAt: z.string() }),
  builtAt: z.string(),
  products: z.array(Product),
});
export type Catalog = z.infer<typeof Catalog>;

export const ImageEntry = z.object({
  /** content hash of the original bytes; variant URL = `${base}/${hash}-${w}.${fmt}` */
  hash: z.string(),
  w: z.number().int(),
  h: z.number().int(),
  widths: z.array(z.number().int()),
  /** base64 ThumbHash, ~25 bytes — inlined as an instant blurred placeholder */
  thumb: z.string().optional(),
  bytes: z.number().int(),
  /** total bytes of all variants of this image */
  outBytes: z.number().int().optional(),
});
export type ImageEntry = z.infer<typeof ImageEntry>;
export const ImageManifest = z.record(ImageKey, ImageEntry);
export type ImageManifest = z.infer<typeof ImageManifest>;
