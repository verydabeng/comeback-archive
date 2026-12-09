/**
 * Minimal PHP `unserialize()` for serialized product metadata.
 *
 * PHP string lengths are counted in BYTES, not characters, so we walk a UTF-8
 * Buffer rather than a JS string — a naive string-index parser breaks on the
 * first Korean or emoji attribute value.
 *
 * Supports the subset the export uses: a (array), s (string), i (int),
 * d (float), b (bool), N (null).
 */
export type PhpValue = string | number | boolean | null | { [k: string]: PhpValue };

export function phpUnserialize(input: string): PhpValue {
  const buf = Buffer.from(input, "utf8");
  let pos = 0;

  const expect = (ch: string) => {
    if (buf[pos] !== ch.charCodeAt(0)) {
      throw new Error(`php: expected '${ch}' at byte ${pos}, got '${String.fromCharCode(buf[pos] ?? 0)}'`);
    }
    pos++;
  };
  const readUntil = (ch: string) => {
    const end = buf.indexOf(ch.charCodeAt(0), pos);
    if (end < 0) throw new Error(`php: missing '${ch}' after byte ${pos}`);
    const s = buf.toString("utf8", pos, end);
    pos = end + 1;
    return s;
  };

  const parse = (): PhpValue => {
    const type = String.fromCharCode(buf[pos]!);
    pos++;
    switch (type) {
      case "N":
        expect(";");
        return null;
      case "b":
        expect(":");
        return readUntil(";") === "1";
      case "i":
      case "d":
        expect(":");
        return Number(readUntil(";"));
      case "s": {
        expect(":");
        const len = Number(readUntil(":"));
        expect('"');
        const s = buf.toString("utf8", pos, pos + len);
        pos += len;
        expect('"');
        expect(";");
        return s;
      }
      case "a": {
        expect(":");
        const n = Number(readUntil(":"));
        expect("{");
        const out: { [k: string]: PhpValue } = {};
        for (let i = 0; i < n; i++) {
          const k = parse();
          out[String(k)] = parse();
        }
        expect("}");
        return out;
      }
      default:
        throw new Error(`php: unsupported type '${type}' at byte ${pos - 1}`);
    }
  };

  return parse();
}
