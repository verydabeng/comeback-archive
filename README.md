# Comeback Archive

A static catalog of ~3,400 K-pop releases and merchandise, and a playground for
**Astro** and web performance. Live at **https://archive.verydabeng.com**; the
design decisions and live measurements are on the [colophon](https://archive.verydabeng.com/colophon).

- **0 KB framework JS.** Pages are plain HTML, ~7 KB brotli median; 0.7 KB of JS runs per page (search box only).
- **$0 to run.** Assets-only Cloudflare Worker for HTML, R2 for ~32k pre-encoded image variants.
- **No runtime image service.** `sharp` encodes AVIF + WebP once at build, content-addressed and immutable.
- **Measured, not claimed.** `npm run budget` fails the build on any performance-budget breach.

## Pipeline

```
XML export ──► npm run catalog ──► src/data/catalog.json ─┐
                                                          ├─► npm run build ──► dist/ ──► Workers static assets
image archive ──► npm run images ──► src/data/images.json ┘
                         └──► derived/*.avif|webp ──► npm run upload-images ──► R2
```

| Command | What it does |
| --- | --- |
| `npm run catalog [export.xml]` | Parse, sanitise and schema-validate the export into `catalog.json` |
| `npm run images` | Encode AVIF/WebP variants + ThumbHash placeholders (incremental) |
| `npm run upload-images` | Push new variants to R2 (incremental; S3 fast path if `.env.r2` exists) |
| `npm test` | Pipeline unit tests (vitest) |
| `npm run dev` | Dev server; images served from the local archive |
| `npm run build` / `npm run budget` | Static build / measure output against budgets |
| `npm run deploy` | build → budget → rebuild with fresh stats → budget → `wrangler deploy` |

## Local setup

Generated data (`src/data/*.json`) and source-specific settings are not committed.
Copy `.env.source.example` to `.env.source`, point it at your export, and set
`IMAGE_ARCHIVE` if the original images aren't in `../image-archive`.

Production URLs live in `.env.production` (public values only).
