/**
 * Feishu-style block parser & Markdown serializer for ProjectNotebook.
 * Keeps 100% standard Markdown compatibility with NOTEBOOK.md so all AI members
 * can read/write it seamlessly while the UI provides rich Feishu block editing.
 */

export type BlockType =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'paragraph'
  | 'bullet'
  | 'numbered'
  | 'todo'
  | 'quote'
  | 'callout'
  | 'code'
  | 'table'
  | 'image'
  | 'divider';

export type CalloutTone = 'blue' | 'amber' | 'green' | 'purple';

export interface NotebookBlock {
  id: string;
  type: BlockType;
  text: string;
  checked?: boolean;
  lang?: string;
  alt?: string;
  src?: string;
  align?: 'left' | 'center' | 'right';
  widthPct?: number;
  tone?: CalloutTone;
  icon?: string;
}

export interface OutlineItem {
  id: string;
  level: 1 | 2 | 3 | 4;
  text: string;
}

let blockSeq = 0;
export function nextBlockId(): string {
  blockSeq += 1;
  return `nb_${Date.now().toString(36)}_${blockSeq}`;
}

export function createBlock(type: BlockType = 'paragraph', text = '', extra?: Partial<NotebookBlock>): NotebookBlock {
  return {
    id: nextBlockId(),
    type,
    text,
    ...(type === 'todo' ? { checked: false } : {}),
    ...(type === 'callout' ? { tone: 'blue' as CalloutTone, icon: '💡' } : {}),
    ...(type === 'code' ? { lang: '' } : {}),
    ...extra,
  };
}

const CALLOUT_TONE_MAP: Record<string, { tone: CalloutTone; icon: string }> = {
  NOTE: { tone: 'blue', icon: 'ℹ️' },
  TIP: { tone: 'green', icon: '💡' },
  IMPORTANT: { tone: 'purple', icon: '📌' },
  WARNING: { tone: 'amber', icon: '⚠️' },
  CAUTION: { tone: 'amber', icon: '🚨' },
};

const TONE_TO_ALERT: Record<CalloutTone, string> = {
  blue: 'NOTE',
  green: 'TIP',
  purple: 'IMPORTANT',
  amber: 'WARNING',
};

/** Parse standard Markdown into Feishu-style editable blocks. */
export function parseMarkdownToBlocks(markdown: string): NotebookBlock[] {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return [createBlock('paragraph', '')];

  const lines = normalized.split('\n');
  const blocks: NotebookBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Skip blank lines
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([^\s`]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing ```
      blocks.push(createBlock('code', codeLines.join('\n'), { lang }));
      continue;
    }

    // Horizontal divider
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push(createBlock('divider', ''));
      i += 1;
      continue;
    }

    // Headings H1 - H4 (H5/H6 mapped to H4)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1].length) as 1 | 2 | 3 | 4;
      blocks.push(createBlock(`h${level}` as BlockType, headingMatch[2].trim()));
      i += 1;
      continue;
    }

    // Standalone image block (supports optional Feishu layout suffix in alt: "图注|left|70")
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (imgMatch) {
      const parts = imgMatch[1].split('|');
      let align: 'left' | 'center' | 'right' = 'center';
      let widthPct: number | undefined;
      const captionParts: string[] = [];
      for (const p of parts) {
        const t = p.trim().toLowerCase();
        if (t === 'left' || t === 'center' || t === 'right') align = t;
        else if (/^(?:45|70|100)$/.test(t)) widthPct = Number(t);
        else captionParts.push(p);
      }
      const cleanAlt = captionParts.join('|').trim();
      blocks.push(createBlock('image', cleanAlt, { alt: cleanAlt, src: imgMatch[2], align, widthPct }));
      i += 1;
      continue;
    }

    // Markdown table (line with | followed by separator row |---|)
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1].trim())) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      blocks.push(createBlock('table', tableLines.join('\n')));
      continue;
    }

    // Blockquote / Callout
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const firstLine = quoteLines[0] ?? '';
      const alertMatch = firstLine.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
      if (alertMatch) {
        const meta = CALLOUT_TONE_MAP[alertMatch[1].toUpperCase()] ?? { tone: 'blue' as CalloutTone, icon: '💡' };
        const rest = [alertMatch[2], ...quoteLines.slice(1)].filter((l, idx) => idx > 0 || l.trim()).join('\n');
        blocks.push(createBlock('callout', rest, { tone: meta.tone, icon: meta.icon }));
      } else {
        blocks.push(createBlock('quote', quoteLines.join('\n')));
      }
      continue;
    }

    // Todo list item: - [ ] or - [x]
    const todoMatch = line.match(/^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/);
    if (todoMatch) {
      blocks.push(createBlock('todo', todoMatch[2], { checked: todoMatch[1].toLowerCase() === 'x' }));
      i += 1;
      continue;
    }

    // Bullet list item (with optional indented continuation lines)
    const bulletMatch = line.match(/^[-*+•]\s+(.*)$/);
    if (bulletMatch) {
      const parts = [bulletMatch[1]];
      i += 1;
      while (i < lines.length && /^\s+\S/.test(lines[i]) && !/^\s*[-*+]\s+\[[ xX]\]/.test(lines[i])) {
        parts.push(lines[i].trim());
        i += 1;
      }
      blocks.push(createBlock('bullet', parts.join('\n')));
      continue;
    }

    // Numbered list item (with optional indented continuation lines)
    const numMatch = line.match(/^\d+[.)、]\s+(.*)$/);
    if (numMatch) {
      const parts = [numMatch[1]];
      i += 1;
      while (i < lines.length && /^\s+\S/.test(lines[i])) {
        parts.push(lines[i].trim());
        i += 1;
      }
      blocks.push(createBlock('numbered', parts.join('\n')));
      continue;
    }

    // Regular paragraph (group contiguous plain lines)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i];
      const nt = next.trim();
      if (
        !nt ||
        /^```/.test(nt) ||
        /^(?:---+|\*\*\*+|___+)$/.test(nt) ||
        /^#{1,6}\s+/.test(nt) ||
        /^!\[[^\]]*\]\([^)\s]+\)$/.test(nt) ||
        nt.startsWith('|') ||
        nt.startsWith('>') ||
        /^\s*[-*+]\s+\[[ xX]\]/.test(next) ||
        /^[-*+•]\s+/.test(next) ||
        /^\d+[.)、]\s+/.test(next)
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push(createBlock('paragraph', paraLines.join('\n')));
  }

  return blocks.length ? blocks : [createBlock('paragraph', '')];
}

/** Serialize Feishu blocks cleanly back to standard Markdown. */
export function serializeBlocksToMarkdown(blocks: NotebookBlock[]): string {
  const chunks: string[] = [];
  let numCounter = 0;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type !== 'numbered') numCounter = 0;

    switch (b.type) {
      case 'h1':
        chunks.push(`# ${b.text}`);
        break;
      case 'h2':
        chunks.push(`## ${b.text}`);
        break;
      case 'h3':
        chunks.push(`### ${b.text}`);
        break;
      case 'h4':
        chunks.push(`#### ${b.text}`);
        break;
      case 'divider':
        chunks.push('---');
        break;
      case 'image': {
        const meta: string[] = [];
        const cleanAlt = (b.alt ?? b.text ?? '').trim();
        if (cleanAlt) meta.push(cleanAlt);
        if (b.align && b.align !== 'center') meta.push(b.align);
        if (b.widthPct && b.widthPct !== 100) meta.push(String(b.widthPct));
        chunks.push(`![${meta.join('|') || '截图'}](${b.src ?? ''})`);
        break;
      }
      case 'code':
        chunks.push(`\`\`\`${b.lang ?? ''}\n${b.text}\n\`\`\``);
        break;
      case 'table':
        chunks.push(b.text);
        break;
      case 'quote':
        chunks.push(
          b.text
            .split('\n')
            .map((l) => `> ${l}`)
            .join('\n'),
        );
        break;
      case 'callout': {
        const tag = TONE_TO_ALERT[b.tone ?? 'blue'] ?? 'NOTE';
        const lines = b.text.split('\n');
        const first = `> [!${tag}] ${lines[0] ?? ''}`.trimEnd();
        const rest = lines.slice(1).map((l) => `> ${l}`);
        chunks.push([first, ...rest].join('\n'));
        break;
      }
      case 'todo':
        chunks.push(`- [${b.checked ? 'x' : ' '}] ${b.text}`);
        break;
      case 'bullet': {
        const lines = b.text.split('\n');
        chunks.push([`- ${lines[0] ?? ''}`, ...lines.slice(1).map((l) => `  ${l}`)].join('\n'));
        break;
      }
      case 'numbered': {
        numCounter += 1;
        const lines = b.text.split('\n');
        chunks.push([`${numCounter}. ${lines[0] ?? ''}`, ...lines.slice(1).map((l) => `   ${l}`)].join('\n'));
        break;
      }
      case 'paragraph':
      default:
        chunks.push(b.text);
        break;
    }
  }

  // Join consecutive list/todo items with single newline; separate other blocks with blank line
  const out: string[] = [];
  for (let i = 0; i < blocks.length; i++) {
    if (i > 0) {
      const prev = blocks[i - 1].type;
      const cur = blocks[i].type;
      const tight =
        (prev === 'bullet' && cur === 'bullet') ||
        (prev === 'numbered' && cur === 'numbered') ||
        (prev === 'todo' && cur === 'todo');
      out.push(tight ? '\n' : '\n\n');
    }
    out.push(chunks[i]);
  }
  return out.join('').replace(/\n{3,}/g, '\n\n').trimEnd();
}

/** Extract H1–H4 outline items for the Feishu outline sidebar. */
export function extractOutline(blocks: NotebookBlock[]): OutlineItem[] {
  const items: OutlineItem[] = [];
  for (const b of blocks) {
    if (b.type === 'h1' || b.type === 'h2' || b.type === 'h3' || b.type === 'h4') {
      const level = Number(b.type[1]) as 1 | 2 | 3 | 4;
      const clean = b.text.replace(/[*_`~]/g, '').trim() || '无标题';
      items.push({ id: b.id, level, text: clean });
    }
  }
  return items;
}
