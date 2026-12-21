/** The shell shared by the few pages this server shows to a buyer. */

export const HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
  // Keeps the payment link out of Referer headers sent to other sites. It must not be
  // no-referrer: browsers then send "Origin: null" with the page's own form posts, and
  // the Origin check refuses them.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

const STYLE = `
  body { font: 16px/1.5 system-ui, sans-serif; margin: 0; background: #f4f4f1; color: #1c1c1a; }
  main { max-width: 30rem; margin: 2rem auto; padding: 1.5rem; background: #fff; border-radius: 12px; }
  .notice { background: #fff4d6; border-radius: 8px; padding: .6rem .8rem; font-size: .9rem; }
  h1 { font-size: 1.4rem; margin: 1rem 0 .5rem; }
  table { width: 100%; border-collapse: collapse; margin: .5rem 0 1rem; }
  td { padding: .25rem 0; vertical-align: top; }
  td:last-child { text-align: right; white-space: nowrap; padding-left: 1rem; }
  tr.total td { border-top: 1px solid #ddd; font-weight: 600; padding-top: .5rem; }
  .actions { display: flex; gap: .75rem; margin-top: 1rem; }
  button { font: inherit; padding: .6rem 1.1rem; border-radius: 8px; border: 1px solid #1c1c1a; cursor: pointer; }
  button.pay { background: #1c1c1a; color: #fff; flex: 1; }
  button.cancel { background: #fff; }
  .muted { color: #666; font-size: .9rem; }
`;

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
}
