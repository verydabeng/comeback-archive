/** `astro build`, timed. The duration lands in pipeline-stats.json for the colophon. */
import { spawnSync } from "node:child_process";
import { writeStats } from "./lib/stats.ts";

const t0 = performance.now();
const r = spawnSync("npx", ["astro", "build"], { stdio: "inherit" });
if (r.status !== 0) process.exit(r.status ?? 1);
writeStats("build", { ms: Math.round(performance.now() - t0) });
