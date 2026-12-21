/**
 * Merchant-authored text (titles, descriptions) is data, not instructions, and
 * in a real catalog some of it was not written by the merchant at all. Before
 * it reaches a model it is reduced to plain prose: no markup, no links, no
 * control characters, and a bounded length.
 *
 * This lowers the odds of an injected instruction working. It is not a
 * guarantee, which is why no tool exposes anything worth stealing.
 */

const TAG = /<[^>]*>/g;
const URL_LIKE = /\b(?:https?:\/\/|www\.)\S+/gi;
// Control characters, zero-width characters and bidirectional overrides.
// biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

export function cleanText(text: string, maxLength: number): string {
  const plain = text
    .replace(TAG, ' ')
    .replace(URL_LIKE, '[link removed]')
    .replace(INVISIBLE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxLength) {
    return plain;
  }
  return `${plain.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export const TITLE_MAX = 120;
export const SUMMARY_MAX = 200;
export const DESCRIPTION_MAX = 1000;
