import { normalizeThaiSafe, type NormalizedTextResult } from './normalizer.js';
import type {
  ExtractOptions,
  ExtractionResult,
  OllamaFallbackOptions,
  RegexValidationResult,
  ShopRule,
} from './types.js';

const MAX_REGEX_LENGTH = 300;
const ALLOWED_REGEX_FLAGS = new Set(['i', 'm', 's', 'u']);
const DEFAULT_OLLAMA_CONFIDENCE_THRESHOLD = 0.6;
const DEFAULT_OLLAMA_TIMEOUT_MS = 2500;

/**
 * Validates user-supplied regex patterns for syntax, allowed flags, and common
 * catastrophic-backtracking (ReDoS) constructs.
 */
export function validateRegexRule(pattern: string, flags?: string | null): RegexValidationResult {
  if (!pattern || pattern.trim().length === 0) {
    return { valid: false, error: 'Regex pattern cannot be empty' };
  }

  if (pattern.length > MAX_REGEX_LENGTH) {
    return {
      valid: false,
      error: `Regex pattern exceeds maximum length (${MAX_REGEX_LENGTH} characters)`,
    };
  }

  const normalizedFlags = sanitizeFlags(flags, true);
  if (normalizedFlags.error) {
    return { valid: false, error: normalizedFlags.error };
  }

  // Reject nested quantifiers / exponential backtracking shapes:
  // e.g. (a+)+, (a*)*, (a+)*, (.*){2,}, (a|aa)+, ([^x]+)+
  const nestedQuantifierPatterns: Array<{ re: RegExp; reason: string }> = [
    {
      re: /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\s*\d+\s*,)/,
      reason: 'Nested quantifiers detected (potential catastrophic backtracking)',
    },
    {
      re: /\((?:[^()\\]|\\.)*\|\s*(?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\s*[2-9]|\{\s*\d{2,})/,
      reason: 'Repeated alternation group detected (potential catastrophic backtracking)',
    },
    {
      re: /\{\s*(\d{3,})\s*(?:,\s*(\d*))?\s*\}/,
      reason: 'Quantifier repetition count is too large',
    },
    {
      re: /\(\?\<[=!]/,
      reason: 'Lookbehind assertions are not allowed in custom rules',
    },
  ];

  for (const check of nestedQuantifierPatterns) {
    if (check.re.test(pattern)) {
      return { valid: false, error: check.reason };
    }
  }

  try {
    // Also detect unescaped backreference with quantifier like (a+)\1+
    if (/\\[1-9]\s*[+*]/.test(pattern)) {
      return { valid: false, error: 'Quantified backreferences are not allowed' };
    }
    new RegExp(pattern, normalizedFlags.flags);
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid regular expression',
    };
  }

  return { valid: true };
}

function sanitizeFlags(
  flags?: string | null,
  strict = false,
): { flags: string; error?: string } {
  const seen = new Set<string>(['u']);
  const input = (flags ?? '').trim();

  for (const ch of input) {
    if (ch === 'g' || ch === 'y') {
      if (strict) {
        return { flags: '', error: `Regex flag "${ch}" is not allowed (use i, m, s, u)` };
      }
      continue;
    }
    if (!ALLOWED_REGEX_FLAGS.has(ch)) {
      if (strict) {
        return { flags: '', error: `Unsupported regex flag "${ch}" (allowed: i, m, s, u)` };
      }
      continue;
    }
    seen.add(ch);
  }

  return { flags: Array.from(seen).join('') };
}

const SOLD_PATTERNS: RegExp[] = [
  /(?:price|ราคา)\s*[:\-]?\s*sold\b/i,
  /\bsold\s*(?:\.\s*-|out)?\b/i,
  /(?:ปิดจอง|หมดแล้ว|เต็มแล้ว|ขายแล้ว|ปิดรับออเดอร์|ปิดรับแล้ว|จบการขาย)/i,
];

export function detectSold(normalized: string): boolean {
  return SOLD_PATTERNS.some((re) => re.test(normalized));
}

export function parsePriceThb(normalized: string): number | null {
  // Check labeled price first: Price : 890.- / ราคา 1,250 บาท
  const labeled = normalized.match(
    /(?:price|ราคา)\s*[:\-]?\s*(?:฿|thb\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d)/i,
  );
  if (labeled) {
    const num = Number(`${labeled[1].replace(/,/g, '')}${labeled[2] ? `.${labeled[2]}` : ''}`);
    if (Number.isFinite(num) && num > 0) return num;
  }

  // Currency symbol prefix: ฿590 / THB 1,250
  const symbolPrefix = normalized.match(
    /(?:฿|thb)\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d)/i,
  );
  if (symbolPrefix) {
    const num = Number(
      `${symbolPrefix[1].replace(/,/g, '')}${symbolPrefix[2] ? `.${symbolPrefix[2]}` : ''}`,
    );
    if (Number.isFinite(num) && num > 0) return num;
  }

  // Suffix currency: 890 บาท / 890 baht / 890.-
  const suffix = normalized.match(
    /(?<![\d/])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(?:บาท|baht|\.-)(?!\w)/i,
  );
  if (suffix) {
    const num = Number(`${suffix[1].replace(/,/g, '')}${suffix[2] ? `.${suffix[2]}` : ''}`);
    if (Number.isFinite(num) && num > 0) return num;
  }

  return null;
}

const NON_DROP_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /\bnext\s+drop\b/i,
    reason: 'Teaser post announcing a future drop schedule',
  },
  {
    re: /\bcoming\s+soon\b|\bstay\s+tuned\b|\bsneak\s+peek\b|\bsee\s+you\s+(?:at|on|soon|tomorrow)\b/i,
    reason: 'Teaser or preview announcement',
  },
  {
    re: /\b(?:delay|delayed|postponed|rescheduled)\b/i,
    reason: 'Delay or schedule change notice',
  },
  {
    re: /(?:ขอเลื่อน|เลื่อนเวลา|แจ้งเลื่อน|เลื่อนเปิดจอง|เลื่อนรอบ|เปิดจองพรุ่งนี้|เปิดจองวันที่)/,
    reason: 'Thai delay or upcoming drop announcement',
  },
  {
    re: /(?:เจอกัน(?:พรุ่งนี้|คืนนี้|เย็นนี้|วันที่|เวลา)|พบกัน(?:พรุ่งนี้|คืนนี้|เย็นนี้|วันที่|เวลา)|ประกาศ(?:จากทางร้าน|สำคัญ)?)/,
    reason: 'Announcement or schedule reminder post',
  },
  {
    re: /(?:ขอบคุณทุกออเดอร์|ขอบคุณที่อุดหนุน|thank\s+you\s+(?:all|so\s+much|for))/i,
    reason: 'Thank-you or post-drop recap',
  },
  {
    re: /\b(?:drop\s+schedule|preview\s+post|reminder)\b/i,
    reason: 'Schedule reminder or preview post',
  },
];

function detectNonDropReason(normalized: string): string | null {
  for (const item of NON_DROP_PATTERNS) {
    if (item.re.test(normalized)) {
      return item.reason;
    }
  }
  return null;
}

const RESERVED_NON_CODE_WORDS = new Set([
  'cf',
  'f',
  'cc',
  'no',
  'sold',
  'out',
  'price',
  'size',
  'dim',
  'dimension',
  'dimensions',
  'shipping',
  'ship',
  'ems',
  'reg',
  'flash',
  'kerry',
  'free',
  'dm',
  'line',
  'link',
  'bio',
  'thb',
  'baht',
  'drop',
  'next',
  'soon',
  'pm',
  'am',
  'item',
  'lot',
  'บาท',
  'ราคา',
  'ขนาด',
  'ค่าส่ง',
  'ส่งฟรี',
  'จัดส่ง',
  'พร้อมส่ง',
  'รวมส่ง',
  'ปิดจอง',
  'หมดแล้ว',
  'เต็มแล้ว',
  'ขายแล้ว',
]);

// Matches Unicode emoji / pictographs / variation selectors / skin tones / ZWJ
const DECORATIVE_EDGE_RE =
  /[\s\uFE0E\uFE0F\u200D\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Symbol}•·~*_+=|\\/<>.,;!?:\-—–]+/gu;

const LEADING_EMOTICON_RE =
  /^(?:(?:\s+|[\uFE0E\uFE0F\u200D]|[\p{Extended_Pictographic}\p{Emoji_Presentation}])+|(?:#\.|@\.|#|@)|(?:\([^()\n]{1,14}\)[っづงว]*)|(?:[:;>^=][\-_oO°•ω3D()]+)|(?:[•·~*_+=|\\/<>.,;!?:\-—–]+))+/gu;

const TRAILING_DECORATION_RE =
  /(?:(?:\s+|[\uFE0E\uFE0F\u200D]|[\p{Extended_Pictographic}\p{Emoji_Presentation}])+|(?:\([^()\n]{1,14}\)[っづ]*)|(?:[•·~*_+=|\\/<>.,;!?:\-—–"'”’」』】》\]]+))+$/gu;

const WRAPPED_QUOTE_RE = /^(?:"([^"\n]+)"|'([^'\n]+)'|「([^「」\n]+)」|『([^『』\n]+)』|\[([^\[\]\n]+)\]|《([^《》\n]+)》)/u;

/**
 * Strips decorative leading wrappers (emojis, kaomoji, `#.`, `@.`, arrows,
 * quotes) and trailing wrappers from a raw candidate segment, returning the
 * trimmed raw code and its character offset bounds inside the candidate.
 */
function extractCleanToken(rawCandidate: string): string | null {
  let text = rawCandidate.trim();
  if (!text) return null;

  // Strip leading non-quote decorative symbols/emojis/kaomoji/markers
  text = text.replace(LEADING_EMOTICON_RE, '').trim();
  if (!text) return null;

  // If now wrapped in quotes/brackets (e.g. "เดซี่ "), take inner quoted text
  const normalizedLead = text
    .replace(/^[\u201C\u201D\u00AB]/u, '"')
    .replace(/^[\u2018\u2019]/u, "'");
  const quoted = normalizedLead.match(WRAPPED_QUOTE_RE);
  if (quoted) {
    const inner = (quoted[1] ?? quoted[2] ?? quoted[3] ?? quoted[4] ?? quoted[5] ?? quoted[6] ?? '')
      .trim()
      .replace(TRAILING_DECORATION_RE, '')
      .trim();
    return isValidCodeToken(inner) ? inner : null;
  }

  // Stop at closing quote if the candidate was cut right inside a quote
  const closeQuoteIdx = text.search(/["'”’」』》]/u);
  if (closeQuoteIdx > 0) {
    text = text.slice(0, closeQuoteIdx);
  }

  // Strip trailing emojis, kaomoji, punctuation, spaces
  text = text.replace(TRAILING_DECORATION_RE, '').trim();

  // Strip unmatched leading quotes/brackets/markers
  text = text
    .replace(/^["'“”‘’「『《\[#.@•·~*:\-–—>→\s]+/u, '')
    .replace(/["'“”‘’」』》\]•·~*:\-–—\s]+$/u, '')
    .trim();

  // If trailing word includes an inline hashtag or handle, drop from there
  text = text.replace(/\s+[#@]\S+.*$/u, '').trim();

  // If multiple tokens remain separated by 2+ spaces or a pipe/slash, take the first meaningful chunk
  text = text.split(/\s{2,}|\s*\|\s*|\s*\/\s*/)[0].trim();

  // Final trailing cleanup in case splitting revealed punctuation/emoji
  text = text.replace(TRAILING_DECORATION_RE, '').trim();

  return isValidCodeToken(text) ? text : null;
}

function isValidCodeToken(token: string): boolean {
  if (!token || token.length === 0 || token.length > 40) return false;

  // Must contain at least one letter (Thai or Latin or other script)
  if (!/\p{L}/u.test(token)) return false;

  // Reject hashtags, URLs, mentions
  if (/^(?:https?:\/\/|www\.|@|#)/i.test(token)) return false;

  // Reject if stripped of decorations nothing remains
  const stripped = token.replace(DECORATIVE_EDGE_RE, '');
  if (!stripped) return false;

  // Reject boilerplate single words
  if (RESERVED_NON_CODE_WORDS.has(token.toLowerCase())) return false;

  // Reject pure price or dimension expressions
  if (/^\d+\s*(?:cm|mm|inch|in|ซม|นิ้ว|ml|มล|g|กรัม|kg|oz|บาท|\.-)$/i.test(token)) {
    return false;
  }

  // Reject Thai instructional filler phrases that are not reservation codes
  if (/(?:ด้านล่าง|ข้างล่าง|ใต้โพสต์|ใต้รูป|ในคอมเมนต์|ที่คอมเมนต์|ได้เลยค่ะ|ได้เลยนะคะ|ได้เลยครับ)/.test(token)) {
    return false;
  }

  // Reject suspiciously long prose (> 4 words)
  const words = token.split(/\s+/).filter(Boolean);
  if (words.length > 4) return false;

  return true;
}

function sliceCandidateFromNormMatch(
  norm: NormalizedTextResult,
  normStart: number,
  normEnd: number,
): { code: string; rawMatch: string } | null {
  const rawMatch = norm.sliceRaw(normStart, normEnd);
  const code = extractCleanToken(rawMatch);
  if (!code) return null;
  return { code, rawMatch };
}

function runCustomRules(
  norm: NormalizedTextResult,
  rules: ShopRule[],
): { code: string; matchedRule: string; rawMatch: string } | null {
  const active = [...rules]
    .filter((r) => r.enabled)
    .sort((a, b) => a.priority - b.priority);

  for (const rule of active) {
    if (rule.type === 'delimiter') {
      const startDelim = rule.pattern;
      if (!startDelim) continue;
      const startIdx = norm.normalized.indexOf(startDelim);
      if (startIdx === -1) continue;
      const contentStart = startIdx + startDelim.length;
      const lineEnd = norm.normalized.indexOf('\n', contentStart);
      const searchEnd = lineEnd === -1 ? norm.normalized.length : lineEnd;
      let contentEnd = searchEnd;

      if (rule.endDelimiter) {
        const endIdx = norm.normalized.indexOf(rule.endDelimiter, contentStart);
        if (endIdx !== -1 && endIdx <= searchEnd) {
          contentEnd = endIdx;
        }
      }

      const extracted = sliceCandidateFromNormMatch(norm, contentStart, contentEnd);
      if (extracted) {
        return {
          code: extracted.code,
          matchedRule: `custom:${rule.name}`,
          rawMatch: norm.sliceRaw(startIdx, contentEnd),
        };
      }
      continue;
    }

    // regex rule
    const validation = validateRegexRule(rule.pattern, rule.flags);
    if (!validation.valid) continue;

    const { flags } = sanitizeFlags(rule.flags, false);
    const re = new RegExp(rule.pattern, flags);
    const match = re.exec(norm.normalized);
    if (!match || match.index === undefined) continue;

    let normStart = match.index;
    let normEnd = match.index + match[0].length;

    if (match[1] !== undefined) {
      const groupOffset = match[0].indexOf(match[1]);
      if (groupOffset >= 0) {
        normStart = match.index + groupOffset;
        normEnd = normStart + match[1].length;
      }
    }

    const extracted = sliceCandidateFromNormMatch(norm, normStart, normEnd);
    if (extracted) {
      return {
        code: extracted.code,
        matchedRule: `custom:${rule.name}`,
        rawMatch: norm.sliceRaw(match.index, match.index + match[0].length),
      };
    }
  }

  return null;
}

interface BuiltinRule {
  name: string;
  re: RegExp;
  confidence: number;
  /** When true, ignore matches inside boilerplate lines like Price/Size/URLs. */
  rejectBoilerplateContext?: boolean;
}

const BUILTIN_RULES: BuiltinRule[] = [
  {
    name: 'thai_rahat_f',
    // รหัส F 🦋 #.ฟ้า  |  รหัสF: "มูน"  |  รหัส CF พิมพ์ ลาเต้
    re: /รหัส\s*(?:cf|f|จอง)(?:\s*พิมพ์(?:ว่า)?)?[\s:：\-]*([^\n]+)/iu,
    confidence: 0.98,
  },
  {
    name: 'thai_kham_jong',
    // คำจอง 🌼 @. "เดซี่ "  |  คำจอง: ชาไทย
    re: /คำ\s*(?:จอง|เอฟ|cf)[\s:：\-]*([^\n]+)/iu,
    confidence: 0.98,
  },
  {
    name: 'thai_rab_nong_pim',
    // 🐾 รับน้องพิมพ์ (^_^) เมี้ยวเมี้ยว  |  จองน้องพิมพ์ น้องหมี
    re: /(?:รับน้อง|จองน้อง|สนใจน้อง|รับ|จอง|เอฟ)\s*พิมพ์(?:คำ)?(?:ว่า[\s:：\-]*|[\s:：\-]+)([^\n]+)/iu,
    confidence: 0.97,
  },
  {
    name: 'thai_robnii_pim',
    // รอบนี้พิมพ์ว่า "น้ำตาล"  |  CF พิมพ์ mint  |  F พิมพ์ ฟ้า
    re: /(?:รอบนี้|สนใจ|cf|f)\s*พิมพ์(?:คำ)?(?:ว่า[\s:：\-]*|[\s:：\-]+)([^\n]+)/iu,
    confidence: 0.97,
  },
  {
    name: 'thai_pim_khamwa',
    // พิมพ์คำว่า ... / พิมพ์ว่า ...
    re: /พิมพ์(?:คำ)?ว่า[\s:：\-]*([^\n]+)/iu,
    confidence: 0.95,
  },
  {
    name: 'thai_rahat_generic',
    // รหัส: ฟ้า / รหัส จอง ละมุน
    re: /รหัส[\s:：\-]+([^\n]+)/iu,
    confidence: 0.93,
  },
  {
    name: 'thai_pim_generic',
    // พิมพ์: ดอกบัว / พิมพ์ "โมจิ" (avoid matching พิมพ์ผิด/พิมพ์ลาย)
    re: /(?<!ไม่)พิมพ์(?!ผิด|ลาย|ซ้ำ|ตก|เขียว)[\s:：\-]+([^\n]+)/iu,
    confidence: 0.9,
  },
  {
    name: 'english_cf_code',
    // CF code: "Sakura" / Reservation code: bloom / To claim, type "cloud"
    re: /(?:cf\s*code|reservation\s*code|comment\s*(?:code|word)|to\s*claim[^:\n]*?(?:comment|type)|claim\s*code)[\s:：\-]+([^\n]+)/iu,
    confidence: 0.95,
  },
  {
    name: 'arrow_marker',
    // (°_°)っ —> เดซี่ซี่ 🌷  (normalized em-dash arrow becomes ->)
    re: /->\s*([^\n]+)/u,
    confidence: 0.88,
    rejectBoilerplateContext: true,
  },
];

const BOILERPLATE_ARROW_PREFIX_RE =
  /(?:https?:|size|ขนาด|price|ราคา|shipping|ค่าส่ง|ส่งฟรี|ems|reg|dm|line|link|ig|no\.)/i;

function runBuiltinRules(
  norm: NormalizedTextResult,
): { code: string; matchedRule: string; confidence: number; rawMatch: string } | null {
  for (const rule of BUILTIN_RULES) {
    const flags = rule.re.flags.includes('g') ? rule.re.flags : `${rule.re.flags}g`;
    const re = new RegExp(rule.re.source, flags);
    let match: RegExpExecArray | null;

    while ((match = re.exec(norm.normalized)) !== null) {
      if (rule.rejectBoilerplateContext) {
        const lineStart = norm.normalized.lastIndexOf('\n', match.index) + 1;
        const prefix = norm.normalized.slice(lineStart, match.index);
        if (BOILERPLATE_ARROW_PREFIX_RE.test(prefix)) {
          continue;
        }
      }

      const captured = match[1];
      if (!captured) continue;
      const groupOffset = match[0].indexOf(captured);
      if (groupOffset < 0) continue;

      const normStart = match.index + groupOffset;
      const normEnd = normStart + captured.length;
      const extracted = sliceCandidateFromNormMatch(norm, normStart, normEnd);

      if (extracted) {
        return {
          code: extracted.code,
          matchedRule: rule.name,
          confidence: rule.confidence,
          rawMatch: norm.sliceRaw(match.index, match.index + match[0].length),
        };
      }

      // If this line had an explicit arrow/prefix followed only by newline/empty
      // decoration, check the very next non-empty line for multi-line code drop.
      if (
        (rule.name === 'thai_rahat_f' ||
          rule.name === 'thai_kham_jong' ||
          rule.name === 'thai_rab_nong_pim' ||
          rule.name === 'thai_robnii_pim' ||
          rule.name === 'arrow_marker') &&
        captured.trim().length < 20
      ) {
        const lineEnd = match.index + match[0].length;
        const nextLineInfo = findNextNonEmptyLine(norm.normalized, lineEnd);
        if (nextLineInfo && !isBoilerplateLine(nextLineInfo.text)) {
          const nextExtracted = sliceCandidateFromNormMatch(
            norm,
            nextLineInfo.start,
            nextLineInfo.end,
          );
          if (nextExtracted) {
            return {
              code: nextExtracted.code,
              matchedRule: `${rule.name}_multiline`,
              confidence: Math.max(0.82, rule.confidence - 0.05),
              rawMatch: norm.sliceRaw(match.index, nextLineInfo.end),
            };
          }
        }
      }
    }
  }

  return null;
}

function findNextNonEmptyLine(
  text: string,
  fromIndex: number,
): { start: number; end: number; text: string } | null {
  let cursor = text.indexOf('\n', fromIndex);
  if (cursor === -1) return null;
  cursor += 1;

  while (cursor < text.length) {
    const nextNl = text.indexOf('\n', cursor);
    const end = nextNl === -1 ? text.length : nextNl;
    const slice = text.slice(cursor, end);
    if (slice.trim().length > 0) {
      return { start: cursor, end, text: slice };
    }
    if (nextNl === -1) break;
    cursor = nextNl + 1;
  }

  return null;
}

const BOILERPLATE_LINE_RE: RegExp[] = [
  /^\s*(?:no\.?|item|lot|ชิ้นที่|รายการที่)\s*#?\s*\d+\b/i,
  /^\s*(?:price|ราคา)\b/i,
  /(?:^|\s)(?:฿\s*\d|thb\s*\d|\d[\d,]*\s*(?:บาท|baht|\.-))/i,
  /(?:w|h|d|l|กว้าง|สูง|ยาว|ลึก|ขนาด|ไซส์|ไซซ์|น้ำหนัก|ความจุ)\s*[:\-]?\s*\d/i,
  /\d+\s*(?:cm|mm|inch|in|ซม\.?|นิ้ว|ml|มล\.?|g|กรัม|kg|oz)\b/i,
  /(?:shipping|ค่าส่ง|ส่งฟรี|จัดส่ง|พร้อมส่ง|รวมส่ง|ems|reg|flash|kerry|j&t|ลทบ)/i,
  /(?:cf\s*no\s*cc|no\s*cc|no\s*cancel|ห้ามยกเลิก|cf\s*แล้วห้าม|โอนภายใน|ตัดยอด|สอบถาม|dm\b|add\s*line|line\s*@)/i,
  /^\s*(?:https?:\/\/|www\.|@[\w.]+|#[\wก-๙]+)/i,
  /^\s*(?:materials?|วัสดุ|เนื้อ|สี|color|details?|รายละเอียด)\s*[:\-]/i,
  /(?:handmade|ceramic|pottery|studio|งานปั้น|งานแฮนด์เมด|เครื่องปั้น)/i,
  /\b(?:\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm)|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|december|november|october)\b/i,
];

function isBoilerplateLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (trimmed.length > 55) return true;
  if (/^[^\p{L}]+$/u.test(trimmed)) return true;
  return BOILERPLATE_LINE_RE.some((re) => re.test(trimmed));
}

function runStructuralFallback(
  norm: NormalizedTextResult,
): { code: string; confidence: number; rawMatch: string } | null {
  const lines: Array<{ start: number; end: number; text: string }> = [];
  let cursor = 0;

  while (cursor <= norm.normalized.length) {
    const nl = norm.normalized.indexOf('\n', cursor);
    const end = nl === -1 ? norm.normalized.length : nl;
    const text = norm.normalized.slice(cursor, end);
    if (text.trim().length > 0) {
      lines.push({ start: cursor, end, text });
    }
    if (nl === -1) break;
    cursor = nl + 1;
  }

  let best: { score: number; code: string; rawMatch: string } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.text.trim();

    if (isBoilerplateLine(trimmed)) continue;

    // Strip embedded hashtags/mentions before scoring
    const withoutTags = trimmed.replace(/\s+[#@][\wก-๙.]+/gu, '').trim();
    if (!withoutTags || isBoilerplateLine(withoutTags)) continue;

    let score = 0;

    // Prefer short Thai/EN code tokens
    const code = extractCleanToken(withoutTags);
    if (!code) continue;

    const wordCount = code.split(/\s+/).filter(Boolean).length;
    const isThai = /[\u0E00-\u0E7F]/.test(code);
    const hasQuotes = /["'「『《]/.test(trimmed);
    const hasMarker = /(?:#\.|@\.|:\s*|=\s*)/.test(trimmed);
    const hasEmoji = /[\p{Extended_Pictographic}\p{Emoji_Presentation}]/u.test(trimmed);
    const hasStrongSignal = hasQuotes || hasMarker || hasEmoji;

    // Without quotes, markers, or emojis, reject plain single-line prose or long Thai strings
    if (!hasStrongSignal) {
      if (lines.length < 3) continue;
      if (isThai && code.length > 12) continue;
      if (!isThai && wordCount > 2) continue;
    }

    if (wordCount === 1) score += 0.35;
    else if (wordCount === 2) score += 0.25;
    else score -= 0.1;

    if (code.length >= 2 && code.length <= 18) score += 0.18;
    else if (code.length > 22) score -= 0.25;

    // Quoted token is a very strong code signal
    if (hasQuotes) score += 0.3;

    // Marker symbols (`#.`, `@.`, `:`, `=`) strongly indicate a reservation code
    if (hasMarker) score += 0.22;

    // Presence of Thai script boosts score on Thai handmade shop drops (only when reasonably short)
    if (isThai && code.length <= 18) score += 0.12;

    // Decorative emoji/kaomoji around a short token often wraps a drop code
    if (hasEmoji && code.length <= 20) score += 0.1;

    // Penalize sentences with common Thai/English filler prose words (no ASCII \b for Thai!)
    if (
      /(?:สำหรับ|ค่ำคืน|คืนนี้|วันนี้|นะคะ|นะครับ|ค่ะ|ครับ|จ้า|น่ารัก|พิเศษ|ทำมือ|ออเดอร์|สนใจ)/.test(
        code,
      ) ||
      /\b(?:the|and|with|for|this|that|our|your|new|available)\b/i.test(code)
    ) {
      score -= 0.45;
    }

    // Slight boost for appearing near bottom after boilerplate lines
    if (lines.length >= 3 && i >= Math.floor(lines.length / 2)) {
      score += 0.08;
    }

    if (score >= 0.55 && (!best || score > best.score)) {
      best = {
        score,
        code,
        rawMatch: norm.sliceRaw(line.start, line.end),
      };
    }
  }

  if (!best) return null;

  return {
    code: best.code,
    confidence: Math.min(0.78, Math.max(0.55, Number(best.score.toFixed(2)))),
    rawMatch: best.rawMatch,
  };
}

/**
 * Zero-dependency synchronous <5ms reservation code extractor (Stages 1 & 2).
 */
export function extractReservationCode(
  caption: string,
  options: ExtractOptions = {},
): ExtractionResult {
  const startedAt = performance.now();
  const norm = normalizeThaiSafe(caption ?? '');
  const isSold = detectSold(norm.normalized);
  const priceThb = isSold ? null : parsePriceThb(norm.normalized);

  const finalize = (
    partial: Omit<ExtractionResult, 'normalizedText' | 'priceThb' | 'isSold' | 'durationMs'>,
  ): ExtractionResult => {
    const durationMs = Number((performance.now() - startedAt).toFixed(3));
    return {
      ...partial,
      normalizedText: norm.normalized,
      priceThb,
      isSold,
      durationMs,
    };
  };

  if (!norm.normalized.trim()) {
    return finalize({
      isDropPost: false,
      code: null,
      confidence: 0,
      stage: 'none',
      matchedRule: null,
      reason: 'Empty caption',
      rawMatch: null,
    });
  }

  // Stage 1a: Per-shop custom rules
  if (options.shopRules && options.shopRules.length > 0) {
    const customHit = runCustomRules(norm, options.shopRules);
    if (customHit) {
      return finalize({
        isDropPost: !isSold,
        code: customHit.code,
        confidence: 0.99,
        stage: 'custom_rule',
        matchedRule: customHit.matchedRule,
        reason: isSold ? 'Post is marked as sold' : null,
        rawMatch: customHit.rawMatch,
      });
    }
  }

  // Stage 1b: Built-in high-precision Thai & English CF rules
  const builtinHit = runBuiltinRules(norm);
  if (builtinHit) {
    return finalize({
      isDropPost: !isSold,
      code: builtinHit.code,
      confidence: builtinHit.confidence,
      stage: 'builtin_rule',
      matchedRule: builtinHit.matchedRule,
      reason: isSold ? 'Post is marked as sold' : null,
      rawMatch: builtinHit.rawMatch,
    });
  }

  // Reject clear Non-Drop Posts (teasers, delay notices, announcements)
  const nonDropReason = detectNonDropReason(norm.normalized);
  if (nonDropReason) {
    return finalize({
      isDropPost: false,
      code: null,
      confidence: 0.95,
      stage: 'rejected',
      matchedRule: 'non_drop_detector',
      reason: nonDropReason,
      rawMatch: null,
    });
  }

  // If marked sold and no code matched, still report as rejected sold post
  if (isSold) {
    return finalize({
      isDropPost: false,
      code: null,
      confidence: 0.95,
      stage: 'rejected',
      matchedRule: 'sold_detector',
      reason: 'Post is marked as sold',
      rawMatch: null,
    });
  }

  // Stage 2: Boilerplate-stripping structural line scorer
  const structuralHit = runStructuralFallback(norm);
  if (structuralHit) {
    return finalize({
      isDropPost: true,
      code: structuralHit.code,
      confidence: structuralHit.confidence,
      stage: 'structural_fallback',
      matchedRule: 'structural_line_scorer',
      reason: null,
      rawMatch: structuralHit.rawMatch,
    });
  }

  return finalize({
    isDropPost: false,
    code: null,
    confidence: 0,
    stage: 'none',
    matchedRule: null,
    reason: 'No reservation code detected',
    rawMatch: null,
  });
}

async function callOllamaFallback(
  rawCaption: string,
  ollama: OllamaFallbackOptions,
): Promise<{ isDropPost: boolean; code: string | null; confidence: number } | null> {
  const fetchFn = ollama.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') return null;

  const endpoint = ollama.endpoint.replace(/\/+$/, '');
  const timeoutMs = ollama.timeoutMs ?? DEFAULT_OLLAMA_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const prompt = [
      'Extract the exact Thai or English reservation comment code (CF code) from this Instagram shop caption.',
      'Strip decorative emojis, quotes, and arrows. Preserve exact Thai spelling.',
      'Return strict JSON: {"isDropPost": boolean, "code": string | null, "confidence": number}.',
      'Caption:',
      rawCaption,
    ].join('\n');

    const response = await fetchFn(`${endpoint}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: ollama.model,
        prompt,
        stream: false,
        format: 'json',
      }),
    });

    if (!response.ok) return null;
    const data = (await response.json()) as { response?: string };
    if (!data?.response || typeof data.response !== 'string') return null;

    const parsed = JSON.parse(data.response) as {
      isDropPost?: boolean;
      code?: string | null;
      confidence?: number;
    };

    if (!parsed.isDropPost || typeof parsed.code !== 'string') {
      return { isDropPost: false, code: null, confidence: 0 };
    }

    const cleaned = extractCleanToken(parsed.code);
    if (!cleaned) return null;

    return {
      isDropPost: true,
      code: cleaned,
      confidence:
        typeof parsed.confidence === 'number'
          ? Math.max(0, Math.min(1, parsed.confidence))
          : 0.75,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Full 3-stage extractor with optional Local Ollama HTTP fallback (Stage 3).
 * Never calls Ollama unless explicitly enabled and confidence is below threshold.
 */
export async function extractReservationCodeWithFallback(
  caption: string,
  options: ExtractOptions = {},
): Promise<ExtractionResult> {
  const base = extractReservationCode(caption, options);
  const ollama = options.ollama;

  if (
    !ollama?.enabled ||
    !ollama.endpoint ||
    !ollama.model ||
    base.isSold ||
    base.stage === 'rejected'
  ) {
    return base;
  }

  const threshold = ollama.confidenceThreshold ?? DEFAULT_OLLAMA_CONFIDENCE_THRESHOLD;
  if (base.isDropPost && base.confidence >= threshold) {
    return base;
  }

  const startedAt = performance.now();
  const llmHit = await callOllamaFallback(caption, ollama);
  const extraMs = performance.now() - startedAt;

  if (!llmHit || !llmHit.isDropPost || !llmHit.code) {
    return base;
  }

  return {
    ...base,
    isDropPost: true,
    code: llmHit.code,
    confidence: llmHit.confidence,
    stage: 'ollama_fallback',
    matchedRule: `ollama:${ollama.model}`,
    reason: null,
    durationMs: Number((base.durationMs + extraMs).toFixed(3)),
  };
}
