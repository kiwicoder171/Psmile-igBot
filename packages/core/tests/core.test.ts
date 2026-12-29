import { describe, expect, it } from 'vitest';
import {
  LUNAYUME_GOLDEN_FIXTURES,
  detectSold,
  evaluateCfPolicy,
  extractReservationCode,
  extractReservationCodeWithFallback,
  hasDecomposedSaraAm,
  normalizeThaiSafe,
  parsePriceThb,
  validateRegexRule,
  type ShopRule,
} from '../src/index.js';

describe('normalizeThaiSafe', () => {
  it('converts Mathematical Alphanumeric Symbols and fullwidth ASCII without touching Thai SARA AM (U+0E33)', () => {
    const raw = '𝑵𝒐. 4 𝑷𝒓𝒊𝒄𝒆 : ８９０.- คำจอง น้ำตาล กาแฟดำ';
    const res = normalizeThaiSafe(raw);

    expect(res.normalized).toBe('No. 4 Price : 890.- คำจอง น้ำตาล กาแฟดำ');
    expect(res.normalized).toContain('\u0E33');
    expect(hasDecomposedSaraAm(res.normalized)).toBe(false);
    // Exact code point count of U+0E33 preserved: คำ (1), น้ำ (1), ดำ (1) = 3
    const saraAmCount = [...res.normalized].filter((ch) => ch === '\u0E33').length;
    expect(saraAmCount).toBe(3);
  });

  it('normalizes fancy dashes, smart quotes, arrows, and exotic spaces while preserving raw Thai slicing', () => {
    const raw = 'คำจอง\u00A0“น้ำแข็งไส”\u2014>\u3000ขำขำ';
    const res = normalizeThaiSafe(raw);

    expect(res.normalized).toBe('คำจอง "น้ำแข็งไส"-> ขำขำ');
    expect(hasDecomposedSaraAm(res.normalized)).toBe(false);

    const start = res.normalized.indexOf('น้ำแข็งไส');
    expect(res.sliceRaw(start, start + 'น้ำแข็งไส'.length)).toBe('น้ำแข็งไส');

    const khamStart = res.normalized.indexOf('ขำขำ');
    expect(res.sliceRaw(khamStart, khamStart + 'ขำขำ'.length)).toBe('ขำขำ');
  });

  it('handles BMP Letterlike symbol holes and all math styles', () => {
    const res = normalizeThaiSafe('ℙ𝕣𝕚𝕔𝕖 ℎ ℓ ０１２３４５６７８９ 𝐚𝐛𝐜 𝗓');
    expect(res.normalized).toBe('Price h l 0123456789 abc z');
  });
});

describe('extractReservationCode — @lunayume.studio golden fixtures', () => {
  for (const fixture of LUNAYUME_GOLDEN_FIXTURES) {
    it(`matches fixture: ${fixture.label}`, () => {
      const result = extractReservationCode(fixture.caption);

      expect(result.isDropPost).toBe(fixture.expectedIsDropPost);
      expect(result.code).toBe(fixture.expectedCode);
      expect(result.isSold).toBe(fixture.expectedIsSold);
      expect(result.priceThb).toBe(fixture.expectedPriceThb);
      expect(hasDecomposedSaraAm(result.normalizedText)).toBe(false);
      if (result.code) {
        expect(hasDecomposedSaraAm(result.code)).toBe(false);
      }
      if (!fixture.expectedIsDropPost) {
        expect(result.reason).toBeTruthy();
      }
    });
  }

  it('keeps extracted Thai codes with SARA AM (ำ) strictly composed as U+0E33', () => {
    const cases: Array<[string, string]> = [
      ['คำจอง : "น้ำตาล"', 'น้ำตาล'],
      ['รหัส F 🦋 #.น้องดำ', 'น้องดำ'],
      ['รับน้องพิมพ์ (^_^) ไข่ขำ', 'ไข่ขำ'],
      ['รอบนี้พิมพ์ว่า กาแฟดำ ☕', 'กาแฟดำ'],
    ];

    for (const [caption, expected] of cases) {
      const result = extractReservationCode(caption);
      expect(result.isDropPost).toBe(true);
      expect(result.code).toBe(expected);
      expect(hasDecomposedSaraAm(result.code ?? '')).toBe(false);
      expect([...(result.code ?? '')]).toContain('\u0E33');
    }
  });
});

describe('extractReservationCode — sold, non-drop, prices, and unseen captions', () => {
  it('detects sold markers in English and Thai', () => {
    const soldCaptions = [
      '𝑵𝒐. 2\n𝑷𝒓𝒊𝒄𝒆 : sold.-\nรหัส F #.ฟ้า',
      'ปิดจองแล้วนะคะ ขอบคุณค่ะ',
      'หมดแล้วจ้า รอบหน้าเจอกัน',
      'เต็มแล้วค่ะ',
      'SOLD OUT',
    ];

    for (const caption of soldCaptions) {
      expect(detectSold(normalizeThaiSafe(caption).normalized)).toBe(true);
      const res = extractReservationCode(caption);
      expect(res.isSold).toBe(true);
      expect(res.isDropPost).toBe(false);
    }
  });

  it('rejects teasers, delay notices, and announcements as Non-Drop Posts', () => {
    const nonDropCaptions = [
      'Next drop: December 28 at 7 PM',
      'ขอเลื่อนเวลาเปิดจองเป็น 20:00 น. นะคะ',
      'Delay notice: tonight drop is postponed by 30 minutes',
      'Coming soon! Stay tuned for our winter ceramic batch',
      'เจอกันพรุ่งนี้เวลา 19:00 น. นะคะ',
      'ขอบคุณทุกออเดอร์ในรอบนี้มากค่ะ',
    ];

    for (const caption of nonDropCaptions) {
      const res = extractReservationCode(caption);
      expect(res.isDropPost).toBe(false);
      expect(res.code).toBeNull();
      expect(res.stage).toBe('rejected');
      expect(res.reason).toBeTruthy();
    }
  });

  it('parses Thai and English price formats accurately', () => {
    expect(parsePriceThb(normalizeThaiSafe('𝑷𝒓𝒊𝒄𝒆 : 890.-').normalized)).toBe(890);
    expect(parsePriceThb('ราคา 1,250 บาท')).toBe(1250);
    expect(parsePriceThb('฿590 ส่งฟรี')).toBe(590);
    expect(parsePriceThb('THB 1,490.50')).toBe(1490.5);
    expect(parsePriceThb('Price : sold.-')).toBeNull();
  });

  it('supports built-in English & additional Thai CF phrasings', () => {
    expect(extractReservationCode('CF พิมพ์ mint').code).toBe('mint');
    expect(extractReservationCode('รอบนี้พิมพ์ว่า "ชาเขียว"').code).toBe('ชาเขียว');
    expect(extractReservationCode('CF code: "Sakura"').code).toBe('Sakura');
    expect(extractReservationCode('To claim, type "cloud nine"').code).toBe('cloud nine');
    expect(extractReservationCode('รหัส F\n#.โมจิ').code).toBe('โมจิ');
  });

  it('uses Stage 2 structural line scorer on unseen caption layouts', () => {
    const unseenCaption = [
      '𝑵𝒐. 9',
      '𝑷𝒓𝒊𝒄𝒆 : 950.-',
      'Size : W 10 x H 8 cm',
      'Shipping : 60.- EMS',
      'CF no CC นะคะ',
      '✨ "มัทฉะ" ✨',
      '#handmade #ceramics',
    ].join('\n');

    const res = extractReservationCode(unseenCaption);
    expect(res.isDropPost).toBe(true);
    expect(res.stage).toBe('structural_fallback');
    expect(res.code).toBe('มัทฉะ');
    expect(res.priceThb).toBe(950);
    expect(res.confidence).toBeGreaterThanOrEqual(0.55);
  });

  it('does not trigger false positives on boilerplate-only captions', () => {
    const caption = [
      'No. 12',
      'Price : 450.-',
      'Size : 10 x 5 cm',
      'Shipping : 50.-',
      'CF no CC',
      '#pottery',
    ].join('\n');

    const res = extractReservationCode(caption);
    expect(res.isDropPost).toBe(false);
    expect(res.code).toBeNull();
  });
});

describe('custom shop rules & safe regex validator', () => {
  const now = new Date().toISOString();

  it('validates regex syntax and blocks catastrophic backtracking patterns', () => {
    expect(validateRegexRule('<<([^>]+)>>').valid).toBe(true);
    expect(validateRegexRule('คีย์\\s*[:=]\\s*(\\S+)', 'i').valid).toBe(true);

    expect(validateRegexRule('').valid).toBe(false);
    expect(validateRegexRule('[unclosed').valid).toBe(false);
    expect(validateRegexRule('(a+)+$').valid).toBe(false);
    expect(validateRegexRule('(a*)*b').valid).toBe(false);
    expect(validateRegexRule('(a|aa)+').valid).toBe(false);
    expect(validateRegexRule('(?<=foo)bar').valid).toBe(false);
    expect(validateRegexRule('a{500}').valid).toBe(false);
    expect(validateRegexRule('abc', 'g').valid).toBe(false);
  });

  it('applies enabled custom regex and delimiter rules by priority', () => {
    const rules: ShopRule[] = [
      {
        id: 'r-disabled',
        shopId: 'shop-1',
        name: 'Disabled rule',
        type: 'delimiter',
        pattern: '[[',
        endDelimiter: ']]',
        priority: 1,
        enabled: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'r-delim',
        shopId: 'shop-1',
        name: 'Double Angle',
        type: 'delimiter',
        pattern: '<<',
        endDelimiter: '>>',
        priority: 5,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'r-regex',
        shopId: 'shop-1',
        name: 'Custom Key',
        type: 'regex',
        pattern: 'KEY\\s*#\\s*([^\\s]+)',
        flags: 'i',
        priority: 10,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const delimRes = extractReservationCode('Item special <<น้ำผึ้ง>> price 500.-', {
      shopRules: rules,
    });
    expect(delimRes.stage).toBe('custom_rule');
    expect(delimRes.matchedRule).toBe('custom:Double Angle');
    expect(delimRes.code).toBe('น้ำผึ้ง');
    expect(hasDecomposedSaraAm(delimRes.code ?? '')).toBe(false);

    const regexRes = extractReservationCode('Drop key #ลาเต้ 650.-', {
      shopRules: rules,
    });
    expect(regexRes.stage).toBe('custom_rule');
    expect(regexRes.matchedRule).toBe('custom:Custom Key');
    expect(regexRes.code).toBe('ลาเต้');
  });
});

describe('Stage 3 Ollama fallback', () => {
  it('skips Ollama when disabled or confidence is high enough', async () => {
    let called = 0;
    const fakeFetch: typeof fetch = async () => {
      called += 1;
      return new Response(
        JSON.stringify({
          response: JSON.stringify({ isDropPost: true, code: 'fallback', confidence: 0.9 }),
        }),
      );
    };

    const disabledRes = await extractReservationCodeWithFallback('random text here', {
      ollama: {
        enabled: false,
        endpoint: 'http://127.0.0.1:11434',
        model: 'qwen2.5:3b',
        fetchImpl: fakeFetch,
      },
    });
    expect(disabledRes.stage).toBe('none');
    expect(called).toBe(0);

    const highConfRes = await extractReservationCodeWithFallback('รหัส F #.ฟ้า', {
      ollama: {
        enabled: true,
        endpoint: 'http://127.0.0.1:11434',
        model: 'qwen2.5:3b',
        fetchImpl: fakeFetch,
      },
    });
    expect(highConfRes.stage).toBe('builtin_rule');
    expect(called).toBe(0);
  });

  it('calls Ollama when enabled and base confidence is low, and falls back gracefully on failure', async () => {
    const okFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          response: JSON.stringify({ isDropPost: true, code: 'น้ำมะนาว', confidence: 0.84 }),
        }),
      );

    const hit = await extractReservationCodeWithFallback('ชามลายพิเศษสำหรับค่ำคืนนี้', {
      ollama: {
        enabled: true,
        endpoint: 'http://127.0.0.1:11434',
        model: 'qwen2.5:3b',
        confidenceThreshold: 0.6,
        fetchImpl: okFetch,
      },
    });
    expect(hit.stage).toBe('ollama_fallback');
    expect(hit.code).toBe('น้ำมะนาว');

    const failFetch: typeof fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const fallback = await extractReservationCodeWithFallback('ชามลายพิเศษสำหรับค่ำคืนนี้', {
      ollama: {
        enabled: true,
        endpoint: 'http://127.0.0.1:11434',
        model: 'qwen2.5:3b',
        confidenceThreshold: 0.6,
        fetchImpl: failFetch,
      },
    });
    expect(fallback.stage).toBe('none');
    expect(fallback.code).toBeNull();
  });
});

describe('evaluateCfPolicy', () => {
  const baseShop = {
    commentCountCutoff: 5,
    maxPriceThb: 1000 as number | null,
    includeKeywords: [] as string[],
    excludeKeywords: [] as string[],
  };

  const validExtraction = extractReservationCode(LUNAYUME_GOLDEN_FIXTURES[0].caption);

  it('approves eligible drop post within cap', () => {
    const res = evaluateCfPolicy({
      extraction: validExtraction,
      shop: baseShop,
      caption: LUNAYUME_GOLDEN_FIXTURES[0].caption,
      commentCount: 2,
      alreadyCommented: false,
      sentCount: 1,
      maxItemCap: 2,
      unlimitedMode: false,
    });
    expect(res).toEqual({
      eligible: true,
      skipReason: null,
      detail: 'Eligible for reservation comment',
    });
  });

  it('checks sold, not_drop_post, already_commented, comment_cutoff, price_above_ceiling, keywords, and cap', () => {
    const soldExtraction = extractReservationCode(LUNAYUME_GOLDEN_FIXTURES[3].caption);
    expect(
      evaluateCfPolicy({
        extraction: soldExtraction,
        shop: baseShop,
        caption: LUNAYUME_GOLDEN_FIXTURES[3].caption,
        commentCount: 0,
        alreadyCommented: false,
        sentCount: 0,
        maxItemCap: 2,
        unlimitedMode: false,
      }).skipReason,
    ).toBe('sold');

    const teaserExtraction = extractReservationCode(LUNAYUME_GOLDEN_FIXTURES[4].caption);
    expect(
      evaluateCfPolicy({
        extraction: teaserExtraction,
        shop: baseShop,
        caption: LUNAYUME_GOLDEN_FIXTURES[4].caption,
        commentCount: 0,
        alreadyCommented: false,
        sentCount: 0,
        maxItemCap: 2,
        unlimitedMode: false,
      }).skipReason,
    ).toBe('not_drop_post');

    expect(
      evaluateCfPolicy({
        extraction: validExtraction,
        shop: baseShop,
        caption: LUNAYUME_GOLDEN_FIXTURES[0].caption,
        commentCount: 0,
        alreadyCommented: true,
        sentCount: 0,
        maxItemCap: 2,
        unlimitedMode: false,
      }).skipReason,
    ).toBe('already_commented');

    expect(
      evaluateCfPolicy({
        extraction: validExtraction,
        shop: baseShop,
        caption: LUNAYUME_GOLDEN_FIXTURES[0].caption,
        commentCount: 5,
        alreadyCommented: false,
        sentCount: 0,
        maxItemCap: 2,
        unlimitedMode: false,
      }).skipReason,
    ).toBe('comment_cutoff');

    expect(
      evaluateCfPolicy({
        extraction: validExtraction,
        shop: { ...baseShop, maxPriceThb: 500 },
        caption: LUNAYUME_GOLDEN_FIXTURES[0].caption,
        commentCount: 0,
        alreadyCommented: false,
        sentCount: 0,
        maxItemCap: 2,
        unlimitedMode: false,
      }).skipReason,
    ).toBe('price_above_ceiling');

    expect(
      evaluateCfPolicy({
        extraction: validExtraction,
        shop: { ...baseShop, includeKeywords: ['mug'] },
        caption: LUNAYUME_GOLDEN_FIXTURES[0].caption,
        commentCount: 0,
        alreadyCommented: false,
        sentCount: 0,
        maxItemCap: 2,
        unlimitedMode: false,
      }).skipReason,
    ).toBe('keyword_missing');

    expect(
      evaluateCfPolicy({
        extraction: validExtraction,
        shop: { ...baseShop, excludeKeywords: ['ceramic'] },
        caption: LUNAYUME_GOLDEN_FIXTURES[0].caption,
        commentCount: 0,
        alreadyCommented: false,
        sentCount: 0,
        maxItemCap: 2,
        unlimitedMode: false,
      }).skipReason,
    ).toBe('keyword_excluded');

    expect(
      evaluateCfPolicy({
        extraction: validExtraction,
        shop: baseShop,
        caption: LUNAYUME_GOLDEN_FIXTURES[0].caption,
        commentCount: 0,
        alreadyCommented: false,
        sentCount: 2,
        maxItemCap: 2,
        unlimitedMode: false,
      }).skipReason,
    ).toBe('cap_reached');
  });

  it('bypasses Max Item Cap when unlimitedMode is enabled', () => {
    const res = evaluateCfPolicy({
      extraction: validExtraction,
      shop: baseShop,
      caption: LUNAYUME_GOLDEN_FIXTURES[0].caption,
      commentCount: 0,
      alreadyCommented: false,
      sentCount: 99,
      maxItemCap: 1,
      unlimitedMode: true,
    });
    expect(res.eligible).toBe(true);
    expect(res.skipReason).toBeNull();
  });
});

describe('extraction performance benchmark', () => {
  it('achieves median extraction latency strictly under 5ms across golden fixtures', () => {
    const samples: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      for (const fixture of LUNAYUME_GOLDEN_FIXTURES) {
        samples.push(extractReservationCode(fixture.caption).durationMs);
      }
    }
    samples.sort((a, b) => a - b);
    const median = samples[Math.floor(samples.length / 2)];
    console.log(`[bench] median extraction latency: ${median.toFixed(3)}ms (n=${samples.length})`);
    expect(median).toBeLessThan(5);
  });
});
