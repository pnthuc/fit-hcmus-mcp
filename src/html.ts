const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  bull: '•',
  copy: '©',
  reg: '®',
  rarr: '→',
  larr: '←',
};

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isNaN(code) ? _ : String.fromCodePoint(code);
    })
    .replace(/&#([0-9]+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isNaN(code) ? _ : String.fromCodePoint(code);
    })
    .replace(/&([a-zA-Z]+);/g, (full, name: string) => {
      return NAMED_ENTITIES[name.toLowerCase()] ?? full;
    });
}

/**
 * Converts Moodle rich HTML fragments (intro, summary, forum post, feedback)
 * into concise, readable Markdown.
 */
export function htmlToMarkdown(html?: string | null): string {
  if (!html) return '';

  let text = html;

  // Remove script/style blocks completely
  text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  // Preformatted code blocks
  text = text.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner: string) => {
    const cleaned = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    return `\n\`\`\`\n${cleaned}\n\`\`\`\n`;
  });

  // Inline code
  text = text.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');

  // Headings h1-h6
  text = text.replace(
    /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
    (_, level: string, inner: string) => {
      const hashes = '#'.repeat(Number.parseInt(level, 10));
      return `\n${hashes} ${inner.trim()}\n`;
    }
  );

  // Links <a href="...">label</a>
  text = text.replace(
    /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
    (_, href: string, inner: string) => {
      const cleanLabel = inner.replace(/<[^>]+>/g, '').trim();
      if (!cleanLabel || cleanLabel === href) return href;
      return `[${cleanLabel}](${href})`;
    }
  );

  // Images <img alt="..." src="...">
  text = text.replace(
    /<img\b[^>]*src=["']([^"']+)["'][^>]*>/gi,
    (full, src: string) => {
      const altMatch = full.match(/alt=["']([^"']*)["']/i);
      const alt = altMatch?.[1]?.trim() || 'image';
      return `![${alt}](${src})`;
    }
  );

  // Bold & Italic
  text = text.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**');
  text = text.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*');

  // List items & line breaks
  text = text.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(p|div|tr|blockquote|ul|ol|table)>/gi, '\n');
  text = text.replace(/<\/(td|th)>/gi, ' | ');

  // Strip all remaining HTML tags
  text = text.replace(/<[^>]+>/g, '');

  // Decode HTML entities
  text = decodeHtmlEntities(text);

  // Normalize whitespace & blank lines
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, '').replace(/^[ \t]+(?=- )/g, '  '))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}

/**
 * Formats a Unix epoch timestamp (seconds) in Vietnam timezone (Asia/Ho_Chi_Minh, GMT+7).
 */
export function formatTimestampVN(
  unixSeconds?: number | null,
  withRelative = false
): string {
  if (!unixSeconds || unixSeconds <= 0) return 'Không giới hạn / Chưa đặt';

  const date = new Date(unixSeconds * 1000);
  const formatted = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);

  if (!withRelative) {
    return `${formatted} (GMT+7)`;
  }

  const diffSec = Math.round((date.getTime() - Date.now()) / 1000);
  const absSec = Math.abs(diffSec);
  const days = Math.floor(absSec / 86400);
  const hours = Math.floor((absSec % 86400) / 3600);
  const mins = Math.floor((absSec % 3600) / 60);

  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ngày`);
  if (hours > 0) parts.push(`${hours} giờ`);
  if (days === 0 && mins > 0) parts.push(`${mins} phút`);
  const span = parts.length > 0 ? parts.join(' ') : 'vài giây';

  const rel = diffSec >= 0 ? `còn ${span}` : `quá hạn ${span}`;
  return `${formatted} (GMT+7, ${rel})`;
}

export function formatBytes(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || bytes < 0) return 'N/A';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
