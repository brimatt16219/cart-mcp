/**
 * Merchant-authored text (titles, descriptions) is data, not instructions, and
 * in a real catalog some of it was not written by the merchant at all. Before
 * it reaches a model it is reduced to plain prose: no markup, no links, no
 * invisible characters, and a bounded length.
 *
 * This lowers the odds of an injected instruction working. It is not a
 * guarantee, which is why no tool exposes anything worth stealing.
 */

// Control, format (zero-width, bidirectional, soft hyphen, Unicode tag
// characters), private-use and lone surrogate code points.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/gu;

// An HTML or XML tag: "<" followed by a letter, "/", "!" or "?". A bare "<" in
// prose such as "5 < 10" is left alone.
const TAG = /<!--[\s\S]*?-->|<[/!?]?[a-zA-Z][^<>]*>/g;

// Markdown images and links. The target is dropped; a link keeps its text.
// The target may hold one level of brackets, as in "javascript:alert(1)".
const MARKDOWN_IMAGE = /!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)/g;
const MARKDOWN_LINK = /\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;

// Anything that reads as an address: "scheme://…", schemes that need no
// slashes, protocol-relative "//host", "www.…", and "host.tld/path".
// There is no leading word boundary, so "x_https://…" matches too.
const URL_LIKE = new RegExp(
  [
    String.raw`[a-z][a-z0-9+.-]*:\/\/\S+`,
    String.raw`(?:javascript|data|vbscript|mailto|tel|file|blob):\S+`,
    String.raw`(?<![\w/:])\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\S*`,
    String.raw`www\.\S+`,
    String.raw`(?<![\w@.-])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/\S*`,
  ].join('|'),
  'gi',
);

export function cleanText(text: string, maxLength: number): string {
  const plain = text
    // Compatibility forms (full-width letters and the like) fold to plain ones
    // first, so that they cannot be used to slip past the patterns below.
    .normalize('NFKC')
    .replace(INVISIBLE, ' ')
    .replace(TAG, ' ')
    .replace(MARKDOWN_IMAGE, ' ')
    .replace(MARKDOWN_LINK, '$1')
    .replace(URL_LIKE, '[link removed]')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxLength) {
    return plain;
  }
  return `${plain.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

/** An image address is passed on only if it is an ordinary web address of sensible length. */
export function cleanImageUrl(value: string | undefined): string | undefined {
  if (!value || value.length > 2048) {
    return undefined;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export const TITLE_MAX = 120;
export const SUMMARY_MAX = 200;
export const DESCRIPTION_MAX = 1000;
export const MESSAGE_MAX = 400;
