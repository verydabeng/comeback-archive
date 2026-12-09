import { describe, it, expect } from "vitest";
import { phpUnserialize } from "../scripts/lib/php.ts";
import { autoParagraph } from "../scripts/lib/paragraphs.ts";
import { sanitize } from "../scripts/lib/sanitize.ts";
import { detectArtist, detectKind, parseRelease } from "../scripts/lib/classify.ts";
import { decodeEntities, productSlug, shortHash } from "../scripts/lib/text.ts";

describe("phpUnserialize", () => {
  it("counts string length in bytes, not chars (Korean values)", () => {
    const v = "버전 A | 버전 B";
    const s = `a:1:{s:7:"version";a:2:{s:4:"name";s:7:"Version";s:5:"value";s:${Buffer.byteLength(v)}:"${v}";}}`;
    expect(phpUnserialize(s)).toEqual({ version: { name: "Version", value: v } });
  });
  it("parses the real product-attribute shape", () => {
    const s =
      'a:1:{s:5:"group";a:6:{s:4:"name";s:5:"Group";s:5:"value";s:13:"TVXQ! | EXO  ";s:8:"position";i:0;s:10:"is_visible";i:1;s:12:"is_variation";i:1;s:11:"is_taxonomy";i:0;}}';
    expect(phpUnserialize(s)).toMatchObject({ group: { name: "Group", is_variation: 1, is_taxonomy: 0 } });
  });
  it("throws on garbage instead of returning partial data", () => {
    expect(() => phpUnserialize('a:1:{s:99:"short";}')).toThrow();
  });
});

describe("autoParagraph", () => {
  it("wraps paragraphs and converts single newlines", () => {
    expect(autoParagraph("a\nb\n\nc")).toBe("<p>a<br />\nb</p>\n<p>c</p>\n");
  });
  it("passes block elements through unwrapped", () => {
    expect(autoParagraph("<ul><li>x</li></ul>")).toBe("<ul>\n<li>x</li>\n</ul>\n");
    expect(autoParagraph("<ul><li>x</li></ul>")).not.toContain("<p><ul>");
  });
  it("returns empty for whitespace", () => expect(autoParagraph("  \n ")).toBe(""));
});

describe("sanitize", () => {
  const host = "shop.example";
  const up = `https://${host}/uploads/2026/12/a.png`;
  it("replaces source-hosted images with an archive key (sha1 of url)", () => {
    const r = sanitize(`<p><a href="${up}"><img class="x" src="${up}" width="10" alt="d"/></a></p>`, { sourceHost: host });
    expect(r.imageKeys).toEqual([`i:${shortHash(up)}`]);
    expect(r.html).toBe(`<p><img data-key="i:${shortHash(up)}" alt="d"></p>`);
  });
  it("drops scripts, styles, iframes and event handlers", () => {
    const r = sanitize(`<p onclick="x()" style="color:red">hi</p><script>alert(1)</script><iframe src="y"></iframe>`);
    expect(r.html).toBe("<p>hi</p>");
  });
  it("unwraps links back into the defunct store, keeps external links", () => {
    expect(sanitize(`<a href="https://www.shop.example/shop">shop</a>`, { sourceHost: host }).html).toBe("shop");
    expect(sanitize(`<a href="https://weverse.io/x">w</a>`).html).toBe(`<a href="https://weverse.io/x" rel="noopener nofollow">w</a>`);
  });
  it("drops http:// images (mixed content) but keeps https external ones lazily", () => {
    expect(sanitize(`<img src="http://x.kr/a.jpg">`).html).toBe("");
    expect(sanitize(`<img src="https://x.kr/a.jpg">`).html).toContain('loading="lazy"');
  });
});

describe("classify", () => {
  it("prefers the longest artist category that prefixes the title", () => {
    expect(detectArtist("NCT DREAM – Beatbox", ["NCT", "NCT Dream"])?.name).toBe("NCT Dream");
  });
  it("ignores release-cycle categories", () => {
    expect(detectArtist("XIKERS 2027 SEASON'S GREETINGS", ["2027 Season's Greetings"])).toBeNull();
  });
  it("falls back to the ARTIST – TITLE convention", () => {
    expect(detectArtist("XNGHAN - OXOL-ING OFFICIAL MD", [])?.name).toBe("XNGHAN");
  });
  it("maps tags to kinds, lightstick before merch", () => {
    expect(detectKind(["OFFICIAL LIGHTSTICK", "OFFICIAL MERCHANDISE"], "")).toBe("Lightstick");
    expect(detectKind([], "CORTIS X PORORO OFFICIAL MD")).toBe("Merch");
  });
  it("parses release dates with 2-digit years", () => {
    expect(parseRelease("Release: 1 Apr 27")).toBe("2027-04-01");
    expect(parseRelease("Release Date : 15 September 2025")).toBe("2025-09-15");
    expect(parseRelease("nothing")).toBeNull();
  });
});

describe("text", () => {
  it("decodes double-encoded entities", () => expect(decodeEntities("A &amp;#8211; B")).toBe("A – B"));
  it("maps percent-encoded slugs to stable ASCII", () => {
    expect(productSlug("le-sserafim-vr-concert%ef%bc%9ainvitation-official-md")).toBe(
      "le-sserafim-vr-concert-ef-bc-9ainvitation-official-md",
    );
    expect(productSlug("fromis_9-supersonic")).toBe("fromis_9-supersonic");
  });
});
