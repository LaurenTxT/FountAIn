import { lazy, Suspense, useCallback, useEffect, useReducer, useRef, useState, type CSSProperties, type Dispatch, type ReactNode, type DragEvent } from 'react';
import { ChevronDown, ChevronRight, Columns2, FileCode2, Folder, FolderOpen, LoaderCircle, Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen, Pencil, RefreshCw, Rows2, Save, Terminal, X } from 'lucide-react';
import { Markdown } from './Markdown';
import { LineNumberedCode } from './line-numbered-code';
import type { Invoke } from './ui';
import type { ProjectTreeEntry, TerminalTabSummary } from '../shared/workspace-tools';
import { WorkspaceTerminalPanel } from './workspace-terminal-panel';
import { documentDirty, documentKey, documentWorkspaceReducer, initialDocumentWorkspace, type DocumentAction, type DocumentPreview, type DocumentSelection, type OpenDocument } from './document-workspace-state';
import './document-workspace.css';

export type { DocumentSelection } from './document-workspace-state';
const fileName = (target: string) => documentKey(target).split('/').filter(Boolean).pop() ?? target;
const EmbeddedDocumentViewer = lazy(() => import('./embedded-document'));

function EditorSeparator({ direction, label, onResize }: { direction: 'columns' | 'rows'; label: string; onResize: (delta: number, size: number) => void }) {
  const drag = useRef<{ last: number; size: number } | undefined>(undefined);
  return <div className={`doc-resize ${direction}`} role="separator" aria-label={label} aria-orientation={direction === 'columns' ? 'vertical' : 'horizontal'} tabIndex={0}
    onPointerDown={event => {
      if (event.button !== 0) return;
      const parent = event.currentTarget.closest('.doc-editor-groups') ?? event.currentTarget.parentElement!;
      drag.current = { last: direction === 'columns' ? event.clientX : event.clientY, size: direction === 'columns' ? (parent as HTMLElement).clientWidth : (parent as HTMLElement).clientHeight };
      event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault();
    }}
    onPointerMove={event => {
      if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const position = direction === 'columns' ? event.clientX : event.clientY;
      onResize(position - drag.current.last, drag.current.size); drag.current.last = position;
    }}
    onLostPointerCapture={() => { drag.current = undefined; }}
    onKeyDown={event => {
      const keys = direction === 'columns' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
      if (!keys.includes(event.key)) return;
      event.preventDefault(); const parent = event.currentTarget.closest('.doc-editor-groups') ?? event.currentTarget.parentElement!;
      onResize(event.key === keys[0] ? -24 : 24, direction === 'columns' ? parent.clientWidth : parent.clientHeight);
    }} />;
}

function DocumentExplorer({ projectId, invoke, active, onOpen }: { projectId: string; invoke: Invoke; active?: string; onOpen: (targets: string[]) => void }) {
  const [tree, setTree] = useState<Record<string, ProjectTreeEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['']));
  const [loading, setLoading] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | undefined>(undefined), requests = useRef(new Map<string, number>()), alive = useRef(true);
  const load = useCallback(async (dir: string) => {
    const ticket = (requests.current.get(dir) ?? 0) + 1; requests.current.set(dir, ticket);
    setLoading(old => new Set(old).add(dir)); setErrors(old => ({ ...old, [dir]: '' }));
    try {
      const entries = await invoke<ProjectTreeEntry[]>('project.tree', { projectId, dir });
      if (alive.current && requests.current.get(dir) === ticket) setTree(old => ({ ...old, [dir]: entries }));
    } catch (error) {
      if (alive.current && requests.current.get(dir) === ticket) setErrors(old => ({ ...old, [dir]: (error as Error).message }));
    } finally {
      if (alive.current && requests.current.get(dir) === ticket) setLoading(old => { const next = new Set(old); next.delete(dir); return next; });
    }
  }, [invoke, projectId]);
  useEffect(() => { alive.current = true; void load(''); return () => { alive.current = false; }; }, [load]);
  useEffect(() => {
    if (!active) return;
    const key = documentKey(active);
    if (/^(?:[a-z]:|\/)/i.test(key) || /(?:^|\/)\.\.(?:\/|$)/.test(key)) return;
    const parts = key.split('/').slice(0, -1);
    const parents = parts.map((_, index) => parts.slice(0, index + 1).join('/'));
    if (!parents.length) return;
    setExpanded(old => new Set([...old, ...parents]));
    for (const parent of parents) if (!requests.current.has(parent)) void load(parent);
  }, [active, load]);
  const visibleFiles: string[] = [];
  function collect(dir: string) { for (const entry of tree[dir] ?? []) { if (!entry.isDir) visibleFiles.push(entry.path); else if (expanded.has(entry.path)) collect(entry.path); } }
  collect('');
  function render(dir: string, depth = 0): ReactNode {
    return <>{loading.has(dir) && <p className="doc-explorer-note"><LoaderCircle size={12} className="spin" />读取中…</p>}
      {errors[dir] && <p className="doc-explorer-note" role="alert">{errors[dir]} <button className="link-button" onClick={() => void load(dir)}>重试</button></p>}
      {tree[dir]?.map(entry => {
        const open = expanded.has(entry.path);
        return <div key={entry.path}><button type="button" className={`doc-tree-entry ${!entry.isDir && (selected.has(entry.path) || documentKey(active ?? '') === documentKey(entry.path)) ? 'selected' : ''}`} style={{ paddingLeft: 8 + depth * 14 }} title={entry.path} aria-expanded={entry.isDir ? open : undefined}
          onClick={event => {
            if (entry.isDir) {
              setExpanded(old => { const next = new Set(old); if (next.has(entry.path)) next.delete(entry.path); else next.add(entry.path); return next; });
              if (!tree[entry.path] && !loading.has(entry.path)) void load(entry.path); return;
            }
            let paths = [entry.path];
            if (event.shiftKey && anchor.current) { const a = visibleFiles.indexOf(anchor.current), b = visibleFiles.indexOf(entry.path); if (a >= 0 && b >= 0) paths = visibleFiles.slice(Math.min(a, b), Math.max(a, b) + 1); }
            else if (event.ctrlKey || event.metaKey) { const next = new Set(selected); if (next.has(entry.path)) next.delete(entry.path); else next.add(entry.path); setSelected(next); anchor.current = entry.path; onOpen([entry.path]); return; }
            setSelected(new Set(paths)); anchor.current = entry.path; onOpen(paths);
          }}>
          {entry.isDir ? <>{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{open ? <FolderOpen size={14} /> : <Folder size={14} />}</> : <><span className="doc-tree-indent" /><FileCode2 size={14} /></>}
          <span>{entry.name}</span></button>{entry.isDir && open && render(entry.path, depth + 1)}</div>;
      })}{tree[dir]?.length === 0 && !loading.has(dir) && <p className="doc-explorer-note">空文件夹</p>}</>;
  }
  return <aside className="doc-explorer" aria-label="项目资源管理器"><div className="doc-explorer-head"><strong>资源管理器</strong><button className="icon-button" title="刷新文件树" aria-label="刷新文件树" onClick={() => { for (const dir of expanded) void load(dir); }}><RefreshCw size={13} /></button></div><div className="doc-explorer-tree">{render('')}</div></aside>;
}

function DirectoryListing({ projectId, dir, invoke, onOpen }: { projectId: string; dir: string; invoke: Invoke; onOpen: (target: string) => void }) {
  const [entries, setEntries] = useState<ProjectTreeEntry[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    setEntries(null);
    setError('');
    void invoke<ProjectTreeEntry[]>('project.tree', { projectId, dir })
      .then(list => { if (alive) setEntries(list); })
      .catch(e => { if (alive) setError((e as Error).message); });
    return () => { alive = false; };
  }, [projectId, dir, invoke]);
  if (error) return <p className="doc-explorer-note" role="alert">{error}</p>;
  if (!entries) return <p className="doc-explorer-note" role="status"><LoaderCircle size={12} className="spin" /> 正在读取文件夹…</p>;
  if (!entries.length) return <p className="doc-explorer-note">这是一个空文件夹。</p>;
  return <div className="doc-dir-list" style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 2, overflowY: 'auto' }}>
    {entries.map(entry => (
      <button key={entry.path} type="button" className="doc-tree-entry" style={{ paddingLeft: 10 }} title={entry.path} onClick={() => onOpen(entry.path)}>
        {entry.isDir ? <Folder size={14} /> : <FileCode2 size={14} />}
        <span>{entry.name}</span>
      </button>
    ))}
  </div>;
}

function DocumentEditor({ doc, projectId, invoke, dispatch, save, reload }: { doc: OpenDocument; projectId: string; invoke: Invoke; dispatch: Dispatch<DocumentAction>; save: (id: string) => void; reload: (id: string) => void }) {
  const preview = doc.preview, editable = Boolean(preview?.document && !preview.document.truncated);
  async function open(mode: 'open' | 'reveal') {
    if (!preview) return;
    try { await invoke('project.openPath', { projectId, relativePath: preview.relativePath, mode }); }
    catch (error) { dispatch({ type: 'error', id: doc.id, error: (error as Error).message }); }
  }
  const rawRel = preview?.relativePath ?? doc.target;
  const displayRel = /^(?:[a-z]:|\/)/i.test(rawRel) ? fileName(rawRel) : rawRel;
  return <div className="doc-editor-pane"><div className="doc-editor-toolbar"><span className="doc-rel-path" title={rawRel}>{displayRel}</span>
    {editable && (doc.editing ? <><button className="button small secondary" disabled={doc.saving || !documentDirty(doc)} title="保存 (Ctrl+S)" onClick={() => save(doc.id)}>{doc.saving ? <LoaderCircle size={13} className="spin" /> : <Save size={13} />}保存</button><button className="button small quiet" onClick={() => dispatch({ type: 'edit', id: doc.id, editing: false })}>预览</button></> : <button className="button small secondary" onClick={() => dispatch({ type: 'edit', id: doc.id, editing: true })}><Pencil size={13} />编辑</button>)}
    <button className="icon-button" aria-label="重新读取文件" title="重新读取磁盘上的文件" disabled={doc.saving} onClick={() => reload(doc.id)}><RefreshCw size={13} /></button>
    {preview && <button className="icon-button" aria-label="打开文件位置" title="打开文件位置" onClick={() => void open('reveal')}><FolderOpen size={14} /></button>}{preview?.openable && <button className="button small quiet" onClick={() => void open('open')}>外部打开</button>}
  </div>{doc.error && <p className="doc-file-error" role="alert">{doc.error}</p>}{!preview && !doc.error && <p className="doc-explorer-note" role="status">正在读取文件…</p>}
    {preview?.media ? <Suspense fallback={<p className="doc-explorer-note" role="status">正在加载阅读器…</p>}><EmbeddedDocumentViewer media={preview.media}/></Suspense> : preview?.document ? <>{preview.document.truncated && <p className="doc-explorer-note">文件较长，仅预览开头，暂不支持编辑。</p>}
      {doc.editing && editable ? <LineNumberedCode label={`编辑 ${fileName(doc.target)}`} value={doc.draft} onChange={draft => dispatch({ type: 'draft', id: doc.id, draft })}
        onKeyDown={event => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(doc.id); }
          else if (event.key === 'Tab') { event.preventDefault(); const element = event.currentTarget, start = element.selectionStart, end = element.selectionEnd; dispatch({ type: 'draft', id: doc.id, draft: doc.draft.slice(0, start) + '  ' + doc.draft.slice(end) }); requestAnimationFrame(() => { if (element.isConnected) element.selectionStart = element.selectionEnd = start + 2; }); }
        }} /> : doc.draft.length > 0 && preview.document.language !== 'markdown' ? <LineNumberedCode label={`查看 ${fileName(doc.target)}`} value={doc.draft} /> : <div className="doc-file-preview">{doc.draft.length === 0 ? <p role="status">这是一个空文件。</p> : <Markdown text={doc.draft} renderImage={(target, label, key) => <DocInlineImage key={key} projectId={projectId} docPath={preview.relativePath || doc.target} target={target} label={label} invoke={invoke} />} />}</div>}
    </> : preview?.directory ? <DirectoryListing projectId={projectId} dir={preview.relativePath.replaceAll('\\', '/')} invoke={invoke} onOpen={target => dispatch({ type: 'open', targets: [target] })} /> : preview && <p className="doc-explorer-note">{preview.previewError ?? (preview.openable ? '可用系统应用查看此文件。' : '此格式暂不支持内嵌预览，可打开文件位置查看。')}</p>}
  </div>;
}

export function ProjectDocument({ selection, invoke, onClose }: { selection: DocumentSelection; invoke: Invoke; onClose: () => void }) {
  return <DocumentWorkspace key={selection.projectId} selection={selection} invoke={invoke} onClose={onClose} />;
}
function DocumentWorkspace({ selection, invoke, onClose }: { selection: DocumentSelection; invoke: Invoke; onClose: () => void }) {
  const [state, dispatch] = useReducer(documentWorkspaceReducer, undefined, initialDocumentWorkspace);
  const stateRef = useRef(state); stateRef.current = state;
  const [expanded, setExpanded] = useState(false), [treeOpen, setTreeOpen] = useState(false), [treeWidth, setTreeWidth] = useState(180), [sizes, setSizes] = useState<Record<number, number>>({});
  const [terminal, setTerminal] = useState<{ id: string; directory: string }>();
  const [terminalOpen, setTerminalOpen] = useState(false), [terminalBusy, setTerminalBusy] = useState(false), [terminalError, setTerminalError] = useState(''), [terminalHeight, setTerminalHeight] = useState(260);
  const terminalRequests = useRef(false);
  const requested = useRef(new Map<string, symbol>()), alive = useRef(true), saves = useRef(new Set<string>());
  const active = state.groups.find(group => group.id === state.activeGroup)?.active;
  useEffect(() => { dispatch({ type: 'open', targets: [selection.target], edit: selection.edit }); }, [selection]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const readDocument = useCallback((doc: OpenDocument) => {
    const ticket = Symbol(); requested.current.set(doc.id, ticket);
    void invoke<DocumentPreview>('project.document.read', { projectId: selection.projectId, target: doc.target }).then(
      preview => { if (alive.current && requested.current.get(doc.id) === ticket) dispatch({ type: 'loaded', id: doc.id, preview }); },
      error => { if (alive.current && requested.current.get(doc.id) === ticket) dispatch({ type: 'error', id: doc.id, error: (error as Error).message }); },
    );
  }, [invoke, selection.projectId]);
  const ids = Object.keys(state.documents).join('\n');
  useEffect(() => {
    for (const doc of Object.values(state.documents)) {
      if (requested.current.has(doc.id) || doc.preview) continue;
      readDocument(doc);
    }
    for (const id of requested.current.keys()) if (!state.documents[id]) requested.current.delete(id);
  }, [ids, readDocument]);
  function reload(id: string) {
    const doc = state.documents[id];
    if (!doc || doc.saving || (documentDirty(doc) && !window.confirm('重新读取会放弃此文件未保存的修改，继续？'))) return;
    dispatch({ type: 'reload', id }); readDocument(doc);
  }
  useEffect(() => {
    const prevent = (event: BeforeUnloadEvent) => { if (Object.values(stateRef.current.documents).some(doc => documentDirty(doc) || doc.saving)) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', prevent); return () => window.removeEventListener('beforeunload', prevent);
  }, []);
  async function save(id: string) {
    const doc = stateRef.current.documents[id];
    if (!doc?.preview?.document || doc.preview.document.truncated || saves.current.has(id) || !documentDirty(doc)) return;
    const content = doc.draft; saves.current.add(id); dispatch({ type: 'saving', id, saving: true });
    try { await invoke('project.file.write', { projectId: selection.projectId, relativePath: doc.preview.relativePath, content }, `已保存 ${doc.preview.relativePath}`); if (alive.current) dispatch({ type: 'saved', id, content }); }
    catch (error) { if (alive.current) dispatch({ type: 'error', id, error: (error as Error).message }); }
    finally { saves.current.delete(id); }
  }
  function closeTab(group: number, id: string) {
    const doc = state.documents[id], lastView = state.groups.filter(item => item.tabs.includes(id)).length === 1;
    if (doc.saving || (lastView && documentDirty(doc) && !window.confirm(`“${fileName(doc.target)}”尚未保存，确定关闭并放弃修改？`))) return;
    dispatch({ type: 'close', group, id });
  }
  function closeWorkspace() {
    if (Object.values(state.documents).some(doc => doc.saving)) return;
    if (Object.values(state.documents).some(documentDirty) && !window.confirm('有文件尚未保存，确定关闭文件区并放弃修改？')) return;
    onClose();
  }
  function split(direction: 'columns' | 'rows') { dispatch({ type: 'split', group: state.activeGroup, direction }); setSizes({}); }
  function drop(event: DragEvent, group: number, before?: string) {
    event.preventDefault();
    try { const value = JSON.parse(event.dataTransfer.getData('application/x-fountain-editor-tab')); if (value.projectId !== selection.projectId || typeof value.id !== 'string' || typeof value.group !== 'number') return; dispatch({ type: 'move', id: value.id, source: value.group, group, before }); }
    catch { /* Ignore non-editor drops. */ }
  }
  const activeTarget = active ? state.documents[active]?.preview?.relativePath ?? state.documents[active]?.target : undefined;
  const activePreview = active ? state.documents[active]?.preview : undefined;
  const relativePath = activePreview?.relativePath.replaceAll('\\', '/');
  const rawDirectory = activePreview?.directory ? relativePath ?? '.' : relativePath?.split('/').slice(0, -1).join('/') || '.';
  const isExternalDirectory = /^(?:[A-Za-z]:|\/)|(?:^|\/)\.\.(?:\/|$)/.test(rawDirectory);
  const currentDirectory = isExternalDirectory ? '.' : rawDirectory;
  async function openTerminal() {
    if (terminalRequests.current) return;
    terminalRequests.current = true; setTerminalBusy(true); setTerminalError('');
    try {
      const tab = await invoke<TerminalTabSummary>('project.terminal.create', { projectId: selection.projectId, relativeDirectory: currentDirectory, title: currentDirectory === '.' ? 'PowerShell · 项目目录' : `PowerShell · ${currentDirectory}` });
      if (alive.current) { setTerminal({ id: tab.id, directory: currentDirectory }); setTerminalOpen(true); }
    } catch (error) { if (alive.current) setTerminalError((error as Error).message); }
    finally { terminalRequests.current = false; if (alive.current) setTerminalBusy(false); }
  }
  return <aside className={`project-document doc-workspace ${expanded ? 'is-expanded' : ''}`} aria-label="项目文件工作区">
    <header className="doc-workspace-header"><div className="doc-workspace-title"><button className="icon-button" title={treeOpen ? '收起资源管理器' : '展开资源管理器'} aria-label={treeOpen ? '收起资源管理器' : '展开资源管理器'} onClick={() => setTreeOpen(!treeOpen)}>{treeOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}</button><strong>文件</strong><span>{Object.keys(state.documents).length}</span></div>
      <div className="doc-workspace-actions"><button className="icon-button" aria-label="左右分屏" title="左右分屏：在另一组打开当前文件" onClick={() => split('columns')}><Columns2 size={15} /></button><button className="icon-button" aria-label="上下分屏" title="上下分屏：在另一组打开当前文件" onClick={() => split('rows')}><Rows2 size={15} /></button>{state.groups.length > 1 && <button className="button small quiet" onClick={() => { dispatch({ type: 'merge' }); setSizes({}); }}>合并</button>}<button className="icon-button" aria-label={expanded ? '还原文件区' : '放大文件区'} title={expanded ? '还原文件区' : '放大文件区'} onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button><button className="icon-button" aria-label="关闭文件区" disabled={Object.values(state.documents).some(doc => doc.saving)} title="关闭文件区，返回工作面板" onClick={closeWorkspace}><X size={16} /></button></div>
    </header><div className="doc-workspace-main" style={{ '--explorer-width': `${treeWidth}px` } as CSSProperties}>
      {treeOpen && <><DocumentExplorer projectId={selection.projectId} invoke={invoke} active={activeTarget} onOpen={targets => dispatch({ type: 'open', targets })} /><EditorSeparator direction="columns" label="调整资源管理器宽度" onResize={delta => setTreeWidth(old => Math.max(100, Math.min(420, old + delta)))} /></>}
      <div className={`doc-editor-groups ${state.direction}`} aria-label="文件编辑分屏">
        {state.groups.map((group, index) => <div className="doc-group-slot" key={group.id} style={{ flexGrow: sizes[group.id] ?? 1 }}>
          <section className={`doc-editor-group ${state.activeGroup === group.id ? 'is-active' : ''}`} aria-label={`编辑组 ${index + 1}`} onFocusCapture={() => dispatch({ type: 'focus', group: group.id })} onPointerDown={() => { if (state.activeGroup !== group.id) dispatch({ type: 'focus', group: group.id }); }} onDragOver={event => { if (event.dataTransfer.types.includes('application/x-fountain-editor-tab')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }} onDrop={event => drop(event, group.id)}>
            <div className="doc-tab-strip" role="tablist" aria-label={`编辑组 ${index + 1} 的文件标签`} onKeyDown={event => {
              if ((event.target as HTMLElement).getAttribute('role') !== 'tab' || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const index = group.tabs.indexOf(group.active ?? '');
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? group.tabs.length - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + group.tabs.length) % group.tabs.length;
              dispatch({ type: 'focus', group: group.id, id: group.tabs[next] });
              event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
            }}>{group.tabs.map(id => { const doc = state.documents[id]; return <div className={`doc-tab ${group.active === id ? 'is-selected' : ''}`} key={id} draggable onDragStart={event => { event.dataTransfer.setData('application/x-fountain-editor-tab', JSON.stringify({ projectId: selection.projectId, id, group: group.id })); event.dataTransfer.effectAllowed = 'move'; }} onDragOver={event => { if (event.dataTransfer.types.includes('application/x-fountain-editor-tab')) event.preventDefault(); }} onDrop={event => { event.stopPropagation(); drop(event, group.id, id); }}>
              <button type="button" role="tab" aria-selected={group.active === id} title={doc.preview?.relativePath ?? doc.target} onClick={() => dispatch({ type: 'focus', group: group.id, id })}><FileCode2 size={13} /><span>{fileName(doc.target)}</span>{documentDirty(doc) && <span className="doc-dirty-dot" aria-label="未保存">●</span>}</button><button className="doc-tab-close" aria-label={`关闭 ${fileName(doc.target)}`} title="关闭标签" disabled={doc.saving} onClick={() => closeTab(group.id, id)}><X size={12} /></button></div>; })}</div>
            <div className="doc-group-content" role="tabpanel">{group.tabs.map(id => <div className="doc-tab-content" key={id} hidden={group.active !== id}><DocumentEditor doc={state.documents[id]} projectId={selection.projectId} invoke={invoke} dispatch={dispatch} save={id => void save(id)} reload={reload} /></div>)}{!group.tabs.length && <div className="doc-empty-group"><FileCode2 size={24} /><p>从左侧选择文件</p></div>}</div>
          </section>{index < state.groups.length - 1 && <EditorSeparator direction={state.direction} label={`调整编辑组 ${index + 1} 与 ${index + 2} 的大小`} onResize={(delta, total) => setSizes(old => {
            const next = state.groups[index + 1], a = old[group.id] ?? 1, b = old[next.id] ?? 1, sum = state.groups.reduce((value, item) => value + (old[item.id] ?? 1), 0);
            const first = Math.max(0.25, Math.min(a + b - 0.25, a + delta / Math.max(total, 1) * sum)); return { ...old, [group.id]: first, [next.id]: a + b - first };
          })} />}</div>)}
      </div></div>
    {terminalOpen && terminal && <><EditorSeparator direction="rows" label="调整底部终端高度" onResize={(delta, height) => setTerminalHeight(old => Math.max(160, Math.min(height * 0.75, old - delta)))} />
      <section className="doc-bottom-terminal" aria-label="当前目录终端" style={{ height: terminalHeight }}><div className="doc-terminal-caption"><span title={terminal.directory}>终端 · {terminal.directory === '.' ? '项目目录' : terminal.directory}</span><button className="icon-button" aria-label="收起底部终端" title="收起终端（进程继续运行）" onClick={() => setTerminalOpen(false)}><X size={13} /></button></div><WorkspaceTerminalPanel project={{ id: selection.projectId }} roomId={`project:${selection.projectId}`} roster={[]} invoke={invoke} focusTerminalId={terminal.id} defaultDirectory={terminal.directory} /></section></>}
    {terminalError && <p className="doc-file-error" role="alert">{terminalError}</p>}
    <footer className="doc-workspace-footer"><button className="button small quiet" disabled={terminalBusy || !activePreview} title={`在底部终端打开：${currentDirectory}`} onClick={() => void openTerminal()}>{terminalBusy ? <LoaderCircle size={13} className="spin" /> : <Terminal size={13} />}在终端打开当前目录</button></footer>
  </aside>;
}

function resolveDocImageTarget(docPath: string, target: string): string {
  const clean = target.replace(/^<|>$/g, '').trim();
  if (!clean || /^https?:|^data:/i.test(clean) || /^[A-Za-z]:[\\/]/.test(clean) || clean.startsWith('/')) return clean;
  const dir = docPath.replaceAll('\\', '/').replace(/\/[^/]*$/, '');
  if (!dir || dir === docPath.replaceAll('\\', '/')) return clean;
  const parts = `${dir}/${clean.replaceAll('\\', '/')}`.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') { if (stack.length) stack.pop(); continue; }
    stack.push(part);
  }
  return stack.join('/');
}

const docImageCache = new Map<string, string>();

export function chatImage(projectId: string | undefined, invoke: Invoke, open: ((path: string) => void) | undefined, target: string, label: string, key: string) {
  if (!projectId || !open || !/\.(png|jpe?g|gif|webp|bmp)$/i.test(target) || /^(?:[a-z]+:|[\\/])/i.test(target)) return null;
  return <DocInlineImage key={key + projectId + target} projectId={projectId} docPath="" target={target} label={label} invoke={invoke} open={open} />;
}

function DocInlineImage({ projectId, docPath, target, label, invoke, open }: { open?: (path: string) => void; projectId: string; docPath: string; target: string; label: string; invoke: Invoke }) {
  const resolved = resolveDocImageTarget(docPath, target);
  const cacheKey = `${projectId}:${resolved}`;
  const invokeRef = useRef(invoke);
  invokeRef.current = invoke;
  const [src, setSrc] = useState<string | null>(() => (/^https?:|^data:/i.test(target) ? target : docImageCache.get(cacheKey) ?? null));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (/^https?:|^data:/i.test(target)) { setSrc(target); return; }
    const cached = docImageCache.get(cacheKey);
    if (cached) { setSrc(cached); setFailed(false); return; }
    let cancelled = false;
    const tryRead = (pathToTry: string) =>
      invokeRef.current<{ media?: { kind?: string; mime?: string; base64?: string }; embedded?: { kind?: string; mime?: string; base64?: string }; kind?: string; mime?: string; base64?: string }>('project.document.read', { projectId, target: pathToTry });
    void tryRead(resolved)
      .catch(() => (resolved !== target ? tryRead(target) : Promise.reject(new Error('not found'))))
      .then(res => {
        if (cancelled) return;
        const emb = res?.media ?? res?.embedded ?? (res?.kind === 'image' ? res : undefined);
        if (emb?.kind === 'image' && emb.base64) {
          const url = `data:${emb.mime || 'image/png'};base64,${emb.base64}`;
          docImageCache.set(cacheKey, url);
          setSrc(url);
        } else {
          setFailed(true);
        }
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [cacheKey, projectId, resolved, target]);
  if (open) return (
    <button type="button" className="md-document-link" title={target} onClick={() => open(target)}
      style={{ display: 'block', maxWidth: '100%', margin: '8px 0', padding: 0 }}>
      {src && !failed ? <img src={src} alt={label} onError={() => setFailed(true)}
        style={{ display: 'block', maxWidth: '100%', maxHeight: 480, borderRadius: 8 }} />
        : failed ? label + ' · 点击查看文件' : label + '…'}
    </button>
  );
  if (failed) return <span className="md-image-chip" title={target}>🖼️ {label}</span>;
  if (!src) return <span className="md-image-chip" title={target}>🖼️ {label}…</span>;
  return (
    <figure className="doc-inline-figure" style={{ margin: '10px 0', textAlign: 'center' }}>
      <img src={src} alt={label} style={{ display: 'block', margin: '0 auto', maxWidth: '100%', maxHeight: 520, borderRadius: 10, border: '1px solid var(--line)' }} />
      {label && <figcaption style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>{label}</figcaption>}
    </figure>
  );
}
