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

/** Renumber all top-level numbered items sequentially (1., 2., 3., ...), preserving nested/indented lines. */
function renumberTopLevel(text: string): string {
  const lines = text.split('\n');
  let n = 0;
  let hasAnyNumbered = lines.some((l) => /^\d+\.\s/.test(l));
  return lines
    .map((line) => {
      if (!line.trim()) return line;
      if (/^\s+/.test(line)) return line; // keep indented sub-lines untouched
      const m = line.match(/^\d+\.\s*(.*)$/);
      if (m) {
        n += 1;
        return `${n}. ${m[1]}`;
      }
      if (!hasAnyNumbered) {
        n += 1;
        return `${n}. ${line}`;
      }
      return line;
    })
    .join('\n');
}

/** Find the last top-level item number before a given character offset. */
function lastNumberBefore(text: string, pos: number): number {
  const before = text.slice(0, pos).split('\n');
  for (let i = before.length - 1; i >= 0; i--) {
    const m = before[i].match(/^(\d+)\.\s/);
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
  const [preview, setPreview] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);
  const dirtyRef = useRef(false);
  const latestContentRef = useRef('');
  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let alive = true;
    setLoaded(false);
    setPreview(false);
    dirtyRef.current = false;
    void invoke<NotebookData>('project.notebook.read', { projectId: project.id })
      .then((res) => {
        if (!alive || !res) return;
        setContent(res.content ?? '');
        latestContentRef.current = res.content ?? '';
        setRelativePath(res.relativePath || 'NOTEBOOK.md');
        setSavedAt(res.updatedAt);
        setLoaded(true);
      })
      .catch(() => {
        if (alive) setLoaded(true);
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

    // If pasting onto an empty line (or empty notebook), auto-prefix next number!
    if (!linePrefix.trim() && !/^\d+\.\s/.test(pasted.trim())) {
      e.preventDefault();
      const nextNum = lastNumberBefore(content, start) + 1;
      const cleanPaste = pasted.trim().replace(/\r\n?/g, '\n');
      const indented = cleanPaste
        .split('\n')
        .map((l, idx) => (idx === 0 ? `${nextNum}. ${l}` : l.trim() ? `   ${l}` : ''))
        .join('\n');
      const suffix = content.slice(end).startsWith('\n') || !content.slice(end).trim() ? `\n${nextNum + 1}. ` : '';
      const rawNext = content.slice(0, start) + indented + suffix + content.slice(end);
      const renumbered = renumberTopLevel(rawNext);
      const nextCaret = start + indented.length + suffix.length;
      updateContent(renumbered, nextCaret);
    }
  };

  return (
    <section className="project-notebook" aria-label="项目共享笔记本">
      <header className="project-notebook-head">
        <div className="project-notebook-title">
          <NotebookPen size={14} />
          <strong>笔记本</strong>
          <code title={`保存位置：${relativePath}（本项目所有 AI 成员实时可见）`}>{relativePath}</code>
        </div>
        <div className="project-notebook-actions">
          <span className={`project-notebook-status ${saving ? 'saving' : ''}`}>
            {saving ? '保存中…' : savedAt ? <><Check size={11} />已保存</> : null}
          </span>
          <button
            type="button"
            className="icon-button"
            title="自动整理序号 (1, 2, 3…)"
            aria-label="自动整理序号"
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
          <div className="project-notebook-preview">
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
