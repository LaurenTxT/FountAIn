import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GitBranch, Send, CornerUpLeft, X } from 'lucide-react';
import type { RoomMessage, Snapshot } from '../shared/types';
import type { Invoke } from './ui';
import { Avatar, type TeamMember } from './members';
import { Markdown } from './Markdown';

export interface SideThreadTarget {
  message: RoomMessage;
  excerpt?: string;
}

interface Turn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  runId?: string;
}

export function SideThreadDrawer({
  target,
  projectId,
  members,
  recentMessages,
  snapshot,
  invoke,
  onClose,
  onBringBack,
}: {
  target: SideThreadTarget;
  projectId?: string;
  members: TeamMember[];
  recentMessages: RoomMessage[];
  snapshot: Snapshot;
  invoke: Invoke;
  onClose: () => void;
  onBringBack: (summary: string) => void;
}) {
  const defaultMember = members.find(m => m.id === target.message.author) ?? members[0];
  const [memberId, setMemberId] = useState(defaultMember?.id ?? '');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sessionIdRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const member = members.find(m => m.id === memberId) ?? defaultMember;

  // Auto-destroy ephemeral session on unmount
  useEffect(() => {
    return () => {
      const sid = sessionIdRef.current;
      if (sid) {
        void invoke('session.delete', { sessionId: sid, discardWorkspace: true }, undefined, { background: true }).catch(() => {});
      }
    };
  }, [invoke]);

  // Live streaming text for the latest assistant turn in this ephemeral session
  const liveReply = useMemo(() => {
    if (!sessionId) return '';
    const activeRun = snapshot.runs.filter(r => r.sessionId === sessionId).at(-1);
    if (!activeRun) return '';
    const evs = snapshot.events.filter(e => e.runId === activeRun.id);
    const deltas = evs.filter(e => e.kind === 'delta').map(e => e.text).join('');
    if (deltas) return deltas;
    return evs.filter(e => e.kind === 'message' && (e.data as any)?.role !== 'user').at(-1)?.text ?? '';
  }, [sessionId, snapshot.events, snapshot.runs]);

  const activeRunStatus = useMemo(() => {
    if (!sessionId) return undefined;
    return snapshot.runs.filter(r => r.sessionId === sessionId).at(-1)?.status;
  }, [sessionId, snapshot.runs]);

  const running = busy || activeRunStatus === 'running' || activeRunStatus === 'queued';

  // Sync completed reply into turns
  useEffect(() => {
    if (!sessionId || !liveReply) return;
    setTurns(prev => {
      const last = prev[prev.length - 1];
      if (last && last.role === 'assistant') {
        if (last.text === liveReply) return prev;
        return [...prev.slice(0, -1), { ...last, text: liveReply }];
      }
      return [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: liveReply }];
    });
  }, [liveReply, sessionId]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, running]);

  async function ask() {
    const q = draft.trim();
    if (!q || running || !member) return;
    setError('');
    setDraft('');
    setBusy(true);
    setTurns(prev => [...prev, { id: `u-${Date.now()}`, role: 'user', text: q }]);
    try {
      let sid = sessionIdRef.current;
      let prompt = q;
      if (!sid) {
        const pid = projectId || snapshot.projects[0]?.id;
        if (!pid) throw new Error('当前没有可用的项目工作区。');
        const created = await invoke<{ id: string }>('session.create', {
          projectId: pid,
          provider: member.executor,
          memberId: member.id,
          title: `[临时分支追问] ${q.slice(0, 24)}`,
          writeMode: 'read-only',
        });
        sid = created.id;
        sessionIdRef.current = sid;
        setSessionId(sid);

        const contextLines = recentMessages
          .slice(-6)
          .filter(m => m.text.trim())
          .map(m => `${m.author === 'user' ? '用户' : (m.authorName || m.author)}：${m.text.replace(/\s+/g, ' ').slice(0, 260)}`)
          .join('\n');
        prompt = [
          '【一次性侧边分支追问 · 只读不改文件】',
          '你正在一个临时侧边分支中，专门解答用户对某条回复里某个具体细节的追问。不要修改项目文件，不要展开跑题，直接清晰解答。',
          contextLines ? `\n【最近上下文摘要】\n${contextLines}` : '',
          `\n【被追问的完整回复（${target.message.authorName || target.message.author}）】\n${target.message.text.slice(0, 3000)}`,
          target.excerpt ? `\n【用户特别划选聚焦的片段】\n${target.excerpt}` : '',
          `\n【用户追问】\n${q}`,
        ].filter(Boolean).join('\n');
      }
      await invoke('session.send', { sessionId: sid, text: prompt, intent: 'message' });
    } catch (e) {
      setError((e as Error).message || '发送失败');
    } finally {
      setBusy(false);
    }
  }

  function handleClose() {
    const sid = sessionIdRef.current;
    if (sid) {
      sessionIdRef.current = null;
      void invoke('session.delete', { sessionId: sid, discardWorkspace: true }, undefined, { background: true }).catch(() => {});
    }
    onClose();
  }

  const lastAssistantText = [...turns].reverse().find(t => t.role === 'assistant')?.text;
  const focusPreview = (target.excerpt || target.message.text)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`#>~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return createPortal(
    <aside className="side-thread-drawer" role="dialog" aria-label="一次性分支追问">
      <div className="side-thread-head">
        <div className="side-thread-title">
          <GitBranch size={14} />
          <span>分支追问</span>
          {member && (
            <select
              className="side-thread-member"
              value={memberId}
              disabled={Boolean(sessionId)}
              title={sessionId ? '已建立分支，关闭后可重选成员' : '选择回答这次追问的成员'}
              onChange={e => setMemberId(e.target.value)}
            >
              {members.map(m => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          )}
        </div>
        <div className="side-thread-head-actions">
          {lastAssistantText && (
            <button
              type="button"
              className="button small quiet"
              title="把这条追问结论带回主会议室输入框"
              onClick={() => {
                onBringBack(`【分支追问结论（${member?.name ?? '成员'}）】\n${lastAssistantText.slice(0, 600)}`);
                handleClose();
              }}
            >
              <CornerUpLeft size={12} />带回主线
            </button>
          )}
          <button type="button" className="icon-button" title="关闭并销毁此临时分支" aria-label="关闭销毁" onClick={handleClose}>
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="side-thread-quote">
        <small>{target.excerpt ? '聚焦选中片段' : `针对 ${target.message.authorName || target.message.author} 的回复`}</small>
        <p>{focusPreview.slice(0, 140)}{focusPreview.length > 140 ? '…' : ''}</p>
      </div>

      <div className="side-thread-body" ref={listRef}>
        {turns.length === 0 && (
          <div className="side-thread-empty">
            {member && <Avatar member={member} size={32} />}
            <p>已继承当前上下文，只专注解答这个细节，不会打断主会议室。问完关闭即销毁。</p>
          </div>
        )}
        {turns.map(t => (
          <div key={t.id} className={`side-thread-msg is-${t.role}`}>
            {t.role === 'assistant' ? <Markdown text={t.text} /> : <span>{t.text}</span>}
          </div>
        ))}
        {running && !liveReply && (
          <div className="side-thread-thinking">正在思考…</div>
        )}
        {error && <div className="side-thread-error">{error}</div>}
      </div>

      <form
        className="side-thread-composer"
        onSubmit={e => {
          e.preventDefault();
          void ask();
        }}
      >
        <input
          type="text"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          placeholder="针对这个点直接追问…"
          disabled={running}
          autoFocus
        />
        <button type="submit" className="button small primary" disabled={!draft.trim() || running} aria-label="发送追问">
          <Send size={13} />
        </button>
      </form>
    </aside>,
    document.body,
  );
}
