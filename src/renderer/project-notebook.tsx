import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Code,
  Code2,
  Copy,
  FileCode2,
  GripVertical,
  Highlighter,
  ImagePlus,
  Italic,
  Lightbulb,
  List,
  ListOrdered,
  ListTree,
  Minus,
  NotebookPen,
  Pencil,
  Plus,
  Quote,
  Redo2,
  Search,
  Strikethrough,
  Table2,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { Project } from '../shared/types';
import type { Invoke } from './ui';
import { Markdown } from './Markdown';
import {
  createBlock,
  extractOutline,
  parseMarkdownToBlocks,
  serializeBlocksToMarkdown,
  type BlockType,
  type CalloutTone,
  type NotebookBlock,
} from './feishu-notebook-blocks';
import './feishu-notebook.css';

interface NotebookData {
  relativePath: string;
  content: string;
  updatedAt?: number;
}

const notebookImageCache = new Map<string, string>();

const BLOCK_TYPE_OPTIONS: { type: BlockType; label: string; tag: string; keywords: string }[] = [
  { type: 'h1', label: '一级标题', tag: 'H1', keywords: 'h1 title heading 标题 一级' },
  { type: 'h2', label: '二级标题', tag: 'H2', keywords: 'h2 title heading 标题 二级' },
  { type: 'h3', label: '三级标题', tag: 'H3', keywords: 'h3 title heading 标题 三级' },
  { type: 'h4', label: '四级标题', tag: 'H4', keywords: 'h4 title heading 标题 四级' },
  { type: 'paragraph', label: '正文', tag: 'T', keywords: 'text paragraph 正文 段落' },
  { type: 'bullet', label: '无序列表', tag: '•', keywords: 'bullet ul list 无序 列表' },
  { type: 'numbered', label: '有序列表', tag: '1.', keywords: 'number ol list 有序 编号 列表' },
  { type: 'todo', label: '待办清单', tag: '☑', keywords: 'todo task check 待办 清单 复选框' },
  { type: 'quote', label: '引用块', tag: '❝', keywords: 'quote 引用' },
  { type: 'callout', label: '高亮提示块', tag: '💡', keywords: 'callout tip note 高亮 提示 卡片' },
  { type: 'code', label: '代码块', tag: '</>', keywords: 'code 代码' },
  { type: 'table', label: '表格', tag: '⊞', keywords: 'table 表格' },
  { type: 'divider', label: '分割线', tag: '—', keywords: 'divider hr line 分割线' },
  { type: 'image', label: '插入图片 / 截图', tag: '🖼', keywords: 'image img pic screenshot 图片 截图' },
];

const CALLOUT_THEMES: { tone: CalloutTone; icon: string; label: string }[] = [
  { tone: 'blue', icon: 'ℹ️', label: '信息蓝' },
  { tone: 'green', icon: '💡', label: '提示绿' },
  { tone: 'purple', icon: '📌', label: '重点紫' },
  { tone: 'amber', icon: '⚠️', label: '注意黄' },
];

const DEFAULT_TABLE_MD = '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |';

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

function autoResizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.max(22, el.scrollHeight)}px`;
}

function NotebookImage({
  projectId,
  target,
  label,
  invoke,
  onZoom,
  hideCaption = false,
  widthPct,
}: {
  projectId: string;
  target: string;
  label: string;
  invoke: Invoke;
  onZoom: (src: string, title: string) => void;
  hideCaption?: boolean;
  widthPct?: number;
}) {
  const cacheKey = `${projectId}:${target}`;
  const [src, setSrc] = useState<string | undefined>(() => notebookImageCache.get(cacheKey));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!target) {
      setFailed(true);
      return;
    }
    if (notebookImageCache.has(cacheKey)) {
      setSrc(notebookImageCache.get(cacheKey));
      setFailed(false);
      return;
    }
    let alive = true;
    setFailed(false);
    const tryRead = (pathToTry: string) =>
      invoke<{ media?: { kind?: string; mime?: string; base64?: string }; embedded?: { kind?: string; mime?: string; base64?: string }; kind?: string; mime?: string; base64?: string }>('project.document.read', {
        projectId,
        target: pathToTry,
      });
    const cleanTarget = target.replace(/^\.?\//, '');
    const candidates = [target, `02_Reviews_and_Debug/${cleanTarget}`, `01_Drafts_and_Code/${cleanTarget}`];
    (async () => {
      for (const candidate of candidates) {
        if (!alive) return;
        try {
          const res = await tryRead(candidate);
          if (!alive) return;
          const emb = res?.media ?? res?.embedded ?? (res?.kind === 'image' ? res : undefined);
          if (emb?.kind === 'image' && emb.base64) {
            const url = `data:${emb.mime || 'image/png'};base64,${emb.base64}`;
            notebookImageCache.set(cacheKey, url);
            setSrc(url);
            return;
          }
        } catch {}
      }
      if (alive) setFailed(true);
    })();
    return () => {
      alive = false;
    };
  }, [cacheKey, projectId, target, invoke]);

  if (failed) {
    return <span className="md-image-chip" title={target}>🖼️ {label || '图片'}</span>;
  }
  if (!src) {
    return <span className="md-image-chip">🖼️ 加载图片中…</span>;
  }
  const cleanLabel = label && label !== '截图' ? label : '';
  return (
    <figure className="notebook-img-wrap" style={widthPct ? { width: `${widthPct}%` } : undefined}>
      <img
        className="notebook-img"
        src={src}
        alt={label || '笔记本截图'}
        title="点击放大查看"
        style={widthPct ? { width: '100%' } : undefined}
        onClick={(e) => {
          e.stopPropagation();
          onZoom(src, cleanLabel || target.split(/[\\/]/).pop() || '截图');
        }}
      />
      {!hideCaption && cleanLabel && <figcaption className="notebook-img-caption">{cleanLabel}</figcaption>}
    </figure>
  );
}

export function ProjectNotebook({
  project,
  invoke,
}: {
  project: Project;
  invoke: Invoke;
}) {
  const [blocks, setBlocks] = useState<NotebookBlock[]>(() => [createBlock('paragraph', '')]);
  const [sourceText, setSourceText] = useState('');
  const [sourceMode, setSourceMode] = useState(false);
  const [relativePath, setRelativePath] = useState('NOTEBOOK.md');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | undefined>();
  const [copiedAll, setCopiedAll] = useState(false);

  // Feishu outline sidebar: pinned full TOC vs collapsed iconic mini-bars (hover to peek)
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [miniHover, setMiniHover] = useState(false);
  const [activeHeadingId, setActiveHeadingId] = useState<string>('');
  const [flashBlockId, setFlashBlockId] = useState<string>('');

  // Editing & menus
  const [activeId, setActiveId] = useState<string | null>(null);
  const [menuBlockId, setMenuBlockId] = useState<string | null>(null);
  const [slashState, setSlashState] = useState<{ blockId: string; query: string; index: number } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);

  // In-doc search (Ctrl+F)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchIdx, setSearchIdx] = useState(0);

  // Undo / Redo stacks (stores serialized Markdown snapshots)
  const undoStackRef = useRef<string[]>([]);
  const redoStackRef = useRef<string[]>([]);
  const [historyVersion, setHistoryVersion] = useState(0);

  const timerRef = useRef<number | undefined>(undefined);
  const dirtyRef = useRef(false);
  const latestMarkdownRef = useRef('');
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const blockElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const inputElsRef = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const outline = useMemo(() => extractOutline(blocks), [blocks]);

  const stats = useMemo(() => {
    const plain = blocks.map((b) => b.text).join(' ').replace(/\s+/g, '');
    const todos = blocks.filter((b) => b.type === 'todo');
    const doneTodos = todos.filter((b) => b.checked).length;
    return { chars: plain.length, blocks: blocks.length, todos: todos.length, doneTodos };
  }, [blocks]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [] as string[];
    return blocks.filter((b) => b.text.toLowerCase().includes(q)).map((b) => b.id);
  }, [blocks, searchQuery]);

  // Load notebook when switching project
  useEffect(() => {
    let alive = true;
    setLoaded(false);
    setSourceMode(false);
    setActiveId(null);
    setMenuBlockId(null);
    setSlashState(null);
    undoStackRef.current = [];
    redoStackRef.current = [];
    dirtyRef.current = false;

    void invoke<NotebookData>('project.notebook.read', { projectId: project.id })
      .then((res) => {
        if (!alive || !res) return;
        const text = res.content ?? '';
        const parsed = parseMarkdownToBlocks(text);
        setBlocks(parsed);
        setSourceText(text);
        latestMarkdownRef.current = text;
        setRelativePath(res.relativePath || 'NOTEBOOK.md');
        setSavedAt(res.updatedAt);
        const headings = extractOutline(parsed);
        setActiveHeadingId(headings[0]?.id ?? '');
        // Auto-open outline when doc has 2+ headings on wider viewports, else keep clean mini-bars
        setOutlineOpen(headings.length >= 2 && window.innerWidth >= 1200);
        setLoaded(true);
      })
      .catch(() => {
        if (alive) setLoaded(true);
      });

    return () => {
      alive = false;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      if (dirtyRef.current) {
        void invoke('project.notebook.write', { projectId: project.id, content: latestMarkdownRef.current }).catch(() => {});
      }
    };
  }, [project.id, invoke]);

  // Close menus / lightbox on Escape or outside click
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightbox) setLightbox(null);
        else if (slashState) setSlashState(null);
        else if (menuBlockId) setMenuBlockId(null);
        else if (searchOpen) setSearchOpen(false);
      }
    };
    const onClick = () => {
      setMenuBlockId(null);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick);
    };
  }, [lightbox, slashState, menuBlockId, searchOpen]);

  // Focus & auto-resize active block textarea
  useEffect(() => {
    if (!activeId || sourceMode) return;
    const el = inputElsRef.current.get(activeId);
    if (el) {
      autoResizeTextarea(el);
      if (document.activeElement !== el) el.focus();
    }
  }, [activeId, sourceMode, blocks]);

  // ScrollSpy for outline active heading
  useEffect(() => {
    const container = canvasRef.current;
    if (!container || !outline.length) return;
    const onScroll = () => {
      const containerTop = container.getBoundingClientRect().top;
      let current = outline[0]?.id ?? '';
      for (const item of outline) {
        const el = blockElsRef.current.get(item.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top - containerTop <= 48) {
          current = item.id;
        } else {
          break;
        }
      }
      setActiveHeadingId(current);
    };
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => container.removeEventListener('scroll', onScroll);
  }, [outline]);

  const flushSave = useCallback(
    async (markdown: string) => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = undefined;
      }
      setSaving(true);
      try {
        const res = await invoke<{ relativePath: string; updatedAt: number }>('project.notebook.write', {
          projectId: project.id,
          content: markdown,
        });
        dirtyRef.current = false;
        window.dispatchEvent(new Event('fountain:notebook-saved'));
        if (res?.relativePath) setRelativePath(res.relativePath);
        setSavedAt(res?.updatedAt ?? Date.now());
      } finally {
        setSaving(false);
      }
    },
    [invoke, project.id],
  );

  const scheduleSave = useCallback(
    (markdown: string) => {
      latestMarkdownRef.current = markdown;
      dirtyRef.current = true;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        void flushSave(markdown);
      }, 500);
    },
    [flushSave],
  );

  const commitBlocks = useCallback(
    (updater: (prev: NotebookBlock[]) => NotebookBlock[], recordUndo = true) => {
      setBlocks((prev) => {
        const prevMd = latestMarkdownRef.current;
        const next = updater(prev);
        const safe = next.length ? next : [createBlock('paragraph', '')];
        const nextMd = serializeBlocksToMarkdown(safe);
        if (recordUndo && nextMd !== prevMd) {
          undoStackRef.current.push(prevMd);
          if (undoStackRef.current.length > 60) undoStackRef.current.shift();
          redoStackRef.current = [];
          setHistoryVersion((v) => v + 1);
        }
        setSourceText(nextMd);
        scheduleSave(nextMd);
        return safe;
      });
    },
    [scheduleSave],
  );

  const handleUndo = useCallback(() => {
    if (!undoStackRef.current.length) return;
    const prevMd = undoStackRef.current.pop()!;
    redoStackRef.current.push(latestMarkdownRef.current);
    setHistoryVersion((v) => v + 1);
    const parsed = parseMarkdownToBlocks(prevMd);
    setBlocks(parsed);
    setSourceText(prevMd);
    scheduleSave(prevMd);
  }, [scheduleSave]);

  const handleRedo = useCallback(() => {
    if (!redoStackRef.current.length) return;
    const nextMd = redoStackRef.current.pop()!;
    undoStackRef.current.push(latestMarkdownRef.current);
    setHistoryVersion((v) => v + 1);
    const parsed = parseMarkdownToBlocks(nextMd);
    setBlocks(parsed);
    setSourceText(nextMd);
    scheduleSave(nextMd);
  }, [scheduleSave]);

  const jumpToBlock = useCallback((id: string) => {
    const el = blockElsRef.current.get(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setActiveHeadingId(id);
    setFlashBlockId(id);
    window.setTimeout(() => setFlashBlockId((cur) => (cur === id ? '' : cur)), 1100);
  }, []);

  // Insert screenshot / uploaded images
  const insertImageFiles = useCallback(
    async (files: File[], afterBlockId?: string | null) => {
      const images = files.filter((f) => f.type.startsWith('image/'));
      if (!images.length) return;
      setSaving(true);
      try {
        const newBlocks: NotebookBlock[] = [];
        for (const file of images) {
          const dataUrl = await readFileAsDataUrl(file);
          const res = await invoke<{ relativePath: string }>('project.notebook.saveImage', {
            projectId: project.id,
            dataUrl,
            fileName: file.name || undefined,
          });
          if (res?.relativePath) {
            notebookImageCache.set(`${project.id}:${res.relativePath}`, dataUrl);
            newBlocks.push(createBlock('image', '截图', { alt: '截图', src: res.relativePath }));
          }
        }
        if (!newBlocks.length) return;
        if (sourceMode) {
          const snippet = newBlocks.map((b) => `![${b.alt ?? '截图'}](${b.src ?? ''})`).join('\n');
          const nextMd = `${latestMarkdownRef.current.replace(/\s+$/, '')}\n\n${snippet}\n`;
          setSourceText(nextMd);
          setBlocks(parseMarkdownToBlocks(nextMd));
          await flushSave(nextMd);
        } else {
          let nextMd = '';
          setBlocks((prev) => {
            const idx = afterBlockId ? prev.findIndex((b) => b.id === afterBlockId) : prev.length - 1;
            const insertAt = idx >= 0 ? idx + 1 : prev.length;
            const next = [...prev.slice(0, insertAt), ...newBlocks, ...prev.slice(insertAt)];
            nextMd = serializeBlocksToMarkdown(next);
            undoStackRef.current.push(latestMarkdownRef.current);
            redoStackRef.current = [];
            setHistoryVersion((v) => v + 1);
            setSourceText(nextMd);
            return next;
          });
          if (nextMd) {
            latestMarkdownRef.current = nextMd;
            await flushSave(nextMd);
          }
        }
      } catch {
        // invoke already reports error toast
      } finally {
        setSaving(false);
      }
    },
    [flushSave, invoke, project.id, sourceMode],
  );

  const activeBlock = useMemo(() => blocks.find((b) => b.id === activeId) ?? null, [blocks, activeId]);

  // Apply inline wrap formatting (Bold / Italic / Strike / Code / Highlight)
  const wrapSelection = useCallback(
    (prefix: string, suffix = prefix) => {
      if (!activeId) return;
      const el = inputElsRef.current.get(activeId);
      if (!el) return;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      const value = el.value;
      const selected = value.slice(start, end) || '文字';
      const nextValue = value.slice(0, start) + prefix + selected + suffix + value.slice(end);
      commitBlocks((prev) => prev.map((b) => (b.id === activeId ? { ...b, text: nextValue } : b)));
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
      });
    },
    [activeId, commitBlocks],
  );

  // Convert or insert block type from toolbar / slash menu
  const applyBlockType = useCallback(
    (blockId: string, type: BlockType, stripSlash = false) => {
      if (type === 'image') {
        if (stripSlash) {
          commitBlocks((prev) => prev.map((b) => (b.id === blockId ? { ...b, text: '' } : b)));
        }
        setSlashState(null);
        setMenuBlockId(null);
        fileInputRef.current?.click();
        return;
      }
      commitBlocks((prev) =>
        prev.map((b) => {
          if (b.id !== blockId) return b;
          const nextText = stripSlash ? '' : type === 'table' && !b.text.trim() ? DEFAULT_TABLE_MD : b.text;
          return {
            ...b,
            type,
            text: type === 'divider' ? '' : nextText,
            ...(type === 'todo' ? { checked: b.checked ?? false } : {}),
            ...(type === 'callout' ? { tone: b.tone ?? 'blue', icon: b.icon ?? '💡' } : {}),
            ...(type === 'code' ? { lang: b.lang ?? '' } : {}),
          };
        }),
      );
      setSlashState(null);
      setMenuBlockId(null);
      if (type !== 'divider') {
        setActiveId(blockId);
      }
    },
    [commitBlocks],
  );

  const insertBlockAfter = useCallback(
    (afterId: string | null, type: BlockType = 'paragraph', initialText = '') => {
      if (type === 'image') {
        fileInputRef.current?.click();
        return;
      }
      const nb = createBlock(type, type === 'table' && !initialText ? DEFAULT_TABLE_MD : initialText);
      commitBlocks((prev) => {
        if (!afterId) return [...prev, nb];
        const idx = prev.findIndex((b) => b.id === afterId);
        if (idx < 0) return [...prev, nb];
        return [...prev.slice(0, idx + 1), nb, ...prev.slice(idx + 1)];
      });
      if (type !== 'divider') {
        setActiveId(nb.id);
      }
    },
    [commitBlocks],
  );

  const deleteBlock = useCallback(
    (id: string) => {
      setMenuBlockId(null);
      let nextFocus: string | null = null;
      commitBlocks((prev) => {
        const idx = prev.findIndex((b) => b.id === id);
        if (idx > 0) nextFocus = prev[idx - 1].id;
        else if (prev.length > 1) nextFocus = prev[1].id;
        return prev.filter((b) => b.id !== id);
      });
      setActiveId(nextFocus);
    },
    [commitBlocks],
  );

  const moveBlock = useCallback(
    (fromId: string, toId: string) => {
      if (fromId === toId) return;
      commitBlocks((prev) => {
        const fromIdx = prev.findIndex((b) => b.id === fromId);
        const toIdx = prev.findIndex((b) => b.id === toId);
        if (fromIdx < 0 || toIdx < 0) return prev;
        const copy = [...prev];
        const [moved] = copy.splice(fromIdx, 1);
        copy.splice(toIdx, 0, moved);
        return copy;
      });
    },
    [commitBlocks],
  );

  const moveBlockByOffset = useCallback(
    (id: string, delta: -1 | 1) => {
      setMenuBlockId(null);
      commitBlocks((prev) => {
        const idx = prev.findIndex((b) => b.id === id);
        const nextIdx = idx + delta;
        if (idx < 0 || nextIdx < 0 || nextIdx >= prev.length) return prev;
        const copy = [...prev];
        const [item] = copy.splice(idx, 1);
        copy.splice(nextIdx, 0, item);
        return copy;
      });
    },
    [commitBlocks],
  );

  const duplicateBlock = useCallback(
    (id: string) => {
      setMenuBlockId(null);
      commitBlocks((prev) => {
        const idx = prev.findIndex((b) => b.id === id);
        if (idx < 0) return prev;
        const clone = createBlock(prev[idx].type, prev[idx].text, {
          checked: prev[idx].checked,
          lang: prev[idx].lang,
          alt: prev[idx].alt,
          src: prev[idx].src,
          tone: prev[idx].tone,
          icon: prev[idx].icon,
        });
        return [...prev.slice(0, idx + 1), clone, ...prev.slice(idx + 1)];
      });
    },
    [commitBlocks],
  );

  // Live Feishu Markdown shortcuts as you type
  const handleBlockChange = (block: NotebookBlock, value: string, el: HTMLTextAreaElement) => {
    autoResizeTextarea(el);

    // Check slash command trigger in paragraph blocks
    if (block.type === 'paragraph' && value.startsWith('/')) {
      setSlashState({ blockId: block.id, query: value.slice(1).trim(), index: 0 });
    } else if (slashState?.blockId === block.id) {
      setSlashState(null);
    }

    // Feishu live prefix shortcuts on paragraph blocks
    if (block.type === 'paragraph') {
      const shortcuts: [RegExp, BlockType, Partial<NotebookBlock>?][] = [
        [/^#\s(.*)$/, 'h1'],
        [/^##\s(.*)$/, 'h2'],
        [/^###\s(.*)$/, 'h3'],
        [/^####\s(.*)$/, 'h4'],
        [/^[-*]\s(.*)$/, 'bullet'],
        [/^1\.\s(.*)$/, 'numbered'],
        [/^(?:\[\]|\[ \])\s(.*)$/, 'todo', { checked: false }],
        [/^\[x\]\s(.*)$/i, 'todo', { checked: true }],
        [/^>\s(.*)$/, 'quote'],
      ];
      for (const [re, nextType, extra] of shortcuts) {
        const m = value.match(re);
        if (m) {
          commitBlocks((prev) =>
            prev.map((b) => (b.id === block.id ? { ...b, type: nextType, text: m[1], ...extra } : b)),
          );
          return;
        }
      }
      if (value === '---' || value === '***') {
        const nextPara = createBlock('paragraph', '');
        commitBlocks((prev) => {
          const idx = prev.findIndex((b) => b.id === block.id);
          if (idx < 0) return prev;
          const copy = [...prev];
          copy[idx] = { ...block, type: 'divider', text: '' };
          copy.splice(idx + 1, 0, nextPara);
          return copy;
        });
        setActiveId(nextPara.id);
        return;
      }
      if (value === '```') {
        commitBlocks((prev) =>
          prev.map((b) => (b.id === block.id ? { ...b, type: 'code', lang: '', text: '' } : b)),
        );
        return;
      }
    }

    commitBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, text: value } : b)), false);
  };

  const slashFiltered = useMemo(() => {
    if (!slashState) return [];
    const q = slashState.query.toLowerCase();
    if (!q) return BLOCK_TYPE_OPTIONS;
    return BLOCK_TYPE_OPTIONS.filter(
      (opt) => opt.label.toLowerCase().includes(q) || opt.keywords.toLowerCase().includes(q),
    );
  }, [slashState]);

  const handleBlockKeyDown = (block: NotebookBlock, idx: number, e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Slash menu navigation
    if (slashState?.blockId === block.id && slashFiltered.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashState((s) => (s ? { ...s, index: (s.index + 1) % slashFiltered.length } : null));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashState((s) => (s ? { ...s, index: (s.index - 1 + slashFiltered.length) % slashFiltered.length } : null));
        return;
      }
      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
        e.preventDefault();
        const chosen = slashFiltered[slashState.index % slashFiltered.length];
        if (chosen) applyBlockType(block.id, chosen.type, true);
        return;
      }
    }

    // Inline formatting shortcuts
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 's') {
        e.preventDefault();
        void flushSave(latestMarkdownRef.current);
        return;
      }
      if (k === 'b') {
        e.preventDefault();
        wrapSelection('**');
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        wrapSelection('*');
        return;
      }
      if (k === 'e') {
        e.preventDefault();
        wrapSelection('`');
        return;
      }
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (k === 'u') {
        e.preventDefault();
        commitBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, content: '' } : b)));
        return;
      }
      if (k === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
        return;
      }
    }

    // Multi-line blocks (code / table) allow normal Enter
    if (block.type === 'code' || block.type === 'table') return;

    // Enter: split block or continue list
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart ?? block.text.length;
      const end = el.selectionEnd ?? block.text.length;

      // Empty list/todo/quote/heading -> convert back to paragraph on Enter (Feishu behavior)
      if (!block.text.trim() && block.type !== 'paragraph') {
        commitBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, type: 'paragraph' } : b)));
        return;
      }

      const before = block.text.slice(0, start);
      const after = block.text.slice(end);
      const nextType: BlockType =
        block.type === 'bullet' || block.type === 'numbered' || block.type === 'todo'
          ? block.type
          : 'paragraph';
      const newBlock = createBlock(nextType, after);

      commitBlocks((prev) => {
        const copy = [...prev];
        copy[idx] = { ...block, text: before };
        copy.splice(idx + 1, 0, newBlock);
        return copy;
      });
      setActiveId(newBlock.id);
      return;
    }

    // Backspace at start of block: revert special block to paragraph, or merge with previous block
    if (e.key === 'Backspace' && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) {
      if (block.type !== 'paragraph') {
        e.preventDefault();
        commitBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, type: 'paragraph' } : b)));
        return;
      }
      if (idx > 0) {
        const prevBlock = blocks[idx - 1];
        if (prevBlock.type === 'divider' || prevBlock.type === 'image') {
          e.preventDefault();
          deleteBlock(prevBlock.id);
          return;
        }
        e.preventDefault();
        const mergedText = prevBlock.text + block.text;
        commitBlocks((prev) => {
          const copy = [...prev];
          copy[idx - 1] = { ...prevBlock, text: mergedText };
          copy.splice(idx, 1);
          return copy;
        });
        setActiveId(prevBlock.id);
        return;
      }
    }

    // ArrowUp / ArrowDown across adjacent blocks
    if (e.key === 'ArrowUp' && e.currentTarget.selectionStart === 0 && idx > 0) {
      e.preventDefault();
      setActiveId(blocks[idx - 1].id);
    } else if (e.key === 'ArrowDown' && e.currentTarget.selectionStart === block.text.length && idx < blocks.length - 1) {
      e.preventDefault();
      setActiveId(blocks[idx + 1].id);
    }
  };

  // Container paste & drop for screenshots (works in any mode)
  const handleContainerPaste = (e: ClipboardEvent<HTMLElement>) => {
    const imageFiles = Array.from(e.clipboardData.items || [])
      .filter((item) => item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (imageFiles.length > 0) {
      e.preventDefault();
      void insertImageFiles(imageFiles, activeId);
      return;
    }
    // Multi-line Markdown paste into an empty paragraph block -> auto-parse into rich Feishu blocks!
    if (!sourceMode && activeBlock && activeBlock.type === 'paragraph' && !activeBlock.text.trim()) {
      const text = e.clipboardData.getData('text/plain');
      if (text && text.includes('\n')) {
        e.preventDefault();
        const parsed = parseMarkdownToBlocks(text);
        commitBlocks((prev) => {
          const idx = prev.findIndex((b) => b.id === activeBlock.id);
          if (idx < 0) return [...prev, ...parsed];
          return [...prev.slice(0, idx), ...parsed, ...prev.slice(idx + 1)];
        });
        setActiveId(parsed[parsed.length - 1]?.id ?? null);
      }
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    const imageFiles = Array.from(e.dataTransfer.files || []).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length > 0) {
      e.preventDefault();
      void insertImageFiles(imageFiles, activeId);
    }
  };

  const handleContainerKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'f') {
      e.preventDefault();
      setSearchOpen(true);
      requestAnimationFrame(() => searchInputRef.current?.focus());
      return;
    }
    if (k === 's') {
      e.preventDefault();
      void flushSave(latestMarkdownRef.current);
      return;
    }
    if (k === 'z' && !e.shiftKey) {
      e.preventDefault();
      handleUndo();
      return;
    }
    if (k === 'y' || (k === 'z' && e.shiftKey)) {
      e.preventDefault();
      handleRedo();
      return;
    }
  };

  const toggleSourceMode = () => {
    if (sourceMode) {
      const parsed = parseMarkdownToBlocks(sourceText);
      setBlocks(parsed);
      setSourceMode(false);
    } else {
      setSourceText(serializeBlocksToMarkdown(blocks));
      setSourceMode(true);
      setActiveId(null);
    }
  };

  // Compute sequential number for numbered list items
  const numberedIndices = useMemo(() => {
    const map = new Map<string, number>();
    let n = 0;
    for (const b of blocks) {
      if (b.type === 'numbered') {
        n += 1;
        map.set(b.id, n);
      } else {
        n = 0;
      }
    }
    return map;
  }, [blocks]);

  const cycleCalloutTone = (block: NotebookBlock) => {
    const curIdx = CALLOUT_THEMES.findIndex((t) => t.tone === (block.tone ?? 'blue'));
    const next = CALLOUT_THEMES[(curIdx + 1) % CALLOUT_THEMES.length];
    commitBlocks((prev) =>
      prev.map((b) => (b.id === block.id ? { ...b, tone: next.tone, icon: next.icon } : b)),
    );
  };

  const renderOutlineList = () => (
    <div className="feishu-nb-outline-list">
      {outline.length === 0 ? (
        <div className="feishu-nb-outline-empty">
          输入 <code># </code> 或选择 H1–H4 添加标题后，目录大纲会自动出现在这里。
        </div>
      ) : (
        outline.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`feishu-nb-outline-item lv-${item.level} ${activeHeadingId === item.id ? 'active' : ''}`}
            title={item.text}
            onClick={() => {
              jumpToBlock(item.id);
              setMiniHover(false);
            }}
          >
            {item.text}
          </button>
        ))
      )}
    </div>
  );

  return (
    <section
      className="feishu-nb"
      aria-label="飞书风格项目共享笔记本"
      tabIndex={-1}
      onPaste={handleContainerPaste}
      onKeyDown={handleContainerKeyDown}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.items || []).some((i) => i.type.startsWith('image/'))) e.preventDefault();
      }}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = '';
          if (files.length) void insertImageFiles(files, activeId);
        }}
      />

      {/* ── Header ── */}
      <header className="feishu-nb-head">
        <div className="feishu-nb-title" title={`${relativePath} · ${stats.chars} 字 · ${stats.blocks} 块`}>
          <NotebookPen size={14} />
          <strong>笔记本</strong>
          <span style={{ fontSize: 11, color: 'var(--ink-3)', fontWeight: 400 }}>
            {stats.chars}字{stats.todos > 0 ? ` · 待办 ${stats.doneTodos}/${stats.todos}` : ''}
          </span>
        </div>
        <div className="feishu-nb-actions">
          <span className={`feishu-nb-status ${saving ? 'saving' : ''}`}>
            {saving ? '保存中…' : savedAt ? <><Check size={11} />已保存</> : null}
          </span>
          <button
            type="button"
            className={`icon-button ${outlineOpen ? 'active' : ''}`}
            title={outlineOpen ? '收起目录大纲（保留缩略线）' : '展开固定目录大纲'}
            aria-label="切换目录大纲"
            onClick={() => setOutlineOpen((v) => !v)}
          >
            <ListTree size={13} />
          </button>
          <button
            type="button"
            className={`icon-button ${searchOpen ? 'active' : ''}`}
            title="文档内搜索 (Ctrl+F)"
            aria-label="搜索笔记本"
            onClick={() => {
              setSearchOpen((v) => !v);
              requestAnimationFrame(() => searchInputRef.current?.focus());
            }}
          >
            <Search size={13} />
          </button>
          <button
            type="button"
            className="icon-button"
            title="复制整篇 Markdown"
            aria-label="复制整篇 Markdown"
            onClick={() => {
              void navigator.clipboard.writeText(latestMarkdownRef.current).then(() => {
                setCopiedAll(true);
                window.setTimeout(() => setCopiedAll(false), 1400);
              });
            }}
          >
            {copiedAll ? <Check size={13} /> : <Copy size={13} />}
          </button>
          <button
            type="button"
            className={`icon-button ${sourceMode ? 'active' : ''}`}
            title={sourceMode ? '切回飞书块编辑视图' : '查看 / 编辑原始 Markdown 源码'}
            aria-label="切换源码模式"
            onClick={toggleSourceMode}
          >
            <FileCode2 size={13} />
          </button>
        </div>
      </header>

      {/* ── Feishu Formatting Toolbar ── */}
      {!sourceMode && (
        <div className="feishu-nb-toolbar" role="toolbar" aria-label="文档格式工具栏">
          <select
            className="feishu-nb-tool-select"
            aria-label="段落与标题级别"
            value={activeBlock?.type ?? 'paragraph'}
            onChange={(e) => {
              const t = e.target.value as BlockType;
              if (activeId) applyBlockType(activeId, t);
              else insertBlockAfter(blocks[blocks.length - 1]?.id ?? null, t);
            }}
          >
            <option value="paragraph">正文</option>
            <option value="h1">H1 一级标题</option>
            <option value="h2">H2 二级标题</option>
            <option value="h3">H3 三级标题</option>
            <option value="h4">H4 四级标题</option>
            <option value="bullet">无序列表</option>
            <option value="numbered">有序列表</option>
            <option value="todo">待办清单</option>
            <option value="quote">引用块</option>
            <option value="callout">高亮块</option>
            <option value="code">代码块</option>
          </select>

          <span className="feishu-nb-tool-sep" />

          <button type="button" className="feishu-nb-tool-btn" title="加粗 (Ctrl+B)" onMouseDown={(e) => e.preventDefault()} onClick={() => wrapSelection('**')}><Bold size={13} /></button>
          <button type="button" className="feishu-nb-tool-btn" title="斜体 (Ctrl+I)" onMouseDown={(e) => e.preventDefault()} onClick={() => wrapSelection('*')}><Italic size={13} /></button>
          <button type="button" className="feishu-nb-tool-btn" title="删除线" onMouseDown={(e) => e.preventDefault()} onClick={() => wrapSelection('~~')}><Strikethrough size={13} /></button>
          <button type="button" className="feishu-nb-tool-btn" title="行内代码 (Ctrl+E)" onMouseDown={(e) => e.preventDefault()} onClick={() => wrapSelection('`')}><Code size={13} /></button>
          <button type="button" className="feishu-nb-tool-btn" title="重点高亮" onMouseDown={(e) => e.preventDefault()} onClick={() => wrapSelection('**`', '`**')}><Highlighter size={13} /></button>

          <span className="feishu-nb-tool-sep" />

          <button type="button" className={`feishu-nb-tool-btn ${activeBlock?.type === 'bullet' ? 'active' : ''}`} title="无序列表" onMouseDown={(e) => e.preventDefault()} onClick={() => activeId ? applyBlockType(activeId, 'bullet') : insertBlockAfter(blocks[blocks.length - 1]?.id ?? null, 'bullet')}><List size={13} /></button>
          <button type="button" className={`feishu-nb-tool-btn ${activeBlock?.type === 'numbered' ? 'active' : ''}`} title="有序列表" onMouseDown={(e) => e.preventDefault()} onClick={() => activeId ? applyBlockType(activeId, 'numbered') : insertBlockAfter(blocks[blocks.length - 1]?.id ?? null, 'numbered')}><ListOrdered size={13} /></button>
          <button type="button" className={`feishu-nb-tool-btn ${activeBlock?.type === 'todo' ? 'active' : ''}`} title="待办清单 (Todo)" onMouseDown={(e) => e.preventDefault()} onClick={() => activeId ? applyBlockType(activeId, 'todo') : insertBlockAfter(blocks[blocks.length - 1]?.id ?? null, 'todo')}><CheckSquare size={13} /></button>
          <button type="button" className={`feishu-nb-tool-btn ${activeBlock?.type === 'quote' ? 'active' : ''}`} title="引用块" onMouseDown={(e) => e.preventDefault()} onClick={() => activeId ? applyBlockType(activeId, 'quote') : insertBlockAfter(blocks[blocks.length - 1]?.id ?? null, 'quote')}><Quote size={13} /></button>
          <button type="button" className={`feishu-nb-tool-btn ${activeBlock?.type === 'callout' ? 'active' : ''}`} title="高亮提示块 (Callout)" onMouseDown={(e) => e.preventDefault()} onClick={() => activeId ? applyBlockType(activeId, 'callout') : insertBlockAfter(blocks[blocks.length - 1]?.id ?? null, 'callout')}><Lightbulb size={13} /></button>
          <button type="button" className={`feishu-nb-tool-btn ${activeBlock?.type === 'code' ? 'active' : ''}`} title="代码块" onMouseDown={(e) => e.preventDefault()} onClick={() => activeId ? applyBlockType(activeId, 'code') : insertBlockAfter(blocks[blocks.length - 1]?.id ?? null, 'code')}><Code2 size={13} /></button>
          <button type="button" className="feishu-nb-tool-btn" title="插入表格" onMouseDown={(e) => e.preventDefault()} onClick={() => insertBlockAfter(activeId ?? blocks[blocks.length - 1]?.id ?? null, 'table')}><Table2 size={13} /></button>
          <button type="button" className="feishu-nb-tool-btn" title="插入分割线" onMouseDown={(e) => e.preventDefault()} onClick={() => insertBlockAfter(activeId ?? blocks[blocks.length - 1]?.id ?? null, 'divider')}><Minus size={13} /></button>
          <button type="button" className="feishu-nb-tool-btn" title="插入截图 / 图片（也可直接 Ctrl+V 粘贴或拖入）" onMouseDown={(e) => e.preventDefault()} onClick={() => fileInputRef.current?.click()}><ImagePlus size={13} /></button>

          <span className="feishu-nb-tool-sep" />

          <button type="button" className="feishu-nb-tool-btn" title="撤销 (Ctrl+Z)" disabled={historyVersion >= 0 && undoStackRef.current.length === 0} onMouseDown={(e) => e.preventDefault()} onClick={handleUndo}><Undo2 size={13} /></button>
          <button type="button" className="feishu-nb-tool-btn" title="重做 (Ctrl+Y)" disabled={historyVersion >= 0 && redoStackRef.current.length === 0} onMouseDown={(e) => e.preventDefault()} onClick={handleRedo}><Redo2 size={13} /></button>
        </div>
      )}

      {/* ── In-doc Search Bar ── */}
      {searchOpen && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, padding: '4px 8px', borderRadius: 8, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(110,162,248,0.28)' }}>
          <Search size={13} style={{ color: 'var(--ink-3)', flexShrink: 0 }} />
          <input
            ref={searchInputRef}
            value={searchQuery}
            placeholder="搜索笔记本内容…"
            style={{ flex: 1, minWidth: 0, border: 'none', background: 'transparent', color: 'var(--ink)', fontSize: 12, outline: 'none' }}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchMatches.length > 0) {
                const next = (searchIdx + (e.shiftKey ? -1 : 1) + searchMatches.length) % searchMatches.length;
                setSearchIdx(next);
                jumpToBlock(searchMatches[next]);
              }
            }}
          />
          <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>
            {searchQuery.trim() ? (searchMatches.length ? `${searchIdx + 1}/${searchMatches.length}` : '0 处') : ''}
          </span>
          <button type="button" className="feishu-nb-tool-btn" disabled={!searchMatches.length} onClick={() => { const n = (searchIdx - 1 + searchMatches.length) % searchMatches.length; setSearchIdx(n); jumpToBlock(searchMatches[n]); }}><ChevronUp size={13} /></button>
          <button type="button" className="feishu-nb-tool-btn" disabled={!searchMatches.length} onClick={() => { const n = (searchIdx + 1) % searchMatches.length; setSearchIdx(n); jumpToBlock(searchMatches[n]); }}><ChevronDown size={13} /></button>
          <button type="button" className="feishu-nb-tool-btn" onClick={() => { setSearchOpen(false); setSearchQuery(''); }}><X size={13} /></button>
        </div>
      )}

      {/* ── Body ── */}
      {!loaded ? (
        <div className="project-notebook-loading">正在读取笔记本…</div>
      ) : sourceMode ? (
        <textarea
          className="feishu-nb-source"
          value={sourceText}
          onChange={(e) => {
            setSourceText(e.target.value);
            scheduleSave(e.target.value);
          }}
          spellCheck={false}
          placeholder="直接编辑 Markdown 源码…"
        />
      ) : (
        <div className="feishu-nb-workspace">
          {/* ── Feishu Outline Rail (Expanded Full TOC OR Iconic Mini-Bars with Hover Popover) ── */}
          {outlineOpen ? (
            <aside className="feishu-nb-outline" aria-label="文档目录大纲">
              <div className="feishu-nb-outline-head">
                <span>目录</span>
                <button type="button" className="feishu-nb-tool-btn" title="收起为缩略线" onClick={() => setOutlineOpen(false)}>
                  <X size={11} />
                </button>
              </div>
              {renderOutlineList()}
            </aside>
          ) : outline.length > 0 ? (
            <div
              className="feishu-nb-mini-rail"
              aria-label="缩略目录（悬停查看，点击固定）"
              onMouseEnter={() => setMiniHover(true)}
              onMouseLeave={() => setMiniHover(false)}
              onClick={() => setOutlineOpen(true)}
              title="悬停预览目录，点击固定展开"
            >
              {outline.map((item) => (
                <span
                  key={item.id}
                  className={`feishu-nb-mini-bar lv-${item.level} ${activeHeadingId === item.id ? 'active' : ''}`}
                />
              ))}
              {miniHover && (
                <div
                  className="feishu-nb-mini-popover"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="feishu-nb-outline-head">
                    <span>目录大纲</span>
                    <button
                      type="button"
                      className="feishu-nb-tool-btn"
                      style={{ fontSize: 11, fontWeight: 500 }}
                      onClick={() => {
                        setOutlineOpen(true);
                        setMiniHover(false);
                      }}
                    >
                      固定
                    </button>
                  </div>
                  {renderOutlineList()}
                </div>
              )}
            </div>
          ) : null}

          {/* ── Feishu Block Canvas ── */}
          <div
            ref={canvasRef}
            className="feishu-nb-canvas"
            onClick={(e) => {
              if (e.target === canvasRef.current) {
                const last = blocks[blocks.length - 1];
                if (last && last.type === 'paragraph' && !last.text.trim()) {
                  setActiveId(last.id);
                } else {
                  insertBlockAfter(last?.id ?? null, 'paragraph');
                }
              }
            }}
          >
            {blocks.map((block, idx) => {
              const isEditing = activeId === block.id;
              const isMatch = searchQuery.trim().length > 0 && searchMatches.includes(block.id);
              const isCurrentMatch = isMatch && searchMatches[searchIdx] === block.id;
              const placeholder =
                block.type === 'h1'
                  ? '一级标题'
                  : block.type === 'h2'
                    ? '二级标题'
                    : block.type === 'h3'
                      ? '三级标题'
                      : block.type === 'h4'
                        ? '四级标题'
                        : block.type === 'todo'
                          ? '输入待办事项…'
                          : block.type === 'quote'
                            ? '输入引用内容…'
                            : block.type === 'callout'
                              ? '输入高亮提示…'
                              : idx === 0 && blocks.length === 1
                                ? '输入内容，或输入 / 插入标题、待办、高亮块、表格、截图…'
                                : '输入 / 快捷插入块…';

              const renderEditableText = (textClass = 'feishu-block-input') =>
                isEditing ? (
                  <textarea
                    ref={(el) => {
                      if (el) {
                        inputElsRef.current.set(block.id, el);
                        autoResizeTextarea(el);
                      } else {
                        inputElsRef.current.delete(block.id);
                      }
                    }}
                    className={textClass}
                    rows={1}
                    value={block.text}
                    placeholder={placeholder}
                    spellCheck={false}
                    onChange={(e) => handleBlockChange(block, e.target.value, e.target)}
                    onKeyDown={(e) => handleBlockKeyDown(block, idx, e)}
                    onBlur={() => {
                      // Delay slightly so toolbar / slash menu clicks register first
                      window.setTimeout(() => {
                        setActiveId((cur) => (cur === block.id ? null : cur));
                      }, 120);
                    }}
                  />
                ) : (
                  <div
                    className="feishu-block-view"
                    onClick={() => setActiveId(block.id)}
                  >
                    {block.text.trim() ? (
                      <Markdown
                        text={block.text}
                        renderImage={(target, label, key) => (
                          <NotebookImage
                            key={key}
                            projectId={project.id}
                            target={target}
                            label={label}
                            invoke={invoke}
                            onZoom={(src, title) => setLightbox({ src, title })}
                          />
                        )}
                      />
                    ) : blocks.length === 1 && idx === 0 || block.type === 'h1' || block.type === 'h2' || block.type === 'h3' || block.type === 'h4' ? (
                      <span className="feishu-block-placeholder">{placeholder}</span>
                    ) : (
                      <span className="feishu-block-placeholder">&nbsp;</span>
                    )}
                  </div>
                );

              return (
                <div
                  key={block.id}
                  ref={(el) => {
                    if (el) blockElsRef.current.set(block.id, el);
                    else blockElsRef.current.delete(block.id);
                  }}
                  className={[
                    'feishu-block',
                    `type-${block.type}`,
                    isEditing ? 'is-active' : '',
                    block.checked ? 'is-checked' : '',
                    flashBlockId === block.id ? 'is-flash' : '',
                    menuBlockId === block.id ? 'is-menu-open' : '',
                    dragOverId === block.id ? 'is-drag-over' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={
                    isCurrentMatch
                      ? { background: 'rgba(251, 191, 36, 0.2)' }
                      : isMatch
                        ? { background: 'rgba(251, 191, 36, 0.08)' }
                        : undefined
                  }
                  draggable={!isEditing}
                  onDragStart={() => setDragId(block.id)}
                  onDragOver={(e) => {
                    if (!dragId || dragId === block.id) return;
                    e.preventDefault();
                    setDragOverId(block.id);
                  }}
                  onDragLeave={() => setDragOverId((cur) => (cur === block.id ? null : cur))}
                  onDrop={(e) => {
                    if (dragId && dragId !== block.id) {
                      e.preventDefault();
                      moveBlock(dragId, block.id);
                    }
                    setDragId(null);
                    setDragOverId(null);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setDragOverId(null);
                  }}
                >
                  {/* Left gutter: + add below & ⋮⋮ drag/block menu */}
                  <div className="feishu-block-gutter">
                    <button
                      type="button"
                      className="feishu-gutter-btn"
                      title="在下方添加新块"
                      aria-label="在下方添加新块"
                      onClick={(e) => {
                        e.stopPropagation();
                        insertBlockAfter(block.id, 'paragraph');
                      }}
                    >
                      <Plus size={12} />
                    </button>
                    <button
                      type="button"
                      className="feishu-gutter-btn"
                      title="拖拽排序 / 点击打开块菜单"
                      aria-label="块操作菜单"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuBlockId((cur) => (cur === block.id ? null : block.id));
                      }}
                    >
                      <GripVertical size={12} />
                    </button>
                  </div>

                  {/* Block body */}
                  <div className="feishu-block-body">
                    {block.type === 'divider' ? (
                      <div className="feishu-divider" onClick={() => setMenuBlockId(block.id)} title="点击打开菜单可删除分割线" />
                    ) : block.type === 'image' ? (
                      <div className={`feishu-img-block align-${block.align ?? 'center'}`}>
                        <div className="feishu-img-stage" style={block.widthPct ? { width: `${block.widthPct}%` } : undefined}>
                          <div className="feishu-img-toolbar" onClick={(e) => e.stopPropagation()}>
                            <button type="button" className={block.align === 'left' ? 'active' : ''} title="左对齐" onClick={() => commitBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, align: 'left' } : b)))}><AlignLeft size={12} /></button>
                            <button type="button" className={(block.align ?? 'center') === 'center' ? 'active' : ''} title="居中" onClick={() => commitBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, align: 'center' } : b)))}><AlignCenter size={12} /></button>
                            <button type="button" className={block.align === 'right' ? 'active' : ''} title="右对齐" onClick={() => commitBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, align: 'right' } : b)))}><AlignRight size={12} /></button>
                            <span className="feishu-img-sep" />
                            <button type="button" className={block.widthPct === 45 ? 'active' : ''} title="小图 (45%)" onClick={() => commitBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, widthPct: 45 } : b)))}>小</button>
                            <button type="button" className={block.widthPct === 70 ? 'active' : ''} title="中图 (70%)" onClick={() => commitBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, widthPct: 70 } : b)))}>中</button>
                            <button type="button" className={!block.widthPct || block.widthPct === 100 ? 'active' : ''} title="原宽 (100%)" onClick={() => commitBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, widthPct: 100 } : b)))}>大</button>
                            <span className="feishu-img-sep" />
                            <button type="button" title="编辑图注" onClick={() => setActiveId(block.id)}><Pencil size={12} /></button>
                            <button type="button" className="danger" title="删除图片" onClick={() => deleteBlock(block.id)}><Trash2 size={12} /></button>
                          </div>
                          <NotebookImage
                            projectId={project.id}
                            target={block.src ?? ''}
                            label={block.alt ?? block.text ?? '截图'}
                            invoke={invoke}
                            hideCaption
                            widthPct={block.widthPct ? 100 : undefined}
                            onZoom={(src, title) => setLightbox({ src, title })}
                          />
                          {isEditing ? (
                            <input
                              value={block.alt === '截图' ? '' : (block.alt ?? '')}
                              placeholder="输入图片说明（回车保存）…"
                              autoFocus
                              className="feishu-img-caption-input"
                              onChange={(e) =>
                                commitBlocks((prev) =>
                                  prev.map((b) => (b.id === block.id ? { ...b, alt: e.target.value, text: e.target.value } : b)),
                                )
                              }
                              onBlur={() => setActiveId(null)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') setActiveId(null);
                              }}
                            />
                          ) : block.alt && block.alt !== '截图' ? (
                            <div
                              className="notebook-img-caption feishu-img-caption-click"
                              title="点击修改图注"
                              onClick={() => setActiveId(block.id)}
                            >
                              {block.alt}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ) : block.type === 'bullet' ? (
                      <div className="feishu-list-row">
                        <span className="feishu-list-marker">•</span>
                        <div style={{ flex: 1, minWidth: 0 }}>{renderEditableText()}</div>
                      </div>
                    ) : block.type === 'numbered' ? (
                      <div className="feishu-list-row">
                        <span className="feishu-list-marker">{numberedIndices.get(block.id) ?? 1}.</span>
                        <div style={{ flex: 1, minWidth: 0 }}>{renderEditableText()}</div>
                      </div>
                    ) : block.type === 'todo' ? (
                      <div className="feishu-list-row">
                        <input
                          type="checkbox"
                          className="feishu-todo-check"
                          checked={Boolean(block.checked)}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            commitBlocks((prev) =>
                              prev.map((b) => (b.id === block.id ? { ...b, checked } : b)),
                            );
                          }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>{renderEditableText()}</div>
                      </div>
                    ) : block.type === 'callout' ? (
                      <div className={`feishu-callout tone-${block.tone ?? 'blue'}`}>
                        <span
                          className="feishu-callout-icon"
                          title="点击切换高亮块颜色与图标"
                          onClick={() => cycleCalloutTone(block)}
                        >
                          {block.icon ?? '💡'}
                        </span>
                        <div style={{ flex: 1, minWidth: 0 }}>{renderEditableText()}</div>
                      </div>
                    ) : block.type === 'code' ? (
                      <div className="feishu-code-wrap" onClick={() => setActiveId(block.id)}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                          <input
                            className="feishu-code-lang"
                            value={block.lang ?? ''}
                            placeholder="语言 (如 python)"
                            onChange={(e) =>
                              commitBlocks((prev) =>
                                prev.map((b) => (b.id === block.id ? { ...b, lang: e.target.value } : b)),
                              )
                            }
                          />
                          <button
                            type="button"
                            className="feishu-nb-tool-btn"
                            title="复制代码"
                            onClick={(e) => {
                              e.stopPropagation();
                              void navigator.clipboard.writeText(block.text);
                            }}
                          >
                            <Copy size={12} />
                          </button>
                        </div>
                        <textarea
                          ref={(el) => {
                            if (el) {
                              inputElsRef.current.set(block.id, el);
                              autoResizeTextarea(el);
                            } else {
                              inputElsRef.current.delete(block.id);
                            }
                          }}
                          className="feishu-code-input"
                          rows={Math.max(2, block.text.split('\n').length)}
                          value={block.text}
                          placeholder="输入代码…"
                          spellCheck={false}
                          onFocus={() => setActiveId(block.id)}
                          onChange={(e) => handleBlockChange(block, e.target.value, e.target)}
                          onKeyDown={(e) => handleBlockKeyDown(block, idx, e)}
                        />
                      </div>
                    ) : block.type === 'table' ? (
                      isEditing ? (
                        <textarea
                          ref={(el) => {
                            if (el) {
                              inputElsRef.current.set(block.id, el);
                              autoResizeTextarea(el);
                            } else {
                              inputElsRef.current.delete(block.id);
                            }
                          }}
                          className="feishu-code-input"
                          style={{ padding: '6px 8px', borderRadius: 6, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(110,162,248,0.35)' }}
                          rows={Math.max(3, block.text.split('\n').length)}
                          value={block.text}
                          spellCheck={false}
                          onChange={(e) => handleBlockChange(block, e.target.value, e.target)}
                          onBlur={() => setActiveId(null)}
                        />
                      ) : (
                        <div className="feishu-block-view" onClick={() => setActiveId(block.id)} title="点击编辑表格">
                          <Markdown text={block.text} />
                        </div>
                      )
                    ) : (
                      renderEditableText()
                    )}
                  </div>

                  {/* Slash Command Palette (/) */}
                  {slashState?.blockId === block.id && slashFiltered.length > 0 && (
                    <div
                      className="feishu-slash-menu"
                      role="listbox"
                      onMouseDown={(e) => e.preventDefault()}
                    >
                      <div className="feishu-menu-label">插入或转换块</div>
                      {slashFiltered.map((opt, oi) => (
                        <button
                          key={opt.type}
                          type="button"
                          className={`feishu-menu-item ${oi === slashState.index % slashFiltered.length ? 'selected' : ''}`}
                          onClick={() => applyBlockType(block.id, opt.type, true)}
                        >
                          <span className="feishu-menu-tag">{opt.tag}</span>
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Block Gutter Context Menu (⋮⋮) */}
                  {menuBlockId === block.id && (
                    <div
                      className="feishu-block-menu"
                      role="menu"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="feishu-menu-label">转换为</div>
                      {BLOCK_TYPE_OPTIONS.filter((o) => o.type !== 'image' && o.type !== 'divider').slice(0, 10).map((opt) => (
                        <button
                          key={opt.type}
                          type="button"
                          className={`feishu-menu-item ${block.type === opt.type ? 'selected' : ''}`}
                          onClick={() => applyBlockType(block.id, opt.type)}
                        >
                          <span className="feishu-menu-tag">{opt.tag}</span>
                          <span>{opt.label}</span>
                        </button>
                      ))}
                      <div className="feishu-menu-sep" />
                      <button type="button" className="feishu-menu-item" onClick={() => moveBlockByOffset(block.id, -1)}>
                        <ChevronUp size={13} /><span>上移一块</span>
                      </button>
                      <button type="button" className="feishu-menu-item" onClick={() => moveBlockByOffset(block.id, 1)}>
                        <ChevronDown size={13} /><span>下移一块</span>
                      </button>
                      <button type="button" className="feishu-menu-item" onClick={() => duplicateBlock(block.id)}>
                        <Copy size={13} /><span>复制此块</span>
                      </button>
                      <button type="button" className="feishu-menu-item danger" onClick={() => deleteBlock(block.id)}>
                        <Trash2 size={13} /><span>删除此块</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Image Lightbox ── */}
      {lightbox && (
        <div className="notebook-img-lightbox" role="dialog" aria-label="图片放大预览" onClick={() => setLightbox(null)}>
          <button type="button" className="notebook-img-lightbox-close" aria-label="关闭预览" onClick={() => setLightbox(null)}>
            <X size={18} />
          </button>
          <img src={lightbox.src} alt={lightbox.title} onClick={(e) => e.stopPropagation()} />
          {lightbox.title && <div className="notebook-img-lightbox-title">{lightbox.title}</div>}
        </div>
      )}
    </section>
  );
}
