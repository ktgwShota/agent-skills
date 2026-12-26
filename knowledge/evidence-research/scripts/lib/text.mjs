// 引用と原文を比べるための文字の正規化と検索

export const MIN_QUOTE_LENGTH = 10;

const QUOTES = { '“': '"', '”': '"', '„': '"', '‘': "'", '’': "'", '‐': '-', '‑': '-', '–': '-', '—': '-', '−': '-' };
const IGNORED = /[\s\u200b-\u200d\u2060\ufeff\u00ad]/;

function normalizeChar(char) {
  if (IGNORED.test(char)) return '';
  return (QUOTES[char] ?? char).normalize('NFKC').replace(/\s/g, '');
}

/** 空白と記号の表記ゆれを除いた文字列と、元の位置への対応表を返す */
function normalizeWithMap(text) {
  const parts = [];
  const positions = [];
  let index = 0;
  for (const char of text) {
    const normalized = normalizeChar(char);
    parts.push(normalized);
    for (let i = 0; i < normalized.length; i += 1) positions.push(index);
    index += char.length;
  }
  return { value: parts.join(''), positions };
}

export function normalize(text) {
  return normalizeWithMap(text.normalize('NFC')).value;
}

/** 原文から引用を探す。見つかれば行・ページ・前後の文を返す */
export function findQuote(source, quote, contextLength = 300) {
  const needle = normalize(quote);
  if (needle.length < MIN_QUOTE_LENGTH) return { status: 'too_short' };
  const text = source.normalize('NFC');
  const { value, positions } = normalizeWithMap(text);
  const at = value.indexOf(needle);
  if (at < 0) return { status: 'mismatch' };
  const start = positions[at];
  const end = positions[at + needle.length - 1] + 1;
  const before = text.slice(0, start);
  return {
    status: 'matched',
    line: before.split('\n').length,
    page: before.split('\f').length,
    context: text.slice(Math.max(0, start - contextLength), end + contextLength).trim(),
  };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', bull: '•', times: '×', rarr: '→', larr: '←' };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const BLOCK_TAG = /<\/?(address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|thead|tr|ul)\b[^>]*>/gi;

export function htmlToText(html) {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|svg|template|head)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(BLOCK_TAG, '\n')
    .replace(/<\/?t[dh]\b[^>]*>/gi, '\t')
    .replace(/<\/?[a-z][^>]*>/gi, '');
  return decodeEntities(text).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function htmlTitle(html) {
  const match = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  return match ? decodeEntities(match[1]).replace(/\s+/g, ' ').trim() : '';
}
