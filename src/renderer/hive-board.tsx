import { useMemo, useState, type CSSProperties } from 'react';
import { Crown, GitBranch } from 'lucide-react';
import type { Round, Task } from '../shared/project-flow';
import type { Run, Session, TimelineEvent } from '../shared/types';
import { Avatar, type TeamMember } from './members';
import './hive-board.css';

interface HiveBoardProps {
  projectId: string;
  people: TeamMember[];
  leadId?: string;
  speakingId?: string;
  rounds?: Round[];
  tasks: Task[];
  runs: Pick<Run, 'id' | 'projectId' | 'sessionId' | 'status'>[];
  sessions: Session[];
  events: TimelineEvent[];
  live: boolean;
  ready: (member: TeamMember) => boolean;
  selectedMemberId: string | null;
  onSelectMember: (memberId: string) => void;
  onSpawnBranch?: () => void;
}

function summarizeLiveEvent(ev?: TimelineEvent): string {
  if (!ev) return '';
  const raw = (ev.text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  if (ev.kind === 'tool') {
    const fileMatch = raw.match(/(?:File\s+|[\w./\\-]+[/\\])([\w.-]+\.(?:py|ts|tsx|md|ipynb|json|csv|pdf|css|html|sh|ps1))/i);
    if (fileMatch) return `处理 ${fileMatch[1]}`;
    if (/python|pytest|node|npm|git|pwsh|powershell/i.test(raw)) {
      const cmd = raw.replace(/^\$env:[^\s;]+[;\s]+/i, '').slice(0, 34);
      return `运行 ${cmd}${raw.length > 34 ? '…' : ''}`;
    }
    return `工具: ${raw.slice(0, 28)}${raw.length > 28 ? '…' : ''}`;
  }
  if (ev.kind === 'reasoning') return `思考: ${raw.slice(0, 32)}${raw.length > 32 ? '…' : ''}`;
  if (ev.kind === 'delta') return `输出: ${raw.slice(-32)}`;
  return raw.slice(0, 32);
}

const DONE_STATUSES = new Set(['review_passed', 'review_skipped', 'integrated', 'accepted']);
const ACTIVE_STATUSES = new Set(['running', 'correcting', 'queued']);
const WAIT_STATUSES = new Set(['reviewing', 'awaiting_review', 'pending', 'blocked']);

function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const rad = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + r * Math.cos(rad)).toFixed(1)},${(cy + r * Math.sin(rad)).toFixed(1)}`);
  }
  return pts.join(' ');
}

interface HexGroup {
  id: string;
  title: string;
  done: number;
  total: number;
  ratio: number;
  state: 'active' | 'blocked' | 'waiting' | 'done' | 'idle' | 'off';
  members: TeamMember[];
  primaryMemberId?: string;
  subLabel: string;
}

export function HiveBoard({
  projectId,
  people,
  leadId,
  speakingId,
  rounds = [],
  tasks,
  runs,
  sessions,
  events,
  live,
  ready,
  selectedMemberId,
  onSelectMember,
  onSpawnBranch,
}: HiveBoardProps) {
  const activeTasksAll = useMemo(() => (live ? tasks.filter((t) => t.status !== 'cancelled') : []), [live, tasks]);
  const [viewMode, setViewMode] = useState<'groups' | 'members'>(() => (activeTasksAll.length > 0 ? 'groups' : 'members'));
  const effectiveMode = activeTasksAll.length === 0 ? 'members' : viewMode;

  // Map each memberId -> concrete live activity from their currently running run(s)
  const liveByMember = useMemo(() => {
    const map = new Map<string, { count: number; action: string; runIds: string[] }>();
    const activeRuns = runs.filter((r) => r.projectId === projectId && ['running', 'queued'].includes(r.status));
    for (const run of activeRuns) {
      const sess = sessions.find((s) => s.id === run.sessionId);
      const mid = sess?.memberId ?? sess?.provider;
      if (!mid) continue;
      const latestEv = [...events]
        .reverse()
        .find((ev) => ev.runId === run.id && ['tool', 'reasoning', 'delta', 'status'].includes(ev.kind) && ev.text?.trim());
      const action = summarizeLiveEvent(latestEv) || (run.status === 'queued' ? '排队启动中…' : '连接模型中…');
      const prev = map.get(mid);
      if (prev) {
        prev.count += 1;
        prev.runIds.push(run.id);
        if (!prev.action && action) prev.action = action;
      } else {
        map.set(mid, { count: 1, action, runIds: [run.id] });
      }
    }
    return map;
  }, [projectId, runs, sessions, events]);

  const { center, satellites, totalDone, totalTasks } = useMemo(() => {
    if (!people.length) return { center: undefined, satellites: [] as TeamMember[], totalDone: 0, totalTasks: 0 };
    const leader = people.find((m) => m.id === leadId) ?? people[0];
    const others = people.filter((m) => m.id !== leader.id);
    const done = activeTasksAll.filter((t) => DONE_STATUSES.has(t.status)).length;
    return { center: leader, satellites: others, totalDone: done, totalTasks: activeTasksAll.length };
  }, [people, leadId, activeTasksAll]);

  const groups = useMemo<HexGroup[]>(() => {
    if (!activeTasksAll.length) return [];
    const byId = new Map(people.map((m) => [m.id, m]));
    const buildGroup = (id: string, title: string, list: Task[]): HexGroup => {
      const done = list.filter((t) => DONE_STATUSES.has(t.status)).length;
      const running = list.filter((t) => ACTIVE_STATUSES.has(t.status)).length;
      const blocked = list.some((t) => t.status === 'blocked');
      const waiting = list.some((t) => WAIT_STATUSES.has(t.status));
      const state: HexGroup['state'] = running > 0 ? 'active' : blocked ? 'blocked' : waiting ? 'waiting' : done === list.length && list.length > 0 ? 'done' : 'idle';
      const memberIds = [...new Set(list.map((t) => t.memberId))];
      const members = memberIds.map((mid) => byId.get(mid)).filter((m): m is TeamMember => Boolean(m));
      return {
        id,
        title,
        done,
        total: list.length,
        ratio: list.length > 0 ? done / list.length : 0,
        state,
        members,
        primaryMemberId: members[0]?.id,
        subLabel: `${done}/${list.length}`,
      };
    };

    if (rounds.length > 1) {
      return rounds
        .map((r) => buildGroup(r.id, `R${r.index + 1} ${r.title}`, activeTasksAll.filter((t) => t.roundId === r.id)))
        .filter((g) => g.total > 0)
        .slice(0, 6);
    }
    return activeTasksAll.slice(0, 6).map((t) => buildGroup(t.id, t.title, [t]));
  }, [activeTasksAll, rounds, people]);

  if (!center) return null;

  const W = 360;
  const H = 268;
  const cx = W / 2;
  const cy = H / 2 + 4;
  const R = 54;
  const dist = R * 1.82;

  const slotAnglesFor = (n: number) =>
    n === 1 ? [0] : n === 2 ? [-150, -30] : n === 3 ? [-90, 30, 150] : n === 4 ? [-150, -30, 30, 150] : n === 5 ? [-90, -30, 30, 150, -150] : [-90, -30, 30, 90, 150, -150];

  const memberStats = (member: TeamMember) => {
    const mine = activeTasksAll.filter((t) => t.memberId === member.id);
    const done = mine.filter((t) => DONE_STATUSES.has(t.status)).length;
    const isSpeaking = speakingId === member.id;
    const activeTasks = mine.filter((t) => ACTIVE_STATUSES.has(t.status));
    const activeTask = activeTasks[0];
    const liveInfo = liveByMember.get(member.id);
    const activeCount = Math.max(activeTasks.length, liveInfo?.count ?? 0);
    const blockedTask = mine.find((t) => t.status === 'blocked');
    const waitTask = mine.find((t) => WAIT_STATUSES.has(t.status));
    const state: 'active' | 'blocked' | 'waiting' | 'done' | 'idle' | 'off' =
      isSpeaking || activeTask || liveInfo ? 'active' : blockedTask ? 'blocked' : waitTask ? 'waiting' : mine.length > 0 && done === mine.length ? 'done' : ready(member) ? 'idle' : 'off';
    const concreteAction = liveInfo?.action || activeTask?.title || '';
    const label = activeCount > 1
      ? `×${activeCount} · ${concreteAction || '并行中'}`
      : concreteAction
        ? concreteAction
        : isSpeaking
          ? '回复中'
          : blockedTask
            ? '需处理'
            : waitTask
              ? '待复核'
              : mine.length > 0
                ? `${done}/${mine.length}`
                : ready(member)
                  ? '待命'
                  : '离线';
    const ratio = mine.length > 0 ? done / mine.length : state === 'done' ? 1 : 0;
    return { mine, done, total: mine.length, activeCount, state, label, ratio, headline: concreteAction || (blockedTask ?? waitTask ?? mine[0])?.title };
  };

  const centerStats = memberStats(center);
  const centerRatio = totalTasks > 0 ? totalDone / totalTasks : centerStats.ratio;
  const perimeter = R * 6;
  const runningSubagents = activeTasksAll.filter((t) => ACTIVE_STATUSES.has(t.status)).length;
  const isLiveAny = Boolean(speakingId) || runningSubagents > 0;

  const hexItems: HexGroup[] =
    effectiveMode === 'groups'
      ? groups
      : satellites.slice(0, 6).map((m) => {
          const st = memberStats(m);
          return {
            id: m.id,
            title: m.name,
            done: st.done,
            total: st.total,
            ratio: st.ratio,
            state: st.state,
            members: [m],
            primaryMemberId: m.id,
            subLabel: st.label,
          };
        });

  const angles = slotAnglesFor(hexItems.length);
  const satNodes = hexItems.map((item, idx) => {
    const deg = angles[idx] ?? -90 + idx * 60;
    const rad = (Math.PI / 180) * deg;
    return { item, x: cx + Math.cos(rad) * dist, y: cy + Math.sin(rad) * dist };
  });

  return (
    <div className="hive-board" role="region" aria-label="成员蜂巢协作图">
      <div className="hive-head">
        <span className="hive-title">蜂巢协作{runningSubagents > 0 ? ` · ${runningSubagents} 并行` : ''}</span>
        <div className="hive-head-right">
          {activeTasksAll.length > 0 && (
            <div className="hive-view-toggle" role="tablist" aria-label="蜂巢聚合方式">
              <button type="button" role="tab" aria-selected={effectiveMode === 'groups'} className={effectiveMode === 'groups' ? 'on' : ''} onClick={() => setViewMode('groups')}>任务组</button>
              <button type="button" role="tab" aria-selected={effectiveMode === 'members'} className={effectiveMode === 'members' ? 'on' : ''} onClick={() => setViewMode('members')}>成员</button>
            </div>
          )}
          {onSpawnBranch && (
            <button type="button" className="hive-branch-btn" title="给当前工作动态挂一个新的分叉子 Agent（独立目录沉淀 synthesis.md）" onClick={onSpawnBranch}>
              <GitBranch size={11} />挂分叉
            </button>
          )}
          <span className={`hive-live ${isLiveAny ? 'on' : ''}`}>
            <i aria-hidden="true" />
            {isLiveAny ? 'Live' : live ? '进行中' : '待命'}
          </span>
        </div>
      </div>

      <div className="hive-canvas-stage">
      <div className="hive-canvas-wrap">
        <svg className="hive-svg" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <defs>
            <marker id="hive-arrow-blue" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M0,1 L7,4 L0,7 z" fill="#60a5fa" />
            </marker>
            <marker id="hive-arrow-amber" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M0,1 L7,4 L0,7 z" fill="#f59e0b" />
            </marker>
          </defs>

          {satNodes.map(({ item, x, y }) => (
            <g key={item.id} className={`hive-hex-group state-${item.state} ${selectedMemberId && selectedMemberId === item.primaryMemberId ? 'selected' : ''}`}>
              <polygon className="hive-hex-bg" points={hexPoints(x, y, R)} />
              {item.ratio > 0 && (
                <polygon className="hive-hex-progress" points={hexPoints(x, y, R)} strokeDasharray={`${(perimeter * item.ratio).toFixed(1)} ${perimeter}`} />
              )}
            </g>
          ))}

          <g className={`hive-hex-group is-center state-${centerStats.state} ${selectedMemberId === center.id ? 'selected' : ''}`}>
            <polygon className="hive-hex-bg center" points={hexPoints(cx, cy, R + 3)} />
            {centerRatio > 0 && (
              <polygon className="hive-hex-progress" points={hexPoints(cx, cy, R + 3)} strokeDasharray={`${((R + 3) * 6 * centerRatio).toFixed(1)} ${(R + 3) * 6}`} />
            )}
          </g>

          {satNodes.map(({ item, x, y }) => {
            if (item.state !== 'active' && item.state !== 'waiting' && item.state !== 'blocked') return null;
            const mx = (cx + x) / 2 + (y - cy) * 0.14;
            const my = (cy + y) / 2 - (x - cx) * 0.14;
            const isActive = item.state === 'active';
            return (
              <path
                key={`arc-${item.id}`}
                className={`hive-arc ${isActive ? 'is-active' : 'is-wait'}`}
                d={`M ${cx} ${cy} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`}
                markerEnd={isActive ? 'url(#hive-arrow-blue)' : 'url(#hive-arrow-amber)'}
              />
            );
          })}
        </svg>

        <button
          type="button"
          className={`hive-node is-center state-${centerStats.state} ${selectedMemberId === center.id ? 'selected' : ''}`}
          style={{ left: `${(cx / W) * 100}%`, top: `${(cy / H) * 100}%`, '--node-color': center.color || 'var(--accent)' } as CSSProperties}
          title={`${center.name}（Coordinator / Leader）· ${totalTasks > 0 ? `${totalDone}/${totalTasks} done` : centerStats.label}`}
          onClick={() => onSelectMember(center.id)}
        >
          <span className="hive-crown" aria-hidden="true"><Crown size={14} /></span>
          <Avatar member={center} size={38} ring={false} mood={centerStats.state === 'active' ? 'working' : undefined} />
          <strong className="hive-node-name">{center.name}</strong>
          <small className="hive-node-sub">{totalTasks > 0 ? `${totalDone}/${totalTasks} done` : centerStats.label}</small>
        </button>

        {satNodes.map(({ item, x, y }) => (
          <button
            key={item.id}
            type="button"
            className={`hive-node state-${item.state} ${selectedMemberId && selectedMemberId === item.primaryMemberId ? 'selected' : ''}`}
            style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` } as CSSProperties}
            title={`${item.title} · ${item.subLabel}（点击打开快捷操作）`}
            onClick={() => { if (item.primaryMemberId) onSelectMember(item.primaryMemberId); }}
          >
            {effectiveMode === 'groups' ? (
              <>
                <strong className="hive-node-name">{item.title}</strong>
                <div className="hive-mini-avatars">
                  {item.members.slice(0, 3).map((m) => (
                    <Avatar key={m.id} member={m} size={22} ring={false} mood={item.state === 'active' ? 'working' : undefined} />
                  ))}
                </div>
                <small className="hive-node-sub">{item.subLabel}</small>
              </>
            ) : (
              <>
                {item.members[0] && <Avatar member={item.members[0]} size={34} ring={false} mood={item.state === 'active' ? 'working' : undefined} />}
                <strong className="hive-node-name">{item.title}</strong>
                <small className="hive-node-sub">{item.subLabel}</small>
              </>
            )}
          </button>
        ))}
      </div>
      </div>

      {liveByMember.size > 0 && (
        <div className="hive-live-feed" aria-label="子 Agent 实时动作">
          {[...liveByMember.entries()].map(([mid, info]) => {
            const m = people.find((p) => p.id === mid);
            if (!m) return null;
            return (
              <div key={mid} className="hive-feed-row">
                <Avatar member={m} size={16} ring={false} mood="working" />
                <strong>{m.name}{info.count > 1 ? ` ×${info.count}` : ''}</strong>
                <span>{info.action}</span>
              </div>
            );
          })}
        </div>
      )}

      <div className="hive-legend" aria-hidden="true">
        <span><i className="leg-done" />已完成</span>
        <span><i className="leg-active" />执行 / 回复</span>
        <span><i className="leg-wait" />等待 / 复核</span>
      </div>
    </div>
  );
}
