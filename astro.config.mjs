// @ts-check
import { defineConfig } from "astro/config";
import { createReadStream, existsSync } from "node:fs";
import { resolve } from "node:path";

const DERIVED = resolve(process.env.IMAGE_ARCHIVE ?? "../image-archive", "derived");

/**
 * In production, images live in R2 behind PUBLIC_IMG_BASE. Locally we serve the
 * same content-addressed files straight from the archive, so dev/preview exercise
 * exactly the URLs and bytes production will — without copying ~40k files into
 * dist/ (which would also blow the 20k static-asset limit on the free plan).
 */
function serveDerivedImages() {
  /** @param {any} server */
  const mount = (server) => {
    // must not return: Vite calls a function returned from configureServer as a post-hook
    server.middlewares.use("/img", (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
      const file = resolve(DERIVED, "." + decodeURIComponent(req.url.split("?")[0]));
      if (!file.startsWith(DERIVED) || !existsSync(file)) return next();
      res.setHeader("Content-Type", file.endsWith(".avif") ? "image/avif" : "image/webp");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      createReadStream(file).pipe(res);
    });
  };
  return {
    name: "serve-derived-images",
    configureServer: mount,
    configurePreviewServer: mount,
  };
}

export default defineConfig({
  site: process.env.SITE_URL ?? "https://archive.verydabeng.com",
  trailingSlash: "never",
  build: {
    format: "file", // /p/slug.html served at /p/slug — no redirect hop for the trailing slash
    inlineStylesheets: "always", // one small stylesheet → inline it, zero render-blocking requests
  },
  compressHTML: true,
  prefetch: false, // we use the native Speculation Rules API instead (no JS)
  vite: { plugins: [serveDerivedImages()] },
});
