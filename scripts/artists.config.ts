/**
 * Curated artist identity rules. Automatic rules in build-catalog.ts handle the
 * bulk (casing, "(Real Name)" suffixes, member-only names, group → member links);
 * this file holds only what a rule can't know. Keys are matched case-insensitively.
 */

/** Same act, different spelling or a rename. `from` → canonical display name. */
export const ALIASES: Record<string, string> = {
  "(G)I-DLE": "I-DLE", // renamed to i-dle in 2025; store used both
  "(G)I-DLE YUQI": "I-DLE YUQI",
  "BIG NAUGTY": "BIG Naughty", // typo
  "DICON X D’FESTA THE ORIGIN (1ST LINE UP": "DICON × D’FESTA", // multi-artist exhibition, not an act
  "DICON X D’FESTA THE ORIGIN (2ND LINE UP": "DICON × D’FESTA",
};

/** Look related by name, are different acts. Never merge or link these pairs. */
export const DISTINCT: [string, string][] = [
  ["ONEWE", "Onew"],
  ["Yoona", "LOONA"],
  ["Yerin", "YERIN BAEK"], // GFriend's Yerin vs. soloist Baek Yerin
  ["DPR", "DPR Cream"], // DPR is a collective; Cream is a separate solo act
];
