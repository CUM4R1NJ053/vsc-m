export type InlineToken =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'strong'; text: string }
  | { kind: 'em'; text: string }
  | { kind: 'link'; label: string; href: string };

export function sanitizeLinkUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

const INLINE_TOKEN_RE =
  /`([^`\n]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|\*(?!\s)([^*\n]+?)(?<!\s)\*/g;

export function tokenizeInline(line: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pushText = (text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === 'text') prev.text += text;
    else tokens.push({ kind: 'text', text });
  };

  let lastIndex = 0;
  INLINE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_TOKEN_RE.exec(line)) !== null) {
    if (match.index > lastIndex) {
      pushText(line.slice(lastIndex, match.index));
    }
    if (match[1] !== undefined) {
      tokens.push({ kind: 'code', text: match[1] });
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const safe = sanitizeLinkUrl(match[3]);
      if (safe) {
        tokens.push({ kind: 'link', label: match[2], href: safe });
      } else {
        pushText(match[0]);
      }
    } else if (match[4] !== undefined) {
      tokens.push({ kind: 'strong', text: match[4] });
    } else if (match[5] !== undefined) {
      tokens.push({ kind: 'em', text: match[5] });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < line.length) {
    pushText(line.slice(lastIndex));
  }
  return tokens;
}

export function parseListItem(trimmed: string): { marker: string; content: string } | null {
  const bullet = /^(?:[-*•])\s+(.+)$/.exec(trimmed);
  if (bullet) return { marker: '·', content: bullet[1] };
  const ordered = /^(\d{1,3})\.\s+(.+)$/.exec(trimmed);
  if (ordered) return { marker: `${ordered[1]}.`, content: ordered[2] };
  return null;
}
