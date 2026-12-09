/**
 * Measured pipeline stats, merged section-by-section into src/data/pipeline-stats.json.
 * The colophon renders only numbers from here and budget.json, never typed-in claims.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";

const FILE = resolve(dirname(new URL(import.meta.url).pathname), "../../src/data/pipeline-stats.json");

export function writeStats(section: string, data: Record<string, unknown>) {
  const all = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
  all[section] = { ...data, measuredAt: new Date().toISOString() };
  writeFileSync(FILE, JSON.stringify(all, null, 2) + "\n");
}
