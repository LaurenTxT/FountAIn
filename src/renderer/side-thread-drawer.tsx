import { chatImage } from './project-document';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GitBranch, Send, CornerUpLeft, StopCircle, Trash2, X } from 'lucide-react';
import type { GeneratedImage, RoomMessage, Snapshot, TimelineEvent } from '../shared/types';
import { GeneratedImages } from './generated-images';
import type { Invoke } from './ui';
import { Avatar, type TeamMember } from './members';
import { Markdown } from './Markdown';

export interface SideThreadTarget {
  message: RoomMessage;
  excerpt?: string;
  image?: GeneratedImage;
}

interface Turn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  runId?: string;
}

interface SavedSideThread {
  sessionId: string | null;
  memberId: string;
  turns: Turn[];
  excerpt?: string;
  updatedAt: number;
}

const SIDE_THREADS_KEY = 'fountain.sideThreads.v1';
export const SIDE_THREADS_EVENT = 'fountain:side-threads';

export interface MessageSideThreadSummary {
  key: string;
  excerpt?: string;
  turnCount: number;
  memberId: string;
  updatedAt: number;
}

export function listMessageSideThreads(projectId: string | undefined, messageId: string): MessageSideThreadSummary[] {
  try {
    const raw = localStorage.getItem(SIDE_THREADS_KEY);
    if (!raw) return [];
    const map = JSON.parse(raw) as Record<string, SavedSideThread>;
    const prefix = `${projectId || 'global'}::${messageId}::`;
    return Object.entries(map)
      .filter(([k, v]) => k.startsWith(prefix) && Array.isArray(v?.turns) && v.turns.length > 0)
      .map(([key, v]) => ({
        key,
        excerpt: v.excerpt || (key.slice(prefix.length) || undefined),
        turnCount: v.turns.length,
        memberId: v.memberId,
        updatedAt: v.updatedAt ?? 0,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function sideThreadKey(projectId: string | undefined, target: SideThreadTarget): string {
  const excerptKey = (target.excerpt ?? '').trim().slice(0, 80);
  return `${projectId || 'global'}::${target.message.id}::${excerptKey}`;
}

function loadSavedThread(key: string): SavedSideThread | undefined {
  try {
    const raw = localStorage.getItem(SIDE_THREADS_KEY);
    if (!raw) return undefined;
    const map = JSON.parse(raw) as Record<string, SavedSideThread>;
    return map[key];
  } catch {
    return undefined;
  }
}

function persistSavedThread(key: string, data: SavedSideThread | null) {
  try {
    const raw = localStorage.getItem(SIDE_THREADS_KEY);
    const map: Record<string, SavedSideThread> = raw ? JSON.parse(raw) : {};
    if (!data) {
      delete map[key];
    } else {
      map[key] = data;
      const entries = Object.entries(map).sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
      if (entries.length > 40) {
        for (const [oldKey] of entries.slice(40)) delete map[oldKey];
      }
    }
    localStorage.setItem(SIDE_THREADS_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event(SIDE_THREADS_EVENT));
  } catch {}
}

export function SideThreadDrawer({
  target,
  projectId,
  members,
  recentMessages,
  snapshot,
  invoke,
  onDocument,
  onClose,
  onBringBack,
  stackIndex = 0,
  zIndex,
  onFocus,
}: {
  target: SideThreadTarget;
  projectId?: string;
  members: TeamMember[];
  recentMessages: RoomMessage[];
  snapshot: Snapshot;
  invoke: Invoke;
  onDocument?: (target: string) => void;
  onClose: () => void;
  onBringBack: (summary: string) => void;
  stackIndex?: number;
  zIndex?: number;
  onFocus?: () => void;
}) {
  const storageKey = useMemo(() => sideThreadKey(projectId, target), [projectId, target.message.id, target.excerpt]);
  const initialSaved = useMemo(() => loadSavedThread(storageKey), [storageKey]);
  const defaultMember = members.find(m => m.id === target.message.author) ?? members[0];
  const [memberId, setMemberId] = useState(initialSaved?.memberId || defaultMember?.id || '');
  const initialSessionId = initialSaved?.sessionId && snapshot.sessions.some(s => s.id === initialSaved.sessionId)
    ? initialSaved.sessionId
    : null;
  const [sessionId, setSessionId] = useState<string | null>(initialSessionId);
  const [turns, setTurns] = useState<Turn[]>(initialSaved?.turns ?? []);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fetchedEvents, setFetchedEvents] = useState<TimelineEvent[]>([]);
  const [pendingRunBaselineId, setPendingRunBaselineId] = useState<string | null>(null);
  const [pendingStartedAt, setPendingStartedAt] = useState<number>(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [box, setBox] = useState(() => {
    const w = Math.min(720, Math.max(540, Math.round(window.innerWidth * 0.44)), window.innerWidth - 48);
    const h = Math.min(820, Math.round(window.innerHeight * 0.84), window.innerHeight - 64);
    const maxX = Math.max(24, window.innerWidth - w - 24);
    const maxY = Math.max(32, window.innerHeight - h - 24);
    return {
      w,
      h,
      x: Math.max(24, Math.min(maxX, Math.round((window.innerWidth - w) / 2) + 80 - stackIndex * 32)),
      y: Math.max(32, Math.min(maxY, Math.round((window.innerHeight - h) / 2) + stackIndex * 24)),
    };
  });
  const sessionIdRef = useRef<string | null>(initialSessionId);
  const listRef = useRef<HTMLDivElement | null>(null);

  const startDrag = (ev: React.PointerEvent, mode: 'move' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se') => {
    if (mode === 'move' && (ev.target as HTMLElement).closest('button, select, input')) return;
    ev.preventDefault();
    const startX = ev.clientX;
    const startY = ev.clientY;
    const orig = { ...box };
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      let { x, y, w, h } = orig;
      const minW = 320;
      const minH = 260;
      if (mode === 'move') {
        x = Math.max(8, Math.min(window.innerWidth - w - 8, orig.x + dx));
        y = Math.max(8, Math.min(window.innerHeight - h - 8, orig.y + dy));
      } else {
        if (mode.includes('e')) w = Math.max(minW, Math.min(window.innerWidth - orig.x - 8, orig.w + dx));
        if (mode.includes('s')) h = Math.max(minH, Math.min(window.innerHeight - orig.y - 8, orig.h + dy));
        if (mode.includes('w')) {
          const nw = Math.max(minW, Math.min(orig.x + orig.w - 8, orig.w - dx));
          x = orig.x + (orig.w - nw);
          w = nw;
        }
        if (mode.includes('n')) {
          const nh = Math.max(minH, Math.min(orig.y + orig.h - 8, orig.h - dy));
          y = orig.y + (orig.h - nh);
          h = nh;
        }
      }
      setBox({ x, y, w, h });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const member = members.find(m => m.id === memberId) ?? defaultMember;

  const lastSyncedSigRef = useRef('');

  // Persist branch turns & sessionId so closing the drawer never loses history,
  // and sync completed Q&A into room contextOnly messages so all room members can see them.
  useEffect(() => {
    if (!turns.length && !sessionId) return;
    persistSavedThread(storageKey, { sessionId, memberId, turns, excerpt: target.excerpt, updatedAt: Date.now() });
    const pairs: { question: string; answer: string }[] = [];
    for (let i = 0; i < turns.length; i++) {
      if (turns[i].role === 'user') {
        const next = turns[i + 1];
        if (next && next.role === 'assistant' && next.text.trim()) {
          pairs.push({ question: turns[i].text.trim(), answer: next.text.trim() });
        }
      }
    }
    if (!pairs.length) return;
    const sig = `${storageKey}:${pairs.length}:${pairs[pairs.length - 1]?.answer.length ?? 0}`;
    if (sig === lastSyncedSigRef.current) return;
    lastSyncedSigRef.current = sig;
    const roomId = projectId ? `project:${projectId}` : 'global';
    void invoke('room.syncSideThread', {
      roomId,
      branchKey: storageKey,
      excerpt: target.excerpt,
      memberName: member?.name || memberId,
      turns: pairs,
    }).catch(() => {});
  }, [storageKey, sessionId, memberId, turns, target.excerpt, projectId, member?.name, invoke]);

  const latestRun = useMemo(() => {
    if (!sessionId) return undefined;
    return snapshot.runs.filter(r => r.sessionId === sessionId).at(-1);
  }, [sessionId, snapshot.runs]);

  useEffect(() => {
    if (pendingRunBaselineId && latestRun?.id && latestRun.id !== pendingRunBaselineId) {
      setPendingRunBaselineId(null);
    }
  }, [pendingRunBaselineId, latestRun?.id]);

  // Ignore the previous turn's completed run while waiting for the newly sent turn's run to appear
  const activeRun = pendingRunBaselineId && latestRun?.id === pendingRunBaselineId ? undefined : latestRun;

  const activeRunStatus = activeRun?.status;

  // Fetch persisted session events on run creation/completion so replies never get missed if snapshot.events rotates
  useEffect(() => {
    if (!sessionId || !activeRun) { setFetchedEvents([]); return; }
    let alive = true;
    void invoke<TimelineEvent[]>('session.events', { sessionId }, undefined, { background: true })
      .then(evs => { if (alive) setFetchedEvents(evs); })
      .catch(() => {});
    return () => { alive = false; };
  }, [sessionId, activeRun?.id, activeRunStatus, invoke]);

  const mergedEvents = useMemo(() => {
    if (!activeRun) return [] as TimelineEvent[];
    return [...new Map([...fetchedEvents, ...snapshot.events].filter(e => e.runId === activeRun.id).map(e => [e.id, e])).values()];
  }, [activeRun, fetchedEvents, snapshot.events]);

  // Live streaming text for the latest assistant turn in this ephemeral session
  const liveReply = useMemo(() => {
    if (!mergedEvents.length) return '';
    const deltas = mergedEvents.filter(e => e.kind === 'delta').map(e => e.text).join('');
    if (deltas) return deltas;
    return mergedEvents.filter(e => e.kind === 'message' && (e.data as any)?.role !== 'user').at(-1)?.text ?? '';
  }, [mergedEvents]);

  const running = busy || activeRunStatus === 'running' || activeRunStatus === 'queued';

  useEffect(() => {
    if (!running) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  const activity = useMemo(() => {
    if (!running) return undefined;
    const steps: string[] = [];
    let reasoning = '';
    let lastEventAt: string | undefined;
    let phaseLabel = activeRunStatus === 'queued' ? '排队中' : '思考中';
    for (const ev of mergedEvents) {
      if (ev.at) lastEventAt = ev.at;
      if (ev.kind === 'tool' && (ev.data as any)?.type !== 'tool_result') {
        const name = String((ev.data as any)?.name ?? (ev.data as any)?.tool ?? '').toLowerCase();
        const label = /read|view|open|cat/.test(name)
          ? '正在查阅文件'
          : /grep|search|glob|find|list/.test(name)
            ? '正在检索资料'
            : /bash|shell|exec|command|terminal/.test(name)
              ? '正在运行验证'
              : '正在处理';
        phaseLabel = label;
        const inp = ((ev.data as any)?.input ?? {}) as Record<string, unknown>;
        const target = String(inp.file_path ?? inp.path ?? inp.pattern ?? inp.query ?? '').split(/[\\/]/).pop() || '';
        const stepText = target ? `${label} · ${target}` : label;
        if (steps[steps.length - 1] !== stepText) steps.push(stepText);
      } else if ((ev.kind === 'status' || (ev.kind as string) === 'reasoning') && ev.text?.trim()) {
        reasoning = ev.text.trim().slice(-400);
      }
    }
    const startMs = activeRun?.createdAt ? Date.parse(activeRun.createdAt) : (pendingStartedAt || nowMs);
    const totalSec = Math.max(0, Math.floor((nowMs - (Number.isFinite(startMs) ? startMs : nowMs)) / 1000));
    const lastMs = lastEventAt ? Date.parse(lastEventAt) : NaN;
    const idleSec = Number.isFinite(lastMs) ? Math.max(0, Math.floor((nowMs - lastMs) / 1000)) : totalSec;
    const tone = idleSec >= 90 ? 'stale' : lastEventAt && idleSec < 15 ? 'active' : 'wait';
    const fmt = (s: number) => s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
    const heartbeat = lastEventAt
      ? (idleSec < 5 ? '刚刚有动态' : `${fmt(idleSec)} 前有动态`)
      : (idleSec >= 90 ? `已静默 ${fmt(idleSec)}` : '');
    return { phaseLabel, steps: steps.slice(-4), reasoning, totalText: fmt(totalSec), heartbeat, tone };
  }, [running, activeRunStatus, activeRun?.createdAt, pendingStartedAt, mergedEvents, nowMs]);

  // Surface run errors immediately instead of silently hanging
  useEffect(() => {
    if (!activeRun) return;
    if (['failed', 'rate_limited', 'stopped'].includes(activeRun.status) && activeRun.error) {
      setError(activeRun.error);
    }
  }, [activeRun?.id, activeRun?.status, activeRun?.error]);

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
    setPendingRunBaselineId(latestRun?.id ?? null);
    setPendingStartedAt(Date.now());
    setBusy(true);
    setTurns(prev => [...prev, { id: `u-${Date.now()}`, role: 'user', text: q }]);
    try {
      let sid = sessionIdRef.current;
      if (sid && !snapshot.sessions.some(s => s.id === sid)) {
        sid = null;
        sessionIdRef.current = null;
        setSessionId(null);
      }
      let prompt = q;
      if (!sid) {
        const pid = projectId || snapshot.projects[0]?.id;
        if (!pid) throw new Error('当前没有可用的项目工作区。');
        const created = await invoke<{ id: string }>('session.create', {
          projectId: pid,
          provider: member.executor,
          memberId: member.id,
          title: `[临时分支追问] ${q.slice(0, 24)}`,
          writeMode: false,
        });
        sid = created.id;
        sessionIdRef.current = sid;
        setSessionId(sid);

        const priorBranch = turns.slice(-6).map(t => `${t.role === 'user' ? '用户' : member.name}：${t.text.slice(0, 400)}`).join('\n');
        const compressedMsg = [...recentMessages]
          .reverse()
          .find(m => m.text.trim() && (
            (m as unknown as { summary?: boolean; compressed?: boolean }).summary
            || (m as unknown as { summary?: boolean; compressed?: boolean }).compressed
            || (m.system && /压缩|摘要|summary|compact/i.test(m.text))
          ));
        const compressedSummary = compressedMsg ? compressedMsg.text.trim().slice(0, 1800) : '';
        const contextLines = recentMessages
          .filter(m => m.text.trim() && m.id !== compressedMsg?.id && !m.system)
          .slice(-10)
          .map(m => `${m.author === 'user' ? '用户' : (m.authorName || m.author)}：${m.text.replace(/\s+/g, ' ').slice(0, 300)}`)
          .join('\n');
        prompt = [
          '【一次性侧边分支追问 · 只读不改文件】',
          '你正在一个临时侧边分支中，专门解答用户对某条回复里某个具体细节的追问。你可以参考下方主房间的压缩历史上下文和最近对话，但回答重点必须紧扣【被追问的完整回复】以及【用户特别划选聚焦的片段】。不要修改项目文件，不要展开跑题，直接清晰解答。无论用户用中文还是英文提问，一律使用中文回答，并在关键概念、术语或核心要点处采用中英双语对照（除非用户明确要求纯英文产出）。若需要画 ```text 字符图，图内一律只用纯英文和标准 ASCII 符号（| - + o >），禁止混入中文或宽窄不一的 Unicode 符号，防止对齐错位。',
          compressedSummary ? `\n【主房间压缩历史上下文】\n${compressedSummary}` : '',
          contextLines ? `\n【主房间最近上下文】\n${contextLines}` : '',
          `\n【重点 · 被追问的完整回复（${target.message.authorName || target.message.author}）】\n${target.message.text.slice(0, 3500)}`,
          target.excerpt ? `\n【核心聚焦 · 用户特别划选的片段】\n${target.excerpt}` : '',
          priorBranch ? `\n【本分支此前追问记录】\n${priorBranch}` : '',
          `\n【用户追问】\n${q}`,
        ].filter(Boolean).join('\n');
      }
      await invoke('session.send', {
        sessionId: sid,
        text: prompt,
        intent: 'message',
        ...(target.image && !turns.length ? { attachments: [target.image] } : {}),
      });
    } catch (e) {
      setPendingRunBaselineId(null);
      setError((e as Error).message || '发送失败');
    } finally {
      setBusy(false);
    }
  }

  function handleClose() {
    onClose();
  }

  function handleClear() {
    const sid = sessionIdRef.current;
    if (sid) {
      sessionIdRef.current = null;
      void invoke('session.delete', { sessionId: sid, discardWorkspace: true }, undefined, { background: true }).catch(() => {});
    }
    setSessionId(null);
    setTurns([]);
    setFetchedEvents([]);
    setPendingRunBaselineId(null);
    setPendingStartedAt(0);
    setError('');
    persistSavedThread(storageKey, null);
  }

  const lastAssistantText = [...turns].reverse().find(t => t.role === 'assistant')?.text;
  const knownImages = useMemo(() => {
    const out: GeneratedImage[] = [];
    const seen = new Set<string>();
    const push = (img?: GeneratedImage) => {
      if (!img || seen.has(img.id)) return;
      seen.add(img.id);
      out.push(img);
    };
    push(target.image);
    for (const img of target.message.generatedImages ?? []) push(img);
    for (let i = recentMessages.length - 1; i >= 0; i--) {
      for (const img of recentMessages[i]?.generatedImages ?? []) push(img);
    }
    return out;
  }, [target.image, target.message.generatedImages, recentMessages]);

  function matchKnownImage(rawTarget: string): GeneratedImage | undefined {
    if (!knownImages.length) return undefined;
    const raw = rawTarget.replace(/^<|>$/g, '').replace(/[?#].*$/, '');
    let clean = raw;
    try { clean = decodeURIComponent(raw); } catch { /* keep raw */ }
    const base = (clean.split(/[\\/]/).pop() ?? '').toLowerCase();
    if (!base) return undefined;
    return knownImages.find(img => img.name.toLowerCase() === base || clean.toLowerCase().endsWith('/' + img.name.toLowerCase()));
  }

  return createPortal(
    <aside
      className="side-thread-drawer"
      role="dialog"
      aria-label="一次性分支追问"
      onPointerDown={() => onFocus?.()}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, ...(zIndex !== undefined ? { zIndex } : {}) }}
    >
      <div className="st-resizer st-n" onPointerDown={e => startDrag(e, 'n')} />
      <div className="st-resizer st-s" onPointerDown={e => startDrag(e, 's')} />
      <div className="st-resizer st-e" onPointerDown={e => startDrag(e, 'e')} />
      <div className="st-resizer st-w" onPointerDown={e => startDrag(e, 'w')} />
      <div className="st-resizer st-nw" onPointerDown={e => startDrag(e, 'nw')} />
      <div className="st-resizer st-ne" onPointerDown={e => startDrag(e, 'ne')} />
      <div className="st-resizer st-sw" onPointerDown={e => startDrag(e, 'sw')} />
      <div className="st-resizer st-se" onPointerDown={e => startDrag(e, 'se')} />
      <div className="side-thread-head" onPointerDown={e => startDrag(e, 'move')}>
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
          {turns.length > 0 && (
            <button type="button" className="icon-button" title="清空此分支记录" aria-label="清空分支记录" onClick={handleClear}>
              <Trash2 size={13} />
            </button>
          )}
          <button type="button" className="icon-button" title="收起（保留记录）" aria-label="收起" onClick={handleClose}>
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="side-thread-body" ref={listRef}>
        {(() => {
          const originMember = members.find(m => m.id === target.message.author) ?? member;
          const rawQuote = (target.excerpt || target.message.text).trim();
          const clippedQuote = rawQuote.length > 360 ? `${rawQuote.slice(0, 360).trimEnd()}…` : rawQuote;
          return (
            <div className="side-thread-row is-left">
              <Avatar member={originMember} size={26} />
              <div className="side-thread-bubble is-left">
                {target.image && <GeneratedImages images={[target.image]} invoke={invoke} />}
                <Markdown text={clippedQuote} onDocument={onDocument} />
              </div>
            </div>
          );
        })()}
        {turns.map(t => {
          if (t.role !== 'assistant') {
            return (
              <div key={t.id} className="side-thread-row is-right">
                <div className="side-thread-bubble is-right">
                  <span>{t.text}</span>
                </div>
              </div>
            );
          }
          const turnImages: GeneratedImage[] = [];
          const turnImageIds = new Set<string>();
          const turnCaptions: Record<string, string> = {};
          const imgRe = /!?\[([^\]]*)\]\(([^)\s]+)\)/g;
          let im: RegExpExecArray | null;
          while ((im = imgRe.exec(t.text))) {
            const found = matchKnownImage(im[2]);
            if (found) {
              if (!turnImageIds.has(found.id)) {
                turnImageIds.add(found.id);
                turnImages.push(found);
              }
              const cap = im[1].trim();
              if (cap && !turnCaptions[found.id]) turnCaptions[found.id] = cap;
            }
          }
          const renderedIds = new Set<string>();
          const renderInlineImage = (imgTarget: string, _label: string, key: string) => {
            const found = matchKnownImage(imgTarget);
            if (!found) return chatImage(projectId, invoke, onDocument, imgTarget, _label, key);
            renderedIds.add(found.id);
            return <GeneratedImages key={key} images={[found]} allImages={turnImages} captions={turnCaptions} invoke={invoke} />;
          };
          const renderInlineImageGroup = (targets: string[], key: string) => {
            const matched: GeneratedImage[] = [];
            const seen = new Set<string>();
            for (const itemTarget of targets) {
              const found = matchKnownImage(itemTarget);
              if (found && !seen.has(found.id)) {
                seen.add(found.id);
                renderedIds.add(found.id);
                matched.push(found);
              }
            }
            if (!matched.length) return null;
            return <GeneratedImages key={key} images={matched} allImages={turnImages} captions={turnCaptions} invoke={invoke} />;
          };
          const bodyNode = <Markdown text={t.text} onDocument={onDocument} renderImage={renderInlineImage} renderImageGroup={renderInlineImageGroup} />;
          const remainingImages = turnImages.filter(img => !renderedIds.has(img.id));
          return (
            <div key={t.id} className="side-thread-row is-left">
              <Avatar member={member} size={26} />
              <div className="side-thread-bubble is-left">
                {bodyNode}
                {remainingImages.length > 0 && (
                  <GeneratedImages images={remainingImages} allImages={turnImages} captions={turnCaptions} invoke={invoke} />
                )}
              </div>
            </div>
          );
        })}
        {running && (turns.at(-1)?.role === 'user' || !liveReply) && activity && (
          <div
            className={`room-thinking tone-${activity.tone}`}
            style={member?.color ? ({ '--member-accent': member.color } as Record<string, string>) : undefined}
            aria-live="polite"
          >
            <div className="room-thinking-head">
              <span className={`room-thinking-dot tone-${activity.tone}`} aria-hidden="true" />
              <span className="room-thinking-phase">{activity.phaseLabel}</span>
              <span className="room-thinking-elapsed">{activity.totalText}</span>
              {activity.heartbeat ? <span className="room-thinking-heartbeat">{activity.heartbeat}</span> : null}
            </div>
            {activity.steps.length > 0 && (
              <ul className="room-plan-list room-step-timeline">
                {activity.steps.map((step, i) => (
                  <li key={i} className={`room-plan-item ${i === activity.steps.length - 1 ? 'is-in_progress' : 'is-completed'}`}>
                    <span className="room-plan-mark" aria-hidden="true">{i === activity.steps.length - 1 ? '●' : '✓'}</span>
                    <span>{step}</span>
                  </li>
                ))}
              </ul>
            )}
            {activity.reasoning && <div className="room-thinking-body">{activity.reasoning}</div>}
          </div>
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
          disabled={running}
          autoFocus
        />
        {running && activeRun && (
          <button
            type="button"
            className="button small secondary"
            aria-label="中止追问"
            title="中止"
            onClick={() => void invoke('run.stop', { runId: activeRun.id }).catch(() => {})}
          >
            <StopCircle size={13} />
          </button>
        )}
        <button type="submit" className="button small primary" disabled={!draft.trim() || running} aria-label="发送追问">
          <Send size={13} />
        </button>
      </form>
    </aside>,
    document.body,
  );
}
