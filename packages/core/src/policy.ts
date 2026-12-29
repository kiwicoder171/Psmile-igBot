import type { PolicyDecision, PolicyInput } from './types.js';

/**
 * Evaluates whether a detected post is eligible to receive a Reservation Comment
 * under the active CF Policy.
 */
export function evaluateCfPolicy(input: PolicyInput): PolicyDecision {
  const {
    extraction,
    shop,
    caption,
    commentCount,
    alreadyCommented,
    sentCount,
    maxItemCap,
    unlimitedMode,
  } = input;

  if (extraction.isSold) {
    return {
      eligible: false,
      skipReason: 'sold',
      detail: 'Post is marked as sold',
    };
  }

  if (!extraction.isDropPost || !extraction.code) {
    return {
      eligible: false,
      skipReason: 'not_drop_post',
      detail: extraction.reason ?? 'Not a drop post or missing reservation code',
    };
  }

  if (alreadyCommented) {
    return {
      eligible: false,
      skipReason: 'already_commented',
      detail: 'Already commented on this post',
    };
  }

  if (shop.commentCountCutoff > 0 && commentCount >= shop.commentCountCutoff) {
    return {
      eligible: false,
      skipReason: 'comment_cutoff',
      detail: `Comment count ${commentCount} >= cutoff ${shop.commentCountCutoff}`,
    };
  }

  if (
    shop.maxPriceThb !== null &&
    shop.maxPriceThb !== undefined &&
    extraction.priceThb !== null &&
    extraction.priceThb > shop.maxPriceThb
  ) {
    return {
      eligible: false,
      skipReason: 'price_above_ceiling',
      detail: `Price ฿${extraction.priceThb} exceeds ceiling ฿${shop.maxPriceThb}`,
    };
  }

  const haystacks = [
    caption.toLowerCase(),
    extraction.normalizedText.toLowerCase(),
  ];

  const includeKeywords = shop.includeKeywords
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
  if (includeKeywords.length > 0) {
    const matchedInclude = includeKeywords.some((kw) =>
      haystacks.some((h) => h.includes(kw)),
    );
    if (!matchedInclude) {
      return {
        eligible: false,
        skipReason: 'keyword_missing',
        detail: `Missing required keyword (${shop.includeKeywords.join(', ')})`,
      };
    }
  }

  const excludeKeywords = shop.excludeKeywords
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
  for (const kw of excludeKeywords) {
    if (haystacks.some((h) => h.includes(kw))) {
      return {
        eligible: false,
        skipReason: 'keyword_excluded',
        detail: `Matched excluded keyword "${kw}"`,
      };
    }
  }

  if (!unlimitedMode && sentCount >= maxItemCap) {
    return {
      eligible: false,
      skipReason: 'cap_reached',
      detail: `Max item cap reached (${sentCount}/${maxItemCap})`,
    };
  }

  return {
    eligible: true,
    skipReason: null,
    detail: 'Eligible for reservation comment',
  };
}
