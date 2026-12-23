import { useEffect, useRef, useState } from 'react';
import { Check, Eye, NotebookPen, Pencil } from 'lucide-react';
import type { Project } from '../shared/types';
import type { Invoke } from './ui';
import { Markdown } from './Markdown';

interface NotebookData {
  relativePath: string;
  content: string;
  updatedAt?: number;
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

  const handleChange = (nextText: string) => {
    setContent(nextText);
    latestContentRef.current = nextText;
    dirtyRef.current = true;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void flushSave(nextText);
    }, 550);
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
            {saving ? '保存中…' : savedAt ? <><Check size={11} />已同步</> : '全员可见'}
          </span>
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
            className="project-notebook-editor"
            value={content}
            onChange={(e) => handleChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                void flushSave(content);
              }
            }}
            placeholder="把讨论中有价值的结论、公式、要点或灵感直接复制粘贴到这里…&#10;&#10;自动保存到本项目目录，房间里所有 AI 成员都能实时看见。"
            spellCheck={false}
          />
        )}
      </div>
    </section>
  );
}
