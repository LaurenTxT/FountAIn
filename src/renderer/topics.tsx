import { MemberSelect } from './member-select';
import { useState } from 'react';
import { ChevronRight, Download, Eraser, Eye, FileStack, LoaderCircle, MessageSquarePlus, Pencil, Sparkles, Trash2, X } from 'lucide-react';
import type { RoomThread, Snapshot } from '../shared/types';
import { Markdown } from './Markdown';
import { Modal } from './modals';
import type { TeamMember } from './members';
import { dateTime, type Invoke } from './ui';

const SUMMARIZER_KEY = 'fountain.room.summarizer';

/** Who writes topic summaries; remembered per viewer, falling back to the first member who is ready. */
export function useSummarizer(usable: TeamMember[]) {
  const [chosen, setChosen] = useState(() => { try { return localStorage.getItem(SUMMARIZER_KEY) ?? ''; } catch { return ''; } });
  const member = usable.find(item => item.id === chosen) ?? usable[0];
  const choose = (id: string) => { setChosen(id); try { localStorage.setItem(SUMMARIZER_KEY, id); } catch {} };
  return { member, choose };
}

function SummarizerSelect({ usable, member, onChange }: { usable: TeamMember[]; member?: TeamMember; onChange: (id: string) => void }) {
  if (!usable.length) return <span className="summarizer muted">没有可以整理摘要的成员</span>;
  return <label className="summarizer">由<MemberSelect aria-label="由谁来压缩" value={member?.id} onChange={event => onChange(event.target.value)}>{usable.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</MemberSelect>整理摘要</label>;
}

export function SummaryNote({ thread, compact = false }: { thread: RoomThread; compact?: boolean }) {
  const [selection, setSelection] = useState<{ threadId: string; kind: 'inherited' | 'summary' }>();
  const kind = selection?.threadId === thread.id ? selection.kind : undefined;
  const text = kind ? thread[kind]?.text : undefined;
  const inheritedLabel = thread.inherited ? `延续「${thread.inherited.title}」的摘要` : '';
  const inheritedShort = thread.inherited ? `延续「${thread.inherited.title}」` : '';
  const summaryLabel = thread.summary ? `已压缩 · ${thread.summary.byName ?? '成员'} · ${dateTime(thread.summary.at)} · 覆盖 ${thread.summary.count} 条` : '';
  const summaryShort = thread.summary ? (compact ? `摘要 (${thread.summary.count})` : `摘要 · ${thread.summary.byName ?? 'AI'} (${thread.summary.count})`) : '';
  return <>
    {!compact && thread.inherited && <button type="button" className="topic-summary inherited" aria-haspopup="dialog" title={inheritedLabel} onClick={() => setSelection({ threadId: thread.id, kind: 'inherited' })}><ChevronRight size={12} aria-hidden="true" /><span>{inheritedShort}</span></button>}
    {thread.summary && <button type="button" className={compact ? 'button small quiet topic-summary-compact' : 'topic-summary'} aria-haspopup="dialog" title={summaryLabel} onClick={() => setSelection({ threadId: thread.id, kind: 'summary' })}>{compact ? <Sparkles size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}<span>{summaryShort}</span></button>}
    {text && <Modal title="上下文摘要" subtitle={kind === 'inherited' ? inheritedLabel : summaryLabel} onClose={() => setSelection(undefined)} className="topic-summary-modal">
      <div className="modal-body topic-summary-body" tabIndex={0} aria-label="摘要正文"><Markdown text={text} /></div>
    </Modal>}
  </>;
}

/** Start a new topic: archive the current one, optionally carrying a summary of it (or of an archived topic). */
export function NewTopicDialog({ snapshot, current, from, usable, invoke, onClose, onDone, personal=false }: { snapshot: Snapshot; current: RoomThread; from?: RoomThread; usable: TeamMember[]; invoke: Invoke; onClose: () => void; onDone: () => void; personal?:boolean }) {
  const source = from ?? current;
  const [title, setTitle] = useState('');
  const [inherit, setInherit] = useState(false);
  const [busy, setBusy] = useState(false);
  const summarizer = useSummarizer(usable);
  async function confirm() {
    setBusy(true);
    try {
      if(personal&&inherit)await invoke('room.compress',{threadId:current.id});
      await invoke('room.archive', { title: title.trim() || undefined, inherit: Boolean(from) || inherit, memberId: summarizer.member?.id, from: from?.id }, from ? `新话题会接着「${from.title}」聊。` : inherit ? '新话题会带上摘要。' : '已创建独立话题。');
      onDone();
    } catch {} finally { setBusy(false); }
  }
  const needsWriter = (Boolean(from) || inherit) && !source.summary;
  return <Modal title={from ? '接着聊' : '开新话题'} onClose={() => { if (!busy) onClose(); }} className="topic-dialog">
    <div className="modal-body">
      {<label className="field">新话题名称<input aria-label="新话题名称" value={title} maxLength={64} onChange={event => setTitle(event.target.value)} placeholder="新话题" /></label>}
      {!from && (!personal||current.id) && <label className="check-row"><input type="checkbox" checked={inherit} onChange={event => setInherit(event.target.checked)} /><span><strong>继承压缩摘要</strong></span></label>}
      {(from || inherit) && (needsWriter || source.summary) && <div className="info-card"><Sparkles size={16} /><div>
        <SummarizerSelect usable={usable} member={summarizer.member} onChange={summarizer.choose} />
      </div></div>}
    </div>
    <div className="modal-footer"><button type="button" className="button quiet" disabled={busy} onClick={onClose}>取消</button>
      <button type="button" className="button primary" disabled={busy || ((from || inherit) && !summarizer.member) || !snapshot.backendReady} onClick={() => void confirm()}>{busy ? <LoaderCircle size={14} className="spin" /> : <MessageSquarePlus size={14} />}{busy && (from || inherit) ? '正在整理摘要…' : '开始新话题'}</button></div>
  </Modal>;
}

/** Every topic in one place: view, rename, compress, export, clear or delete. */
export function TopicPanel({ snapshot, selectedId, usable, invoke, busy, onSelect, onContinue, onExport, onClear, onClose,onChanged,personal=false,historyOnly=false }: {
  snapshot: Snapshot; selectedId: string; usable: TeamMember[]; invoke: Invoke; busy: boolean;
  onSelect: (id: string) => void; onContinue: (thread: RoomThread) => void; onExport: (id: string) => void; onClear: () => void; onClose: () => void;
  personal?:boolean; historyOnly?:boolean; onChanged?:()=>void;
}) {
  const threads = snapshot.room.threads ?? [];
  const currentId = snapshot.room.currentThreadId;
  const summarizer = useSummarizer(usable);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [deleting,setDeleting]=useState<RoomThread>();
  const locked = busy || Boolean(working) || snapshot.room.state.active || Boolean(snapshot.room.state.compressing) || !snapshot.backendReady;
  // Also refresh immediately after a local action while the backend revision reaches other views.
  async function run(id: string, action: () => Promise<unknown>) { setWorking(id); try { await action(); } catch {} finally { setWorking(null); onChanged?.(); } }
  const compress = (thread: RoomThread) => run(thread.id, () => invoke('room.compress', { threadId: thread.id, memberId: summarizer.member?.id }, thread.id === currentId ? '已压缩，成员接下来从摘要继续。' : '摘要已更新。'));
  const remove = (thread: RoomThread) => {if(personal)setDeleting(thread);else if(window.confirm(`删除归档话题「${thread.title}」？这段记录将永久删除，当前话题不受影响。`))void run(thread.id,()=>invoke('room.delete',{threadId:thread.id},'归档话题已删除。'));};
  const rename = () => { if (!renaming) return; const { id, title } = renaming; setRenaming(null); if (title.trim()) void run(id, () => invoke('room.rename', { threadId: id, title })); };
  return <aside className="topic-panel" aria-label="话题管理">
    <header><div><h2>话题 ({threads.length})</h2></div><button type="button" className="icon-button" aria-label="关闭话题管理" title="关闭话题管理" onClick={onClose}><X size={16} /></button></header>
    <div className="topic-panel-tools"><SummarizerSelect usable={usable} member={summarizer.member} onChange={summarizer.choose} /></div>
    <ol className="topic-list">
      {threads.map(thread => {
        const current = thread.id === currentId, selected = thread.id === selectedId, empty = !thread.count;
        return <li key={thread.id} className={`topic-item ${current ? 'current' : ''} ${selected ? 'selected' : ''}`}>
          <div className="topic-item-head">
            {renaming?.id === thread.id ? <input className="topic-rename" autoFocus aria-label="话题名称" value={renaming.title} maxLength={64} onChange={event => setRenaming({ id: thread.id, title: event.target.value })} onKeyDown={event => { if (event.key === 'Enter') rename(); if (event.key === 'Escape') setRenaming(null); }} onBlur={rename} />
              : <strong title={thread.title}>{thread.title}</strong>}
            <span className={`topic-badge ${current ? 'current' : ''}`}>{current ? '当前' : thread.archivedAt ? '归档' : '话题'}</span>
          </div>
          <small className="topic-meta">{thread.count ?? 0} 条消息 · {thread.archivedAt ? `归档于 ${dateTime(thread.archivedAt)}` : `开始于 ${dateTime(thread.createdAt)}`}</small>
          <SummaryNote thread={thread} />
          <div className="topic-actions">
            {!selected && <button type="button" className="button small quiet" disabled={personal&&locked} onClick={() => onSelect(thread.id)}><Eye size={13} />{personal?'打开话题':'查看'}</button>}
            <button type="button" className="button small quiet" disabled={locked} onClick={() => setRenaming({ id: thread.id, title: thread.title })}><Pencil size={13} />改名</button>
            <button type="button" className="button small quiet" disabled={locked || historyOnly || (personal&&!current) || (empty && !thread.inherited) || !summarizer.member} onClick={() => void compress(thread)}>{working === thread.id ? <LoaderCircle size={13} className="spin" /> : <Sparkles size={13} />}{thread.summary ? '更新摘要' : '压缩'}</button>
            <button type="button" className="button small quiet" disabled={locked || empty} onClick={() => onExport(thread.id)}><Download size={13} />导出</button>
            {current ? <><button type="button" className="button small quiet" disabled={locked || empty || historyOnly} onClick={onClear}><Eraser size={13} />清空</button>{personal&&<button type="button" className="button small quiet danger" disabled={locked} onClick={()=>remove(thread)}><Trash2 size={13}/>删除</button>}</>
              : <><button type="button" className="button small quiet" disabled={locked} onClick={() => onContinue(thread)}><FileStack size={13} />接着聊</button>
                {!personal && !thread.archivedAt && <button type="button" className="button small quiet" disabled={locked} onClick={() => void run(thread.id, () => invoke('room.archiveExisting', {threadId:thread.id}))}>归档</button>}
                <button type="button" className="button small quiet danger" disabled={locked} onClick={() => remove(thread)}><Trash2 size={13} />删除</button></>}
          </div>
        </li>;
      })}
    </ol>
    {deleting&&<Modal title="删除话题" subtitle={'删除「'+deleting.title+'」的聊天记录？'} onClose={()=>{if(!working)setDeleting(undefined);}}><div className="modal-body"><p>仅删除记录，工作文件保留。</p></div><div className="modal-footer"><button type="button" className="button quiet" disabled={Boolean(working)} onClick={()=>setDeleting(undefined)}>取消</button><button type="button" className="button danger" disabled={locked} onClick={()=>void run(deleting.id,async()=>{await invoke('room.delete',{threadId:deleting.id},'话题已删除。');setDeleting(undefined);})}>确认删除</button></div></Modal>}
  </aside>;
}
