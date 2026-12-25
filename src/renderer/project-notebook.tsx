import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Check, Eye, ListOrdered, NotebookPen, Pencil } from 'lucide-react';
import type { Project } from '../shared/types';
import type { Invoke } from './ui';
import { Markdown } from './Markdown';

interface NotebookData {
  relativePath: string;
  content: string;
  updatedAt?: number;
}

/** Auto-format & sequentially renumber notebook entries.
 * - For structured Markdown docs (containing headings or tables), preserves all headings, tables,
 *   bullets, blockquotes, code blocks, and prose untouched, and only renumbers each numbered-list
 *   block (`1. 2. 3. ...`) independently.
 * - For simple note lists (no headings/tables), auto-numbers all top-level lines cleanly.
 */
function formatNotebook(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n');
  const isStructuredDoc = /^(?:#{1,6}\s|\|)/m.test(normalized);
  const rawLines = normalized.split('\n');
  const out: string[] = [];
  let n = 0;
  let blankRun = 0;
  let inFence = false;
  let inNumberedList = false;

  for (const raw of rawLines) {
    const trimmedRight = raw.replace(/[ \t]+$/, '');
    if (/^```/.test(trimmedRight)) {
      inFence = !inFence;
      inNumberedList = false;
      n = 0;
      out.push(trimmedRight);
      blankRun = 0;
      continue;
    }
    if (inFence) {
      out.push(trimmedRight);
      continue;
    }
    if (!trimmedRight.trim()) {
      if (out.length > 0 && blankRun === 0) {
        out.push('');
        blankRun = 1;
      }
      continue;
    }
    blankRun = 0;

    // Indented sub-items or sub-lines -> normalize bullet style cleanly under parent item
    if (/^\s+/.test(trimmedRight)) {
      if (!isStructuredDoc || inNumberedList) {
        const subBullet = trimmedRight.match(/^\s*(?:[-*+•·])\s+(.*)$/);
        if (subBullet) {
          out.push(`   - ${subBullet[1].trim()}`);
        } else {
          out.push(`   ${trimmedRight.trim()}`);
        }
      } else {
        out.push(trimmedRight);
      }
      continue;
    }

    // Top-level numbered item -> clean sequential "N. ..."
    const topNum = trimmedRight.match(/^\d+[.)、]\s*(.*)$/);
    if (topNum) {
      inNumberedList = true;
      n += 1;
      const body = topNum[1].trim();
      out.push(body ? `${n}. ${body}` : `${n}. `);
      continue;
    }

    // In structured Markdown docs, leave headings, tables, bullets, blockquotes, and prose untouched
    if (isStructuredDoc) {
      inNumberedList = false;
      n = 0;
      out.push(trimmedRight);
      continue;
    }

    // Simple note list mode: preserve structural markers, auto-number bullets & plain note lines
    if (/^(?:#{1,6}\s|---+|\*\*\*+|\||>|[*_]{2})/.test(trimmedRight)) {
      out.push(trimmedRight);
      continue;
    }
    const topBullet = trimmedRight.match(/^(?:[-*+•·])\s+(.*)$/);
    if (topBullet) {
      n += 1;
      out.push(`${n}. ${topBullet[1].trim()}`);
      continue;
    }
    // Plain top-level note line -> auto-number cleanly
    n += 1;
    out.push(`${n}. ${trimmedRight.trim()}`);
  }

  // Drop trailing blank lines (keep a clean trailing empty marker if user just hit Enter)
  while (out.length > 1 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

const renumberTopLevel = formatNotebook;

/** Find the last top-level item number before a given character offset (stopping at Markdown headings). */
function lastNumberBefore(text: string, pos: number): number {
  const before = text.slice(0, pos).split('\n');
  for (let i = before.length - 1; i >= 0; i--) {
    const line = before[i];
    if (/^#{1,6}\s/.test(line)) return 0;
    const m = line.match(/^(\d+)\.\s/);
    if (m) return Number(m[1]);
  }
  return 0;
}

export function ProjectNotebook({
  project,
  invoke,
}: {
  project: Project;
  invoke: Invoke;
}) {
  const [content, setContent] = useState('');
  const [relativePath, setRelativePath] = useState('NOTEBOOK.md');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | undefined>();
  const [preview, setPreview] = useState(true);
  const timerRef = useRef<number | undefined>(undefined);
  const dirtyRef = useRef(false);
  const latestContentRef = useRef('');
  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let alive = true;
    setLoaded(false);
    dirtyRef.current = false;
    void invoke<NotebookData>('project.notebook.read', { projectId: project.id })
      .then((res) => {
        if (!alive || !res) return;
        const text = res.content ?? '';
        setContent(text);
        latestContentRef.current = text;
        setRelativePath(res.relativePath || 'NOTEBOOK.md');
        setSavedAt(res.updatedAt);
        setPreview(Boolean(text.trim()));
        setLoaded(true);
      })
      .catch(() => {
        if (alive) {
          setPreview(false);
          setLoaded(true);
        }
      });
    return () => {
      alive = false;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      if (dirtyRef.current) {
        void invoke('project.notebook.write', { projectId: project.id, content: latestContentRef.current }).catch(() => {});
      }
    };
  }, [project.id, invoke]);

  const flushSave = async (nextText: string) => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
    setSaving(true);
    try {
      const res = await invoke<{ relativePath: string; updatedAt: number }>('project.notebook.write', {
        projectId: project.id,
        content: nextText,
      });
      dirtyRef.current = false;
      window.dispatchEvent(new Event('fountain:notebook-saved'));
      if (res?.relativePath) setRelativePath(res.relativePath);
      setSavedAt(res?.updatedAt ?? Date.now());
    } finally {
      setSaving(false);
    }
  };

  const updateContent = (nextText: string, caretPos?: number) => {
    setContent(nextText);
    latestContentRef.current = nextText;
    dirtyRef.current = true;
    if (caretPos !== undefined) {
      requestAnimationFrame(() => {
        editorRef.current?.setSelectionRange(caretPos, caretPos);
      });
    }
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void flushSave(nextText);
    }, 550);
  };

  const handleFocus = () => {
    if (!content.trim()) {
      updateContent('1. ', 3);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void flushSave(content);
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const lineStart = content.lastIndexOf('\n', start - 1) + 1;
      const lineEndRaw = content.indexOf('\n', start);
      const lineEnd = lineEndRaw === -1 ? content.length : lineEndRaw;
      const currentLine = content.slice(lineStart, lineEnd);

      const numMatch = currentLine.match(/^(\d+)\.\s*(.*)$/);
      if (numMatch) {
        e.preventDefault();
        const curNum = Number(numMatch[1]);
        const body = numMatch[2];
        // Pressing Enter on an empty "N. " line clears that empty marker cleanly
        if (!body.trim() && start === lineEnd) {
          const nextText = content.slice(0, lineStart) + content.slice(lineEnd);
          updateContent(renumberTopLevel(nextText), lineStart);
          return;
        }
        const prefix = `\n${curNum + 1}. `;
        const rawNext = content.slice(0, start) + prefix + content.slice(end);
        const renumbered = renumberTopLevel(rawNext);
        const nextCaret = start + prefix.length;
        updateContent(renumbered, nextCaret);
      }
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData('text/plain');
    if (!pasted) return;
    const el = e.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const lineStart = content.lastIndexOf('\n', start - 1) + 1;
    const linePrefix = content.slice(lineStart, start);
    const emptyLine = !linePrefix.trim();
    const emptyNumPrefix = /^\d+\.\s+$/.test(linePrefix);

    // Pasting onto an empty line or empty "N. " marker: group the pasted block cleanly under one entry
    if (emptyLine || emptyNumPrefix) {
      e.preventDefault();
      const replaceStart = emptyNumPrefix ? lineStart : start;
      const nextNum = emptyNumPrefix
        ? Number(linePrefix.match(/^(\d+)\./)?.[1] ?? lastNumberBefore(content, lineStart) + 1)
        : lastNumberBefore(content, start) + 1;
      const cleanPaste = pasted.trim().replace(/\r\n?/g, '\n');
      const lines = cleanPaste.split('\n');
      // If the pasted text itself is a multi-item numbered list (starts with 1. and has 2. ...),
      // promote each top-level numbered item to sequential notebook entries (N., N+1., N+2., ...)
      // while keeping all descriptive lines indented under their respective item.
      const isMultiNumbered =
        /^1[.)、]\s+/.test(lines[0] ?? '') &&
        lines.some((l, i) => i > 0 && /^2[.)、]\s+/.test(l));
      let curNum = nextNum;
      const indented = isMultiNumbered
        ? lines
            .map((l, idx) => {
              const numM = l.match(/^(\d+)[.)、]\s+(.*)$/);
              if (numM) {
                const n = idx === 0 ? curNum : ++curNum;
                return `${n}. ${numM[2].trim()}`;
              }
              return l.trim() ? `   ${l.trimStart()}` : '';
            })
            .join('\n')
        : lines
            .map((l, idx) => {
              if (idx === 0) return `${nextNum}. ${l.replace(/^\d+[.)、]\s*/, '').trim()}`;
              return l.trim() ? `   ${l.trimStart()}` : '';
            })
            .join('\n');
      const suffix = content.slice(end).startsWith('\n') || !content.slice(end).trim() ? `\n${curNum + 1}. ` : '';
      const rawNext = content.slice(0, replaceStart) + indented + suffix + content.slice(end);
      const renumbered = renumberTopLevel(rawNext);
      const nextCaret = replaceStart + indented.length + suffix.length;
      updateContent(renumbered, nextCaret);
    }
  };

  const handleBlur = () => {
    if (!content.trim()) return;
    // Don't auto-renumber structured Markdown documents with headings or tables on blur
    if (/^(?:#{1,6}\s|\|)/m.test(content)) return;
    const formatted = formatNotebook(content);
    if (formatted !== content) {
      updateContent(formatted);
      void flushSave(formatted);
    }
  };

  return (
    <section className="project-notebook" aria-label="项目共享笔记本">
      <header className="project-notebook-head">
        <div className="project-notebook-title" title={relativePath}>
          <NotebookPen size={14} />
          <strong>笔记本</strong>
        </div>
        <div className="project-notebook-actions">
          <span className={`project-notebook-status ${saving ? 'saving' : ''}`}>
            {saving ? '保存中…' : savedAt ? <><Check size={11} />已保存</> : null}
          </span>
          <button
            type="button"
            className="icon-button"
            title="一键排版并整理序号"
            aria-label="一键排版并整理序号"
            onClick={() => {
              const next = renumberTopLevel(content);
              updateContent(next);
              void flushSave(next);
            }}
          >
            <ListOrdered size={13} />
          </button>
          <button
            type="button"
            className="icon-button"
            title={preview ? '切换回编辑模式' : '预览 Markdown'}
            aria-label={preview ? '编辑笔记本' : '预览笔记本'}
            onClick={() => setPreview((v) => !v)}
          >
            {preview ? <Pencil size={13} /> : <Eye size={13} />}
          </button>
        </div>
      </header>

      <div className="project-notebook-body">
        {!loaded ? (
          <div className="project-notebook-loading">正在读取笔记本…</div>
        ) : preview ? (
          <div
            className="project-notebook-preview"
            onDoubleClick={() => {
              setPreview(false);
              requestAnimationFrame(() => editorRef.current?.focus());
            }}
            title="双击进入编辑模式"
          >
            {content.trim() ? (
              <Markdown text={content} />
            ) : (
              <div className="ui-empty-card">
                <NotebookPen size={18} />
                <strong>笔记本还是空的</strong>
              </div>
            )}
          </div>
        ) : (
          <textarea
            ref={editorRef}
            className="project-notebook-editor"
            value={content}
            onFocus={handleFocus}
            onBlur={handleBlur}
            onChange={(e) => updateContent(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder=""
            spellCheck={false}
          />
        )}
      </div>
    </section>
  );
}
