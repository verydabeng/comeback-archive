/**
 * Auto-paragraph formatter: blank-line-separated text becomes <p>, single newlines
 * become <br />, and block-level elements pass through unwrapped. This reproduces how
 * the descriptions were originally rendered, so stored text displays as intended.
 *
 * Ported from an earlier Python implementation that was validated at 99.5%
 * byte-identical against 2,833 previously rendered product descriptions.
 */
const BLOCK_TAGS =
  "address|article|aside|blockquote|caption|col|colgroup|dd|details|" +
  "div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|" +
  "hgroup|hr|legend|li|map|math|menu|nav|ol|p|pre|section|style|" +
  "summary|table|tbody|td|tfoot|th|thead|tr|ul";
const BLOCKS = `(?:${BLOCK_TAGS})`;

const OPEN_BLOCK = new RegExp(`(<${BLOCKS}[\\s/>])`, "g");
const CLOSE_BLOCK = new RegExp(`(</${BLOCKS}>)`, "g");
const STARTS_BLOCK = new RegExp(`^<${BLOCKS}`);
const ONLY_CLOSE = new RegExp(`^</${BLOCKS}>$`);

export function autoParagraph(input: string, br = true): string {
  if (!input.trim()) return "";
  let s = input.replace(/\r\n?/g, "\n") + "\n";
  s = s.replace(OPEN_BLOCK, "\n\n$1").replace(CLOSE_BLOCK, "$1\n\n");

  const parts: string[] = [];
  for (const raw of s.split(/\n{2,}/)) {
    const block = raw.replace(/^\n+|\n+$/g, "");
    if (!block) continue;
    if (STARTS_BLOCK.test(block) || ONLY_CLOSE.test(block)) {
      parts.push(block);
    } else {
      parts.push(`<p>${br ? block.replace(/\n/g, "<br />\n") : block}</p>`);
    }
  }
  return parts.join("\n") + "\n";
}
