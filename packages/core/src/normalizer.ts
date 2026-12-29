/**
 * Thai-safe selective Unicode normalizer.
 *
 * Converts Mathematical Alphanumeric Symbols (U+1D400–U+1D7FF), Letterlike
 * holes, fullwidth ASCII (U+FF01–U+FF5E), fancy dashes, smart quotes, fancy
 * arrows, and exotic whitespace to standard ASCII WITHOUT calling NFKC so
 * composed Thai SARA AM (ำ, U+0E33) and all Thai characters remain untouched.
 */

export interface NormalizedTextResult {
  raw: string;
  normalized: string;
  /** Maps each normalized UTF-16 code unit index -> raw start UTF-16 index. */
  normToRawStart: number[];
  /** Maps each normalized UTF-16 code unit index -> raw end UTF-16 index (exclusive). */
  normToRawEnd: number[];
  /** Slices the exact original raw substring corresponding to a normalized span. */
  sliceRaw(normStart: number, normEnd: number): string;
}

const LETTERLIKE_MAP = new Map<number, string>([
  [0x2102, 'C'], // ℂ
  [0x210a, 'g'], // ℊ
  [0x210b, 'H'], // ℋ
  [0x210c, 'H'], // ℌ
  [0x210d, 'H'], // ℍ
  [0x210e, 'h'], // ℎ
  [0x210f, 'h'], // ℏ
  [0x2110, 'I'], // ℐ
  [0x2111, 'I'], // ℑ
  [0x2112, 'L'], // ℒ
  [0x2113, 'l'], // ℓ
  [0x2115, 'N'], // ℕ
  [0x2119, 'P'], // ℙ
  [0x211a, 'Q'], // ℚ
  [0x211b, 'R'], // ℛ
  [0x211c, 'R'], // ℜ
  [0x211d, 'R'], // ℝ
  [0x2124, 'Z'], // ℤ
  [0x2128, 'Z'], // ℨ
  [0x212c, 'B'], // ℬ
  [0x212d, 'C'], // ℭ
  [0x212f, 'e'], // ℯ
  [0x2130, 'E'], // ℰ
  [0x2131, 'F'], // ℱ
  [0x2133, 'M'], // ℳ
  [0x2134, 'o'], // ℴ
]);

const DASH_CODE_POINTS = new Set<number>([
  0x2010, // hyphen
  0x2011, // non-breaking hyphen
  0x2012, // figure dash
  0x2013, // en dash
  0x2014, // em dash (—> becomes ->)
  0x2015, // horizontal bar
  0x2212, // minus sign
  0x2043, // hyphen bullet
  0xfe63, // small hyphen-minus
  0xff0d, // fullwidth hyphen-minus
]);

const DOUBLE_QUOTE_CODE_POINTS = new Set<number>([
  0x201c, // “
  0x201d, // ”
  0x201e, // „
  0x201f, // ‟
  0x00ab, // «
  0x00bb, // »
  0x301d, // 〝
  0x301e, // 〞
]);

const SINGLE_QUOTE_CODE_POINTS = new Set<number>([
  0x2018, // ‘
  0x2019, // ’
  0x201a, // ‚
  0x201b, // ‛
  0x2032, // ′
]);

const ARROW_CODE_POINTS = new Set<number>([
  0x2192, // →
  0x21d2, // ⇒
  0x21fe, // ⇾
  0x2794, // ➔
  0x279c, // ➜
  0x279d, // ➝
  0x279e, // ➞
  0x27a1, // ➡
  0x27f6, // ⟶
  0x27f9, // ⟹
  0x2933, // ⤳
  0x2b95, // ⮕
]);

const EXOTIC_SPACE_CODE_POINTS = new Set<number>([
  0x00a0, // NBSP
  0x1680,
  0x202f, // narrow NBSP
  0x205f, // medium mathematical space
  0x3000, // ideographic space
]);

const ZERO_WIDTH_REMOVE = new Set<number>([
  0x200b, // ZWSP
  0x200c, // ZWNJ
  0x2060, // word joiner
  0xfeff, // BOM
]);

function mapMathAlphanumeric(cp: number): string | null {
  // Letters A-Z / a-z across 13 mathematical styles (U+1D400..U+1D6A3)
  if (cp >= 0x1d400 && cp <= 0x1d6a3) {
    const offset = cp - 0x1d400;
    const withinCase = offset % 52;
    if (withinCase < 26) {
      return String.fromCharCode(0x41 + withinCase);
    }
    return String.fromCharCode(0x61 + (withinCase - 26));
  }

  // Digits 0-9 across 5 mathematical styles (U+1D7CE..U+1D7FF)
  if (cp >= 0x1d7ce && cp <= 0x1d7ff) {
    const digit = (cp - 0x1d7ce) % 10;
    return String.fromCharCode(0x30 + digit);
  }

  return LETTERLIKE_MAP.get(cp) ?? null;
}

function normalizeCodePoint(cp: number, original: string): string {
  // Preserve entire Thai block (U+0E00–U+0E7F) verbatim, including SARA AM (U+0E33)
  if (cp >= 0x0e00 && cp <= 0x0e7f) {
    return original;
  }

  if (ZERO_WIDTH_REMOVE.has(cp)) {
    return '';
  }

  // Mathematical alphanumeric symbols & Letterlike holes
  const mathMapped = mapMathAlphanumeric(cp);
  if (mathMapped !== null) {
    return mathMapped;
  }

  // Fullwidth ASCII variants (U+FF01–U+FF5E -> U+0021–U+007E)
  if (cp >= 0xff01 && cp <= 0xff5e) {
    return String.fromCharCode(cp - 0xfee0);
  }

  // Fullwidth punctuation extras
  if (cp === 0xff0e) return '.';

  // Small form punctuation (colon, comma, semicolon, etc.)
  if (cp === 0xfe55) return ':';
  if (cp === 0xfe52) return '.';

  // Fancy spaces (including U+2000–U+200A)
  if (EXOTIC_SPACE_CODE_POINTS.has(cp) || (cp >= 0x2000 && cp <= 0x200a)) {
    return ' ';
  }

  // Fancy dashes -> ASCII hyphen-minus
  if (DASH_CODE_POINTS.has(cp)) {
    return '-';
  }

  // Smart quotes -> ASCII quotes
  if (DOUBLE_QUOTE_CODE_POINTS.has(cp)) {
    return '"';
  }
  if (SINGLE_QUOTE_CODE_POINTS.has(cp)) {
    return "'";
  }

  // Arrows -> ASCII '->'
  if (ARROW_CODE_POINTS.has(cp)) {
    return '->';
  }

  return original;
}

/**
 * Normalizes stylized Unicode text to ASCII where appropriate while preserving
 * exact Thai characters (especially U+0E33 SARA AM) and maintaining UTF-16 span
 * mappings back to the original raw caption.
 */
export function normalizeThaiSafe(raw: string): NormalizedTextResult {
  const outParts: string[] = [];
  const normToRawStart: number[] = [];
  const normToRawEnd: number[] = [];

  let rawIdx = 0;
  while (rawIdx < raw.length) {
    const cp = raw.codePointAt(rawIdx)!;
    const rawStep = cp > 0xffff ? 2 : 1;
    const rawEnd = rawIdx + rawStep;
    const rawChar = raw.slice(rawIdx, rawEnd);
    const mapped = normalizeCodePoint(cp, rawChar);

    if (mapped.length > 0) {
      outParts.push(mapped);
      for (let j = 0; j < mapped.length; j += 1) {
        normToRawStart.push(rawIdx);
        normToRawEnd.push(rawEnd);
      }
    }

    rawIdx = rawEnd;
  }

  const normalized = outParts.join('');

  return {
    raw,
    normalized,
    normToRawStart,
    normToRawEnd,
    sliceRaw(normStart: number, normEnd: number): string {
      if (normalized.length === 0 || normEnd <= normStart) {
        return '';
      }
      const clampedStart = Math.max(0, Math.min(normStart, normToRawStart.length - 1));
      const clampedEnd = Math.max(clampedStart, Math.min(normEnd - 1, normToRawEnd.length - 1));
      return raw.slice(normToRawStart[clampedStart], normToRawEnd[clampedEnd]);
    },
  };
}

/** Returns true if the text contains decomposed Thai SARA AM (U+0E4D + U+0E32). */
export function hasDecomposedSaraAm(text: string): boolean {
  return text.includes('\u0E4D\u0E32');
}
