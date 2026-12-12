import { useMemo, type CSSProperties } from 'react';
import { Crown, GitBranch, Plus } from 'lucide-react';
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
  onSpawnBranch?: (memberId?: string) => void;
  onStartPlanning?: () => void;
}

const DONE_STATUSES = new Set(['review_passed', 'review_skipped', 'integrated', 'accepted']);
const ACTIVE_STATUSES = new Set(['running', 'correcting', 'queued']);

function summarizeLiveEvent(ev?: TimelineEvent): string {
  if (!ev) return '';
  const raw = (ev.text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  if (ev.kind === 'tool') {
    const fileMatch = raw.match(/(?:File\s+|[\w./\\-]+[/\\])([\w.-]+\.(?:py|ts|tsx|md|ipynb|json|csv|pdf|css|html|sh|ps1))/i);
    if (fileMatch) return `处理 ${fileMatch[1]}`;
    if (/python|pytest|node|npm|git|pwsh|powershell/i.test(raw)) {
      const cmd = raw.replace(/^\$env:[^\s;]+[;\s]+/i, '').slice(0, 32);
      return `运行 ${cmd}${raw.length > 32 ? '…' : ''}`;
    }
    return `工具: ${raw.slice(0, 26)}${raw.length > 26 ? '…' : ''}`;
  }
  if (ev.kind === 'reasoning') return `思考: ${raw.slice(0, 30)}${raw.length > 30 ? '…' : ''}`;
  if (ev.kind === 'delta') return `输出: ${raw.slice(-30)}`;
  return raw.slice(0, 30);
}

interface SubagentItem {
  id: string;
  title: string;
  action: string;
  tone: 'active' | 'wait' | 'done' | 'blocked';
}

export function HiveBoard({
  projectId,
  people,
  leadId,
  speakingId,
  tasks,
  runs,
  sessions,
  events,
  live,
  ready,
  selectedMemberId,
  onSelectMember,
  onSpawnBranch,
  onStartPlanning,
}: HiveBoardProps) {
  const activeTasksAll = useMemo(() => (live ? tasks.filter((t) => t.status !== 'cancelled') : []), [live, tasks]);

  const { center, totalDone, totalTasks } = useMemo(() => {
    if (!people.length) return { center: undefined, totalDone: 0, totalTasks: 0 };
    const leader = people.find((m) => m.id === leadId) ?? people[0];
    const done = activeTasksAll.filter((t) => DONE_STATUSES.has(t.status)).length;
    return { center: leader, totalDone: done, totalTasks: activeTasksAll.length };
  }, [people, leadId, activeTasksAll]);

  // Per-member live runs (including Coordinator's own main work & subagents!)
  const liveRunsByMember = useMemo(() => {
    const map = new Map<string, { runId: string; title: string; action: string; queued: boolean }[]>();
    const activeRuns = runs.filter((r) => r.projectId === projectId && ['running', 'queued'].includes(r.status));
    for (const run of activeRuns) {
      const sess = sessions.find((s) => s.id === run.sessionId);
      const mid = sess?.memberId ?? sess?.provider;
      if (!mid) continue;
      const latestEv = [...events]
        .reverse()
        .find((ev) => ev.runId === run.id && ['tool', 'reasoning', 'delta', 'status'].includes(ev.kind) && ev.text?.trim());
      const action = summarizeLiveEvent(latestEv) || (run.status === 'queued' ? '排队启动中…' : '正在响应…');
      const title = sess?.title?.replace(/^任务\s*/, '') || '子 Agent 运行中';
      const list = map.get(mid) ?? [];
      list.push({ runId: run.id, title, action, queued: run.status === 'queued' });
      map.set(mid, list);
    }
    return map;
  }, [projectId, runs, sessions, events]);

  if (!center) return null;

  const buildMemberCardData = (member: TeamMember) => {
    const mine = activeTasksAll.filter((t) => t.memberId === member.id);
    const liveRuns = liveRunsByMember.get(member.id) ?? [];
    const isSpeaking = speakingId === member.id;
    const subagents: SubagentItem[] = [];

    // 1. Live running tasks / subagents
    for (const t of mine) {
      if (ACTIVE_STATUSES.has(t.status)) {
        const matchedRun = liveRuns.find((r) => r.title.includes(t.title.slice(0, 8))) ?? liveRuns[subagents.length];
        subagents.push({
          id: t.id,
          title: t.title,
          action: matchedRun?.action || (t.status === 'queued' ? '排队中…' : '执行中…'),
          tone: 'active',
        });
      } else if (t.status === 'blocked') {
        subagents.push({ id: t.id, title: t.title, action: '需处理', tone: 'blocked' });
      } else if (t.status === 'awaiting_review' || t.status === 'pending') {
        subagents.push({ id: t.id, title: t.title, action: t.status === 'pending' ? '待开始' : '待复核', tone: 'wait' });
      }
    }

    // 2. Extra live runs (e.g. Coordinator chatting/planning/integrating or ad-hoc branch runs)
    if (subagents.length === 0 && liveRuns.length > 0) {
      for (const r of liveRuns) {
        subagents.push({ id: r.runId, title: r.title, action: r.action, tone: 'active' });
      }
    } else if (subagents.length === 0 && isSpeaking) {
      subagents.push({ id: `speak-${member.id}`, title: '会议室对话', action: '回复中…', tone: 'active' });
    }

    const activeCount = subagents.filter((s) => s.tone === 'active').length;
    const doneCount = mine.filter((t) => DONE_STATUSES.has(t.status)).length;
    const state: 'active' | 'blocked' | 'wait' | 'done' | 'idle' | 'off' =
      activeCount > 0
        ? 'active'
        : subagents.some((s) => s.tone === 'blocked')
          ? 'blocked'
          : subagents.some((s) => s.tone === 'wait')
            ? 'wait'
            : mine.length > 0 && doneCount === mine.length
              ? 'done'
              : ready(member)
                ? 'idle'
                : 'off';

    const badge =
      activeCount > 1
        ? `×${activeCount} 并行`
        : activeCount === 1
          ? '运行中'
          : state === 'blocked'
            ? '需处理'
            : state === 'wait'
              ? '待开始'
              : mine.length > 0
                ? `${doneCount}/${mine.length} 完成`
                : ready(member)
                  ? '待命'
                  : '离线';

    return { subagents, activeCount, doneCount, total: mine.length, state, badge };
  };

  const centerData = buildMemberCardData(center);
  const allCards = people.map((member) => ({ member, data: buildMemberCardData(member), isLead: member.id === center.id }));
  const totalRunning = allCards.reduce((s, c) => s + c.data.activeCount, 0);
  const progressPct = totalTasks > 0 ? Math.round((totalDone / totalTasks) * 100) : 0;

  return (
    <div className="collab-canvas" role="region" aria-label="成员与子 Agent 协作画布">
      <div className="collab-head">
        <span className="collab-title">协作画布</span>
        <div className="collab-head-right">
          {onStartPlanning && (
            <button type="button" className="button small primary" onClick={onStartPlanning}>立项 / 起草方案</button>
          )}
          <span className={`collab-live-pill ${totalRunning > 0 ? 'on' : ''}`}>
            <i aria-hidden="true" />
            {totalRunning > 0 ? `${totalRunning} 个 Agent 工作中` : live ? '进行中' : '全员待命'}
          </span>
        </div>
      </div>

      {/* Top Coordinator Card (orchestration overview) */}
      <div
        className={`collab-card is-coordinator state-${centerData.state} ${selectedMemberId === center.id ? 'selected' : ''}`}
        style={{ '--card-color': center.color || 'var(--accent)' } as CSSProperties}
        onClick={() => onSelectMember(center.id)}
      >
        <div className="collab-card-top">
          <div className="collab-card-id">
            <Avatar member={center} size={34} ring={false} mood={centerData.state === 'active' ? 'working' : undefined} />
            <div className="collab-name-col">
              <strong>
                {center.name}
                <small className="collab-coord-tag"><Crown size={11} /> Coordinator</small>
              </strong>
              <span>{totalTasks > 0 ? `统筹 ${totalDone}/${totalTasks} 项任务完成` : `${center.product} · 项目总控`}</span>
            </div>
          </div>
          <span className={`collab-badge state-${centerData.state}`}>{centerData.badge}</span>
        </div>

        {totalTasks > 0 && (
          <div className="collab-progress-track" aria-label={`总进度 ${progressPct}%`}>
            <div className="collab-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </div>

      {/* Tree Connector (Solid glowing lines + moving light particles) */}
      <div className="collab-tree-connector" aria-hidden="true">
        <svg viewBox="0 0 320 26" preserveAspectRatio="none">
          <defs>
            <filter id="collab-glow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="2.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <path d="M 160 0 L 160 12 L 80 12 L 80 26" className={allCards[0]?.data.state === 'active' || totalRunning > 0 ? 'active' : ''} />
          <path d="M 160 0 L 160 12 L 240 12 L 240 26" className={allCards[1]?.data.state === 'active' || totalRunning > 0 ? 'active' : ''} />
          <circle r="2.6" className={`collab-particle ${allCards[0]?.data.state === 'active' ? 'active' : ''}`} filter="url(#collab-glow)">
            <animateMotion dur={allCards[0]?.data.state === 'active' ? '1.3s' : '3.2s'} repeatCount="indefinite" path="M 160 0 L 160 12 L 80 12 L 80 26" />
          </circle>
          <circle r="2.6" className={`collab-particle ${allCards[1]?.data.state === 'active' ? 'active' : ''}`} filter="url(#collab-glow)">
            <animateMotion dur={allCards[1]?.data.state === 'active' ? '1.3s' : '3.2s'} begin="0.8s" repeatCount="indefinite" path="M 160 0 L 160 12 L 240 12 L 240 26" />
          </circle>
        </svg>
      </div>

      {/* 2-Column Member & Subagent Cards Grid (All members including Coordinator!) */}
      <div className="collab-grid">
        {allCards.map(({ member, data, isLead }, idx) => (
          <>
            {idx === 2 && (
              <div key="mid-conn" className="collab-mid-connector" aria-hidden="true">
                <svg viewBox="0 0 320 20" preserveAspectRatio="none">
                  <path d="M 80 0 L 80 20" className={allCards[2]?.data.state === 'active' || allCards[0]?.data.state === 'active' ? 'active' : ''} />
                  <path d="M 240 0 L 240 20" className={allCards[3]?.data.state === 'active' || allCards[1]?.data.state === 'active' ? 'active' : ''} />
                  <path d="M 80 10 L 240 10" className={totalRunning > 0 ? 'active' : ''} />
                  <circle r="2.3" className={`collab-particle ${allCards[2]?.data.state === 'active' ? 'active' : ''}`} filter="url(#collab-glow)">
                    <animateMotion dur={allCards[2]?.data.state === 'active' ? '1.1s' : '2.8s'} repeatCount="indefinite" path="M 80 0 L 80 20" />
                  </circle>
                  <circle r="2.3" className={`collab-particle ${allCards[3]?.data.state === 'active' ? 'active' : ''}`} filter="url(#collab-glow)">
                    <animateMotion dur={allCards[3]?.data.state === 'active' ? '1.1s' : '2.8s'} begin="0.7s" repeatCount="indefinite" path="M 240 0 L 240 20" />
                  </circle>
                  <circle r="2.2" className={`collab-particle ${totalRunning > 0 ? 'active' : ''}`} filter="url(#collab-glow)">
                    <animateMotion dur={totalRunning > 0 ? '1.6s' : '3.6s'} begin="0.4s" repeatCount="indefinite" path="M 80 10 L 240 10" />
                  </circle>
                </svg>
              </div>
            )}
            <div
              key={member.id}
              className={`collab-card state-${data.state} ${selectedMemberId === member.id ? 'selected' : ''}`}
              style={{ '--card-color': member.color || 'var(--accent)' } as CSSProperties}
              onClick={() => onSelectMember(member.id)}
            >
              <div className="collab-card-top">
                <div className="collab-card-id">
                  <Avatar member={member} size={28} ring={false} mood={data.state === 'active' ? 'working' : undefined} />
                  <div className="collab-name-col">
                    <strong>
                      {member.name}
                      {isLead && <Crown size={11} className="collab-mini-crown" />}
                    </strong>
                    <span>{member.product}</span>
                  </div>
                </div>
                <div className="collab-card-actions">
                  <span className={`collab-badge state-${data.state}`}>{data.badge}</span>
                  {onSpawnBranch && (
                    <button
                      type="button"
                      className="collab-card-spawn"
                      title={`给 ${member.name} 派生子 Agent`}
                      aria-label={`给 ${member.name} 派生子 Agent`}
                      onClick={(e) => { e.stopPropagation(); onSpawnBranch(member.id); }}
                    >
                      <Plus size={12} />
                    </button>
                  )}
                </div>
              </div>

              {data.subagents.length > 0 ? (
                <div className="collab-subagents">
                  {data.subagents.slice(0, 3).map((sub, i) => (
                    <div key={sub.id} className={`collab-sub-row tone-${sub.tone}`}>
                      <i className="collab-sub-dot" aria-hidden="true" />
                      <span className="collab-sub-title">{data.subagents.length > 1 ? `子 Agent #${i + 1} · ` : ''}{sub.title}</span>
                      <span className="collab-sub-act">{sub.action}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="collab-idle-hint">待命中 · 点击开终端或点右上角 + 派生子 Agent</p>
              )}
            </div>
          </>
        ))}

        {onSpawnBranch && (
          <button type="button" className="collab-card collab-add-branch is-full-row" onClick={() => onSpawnBranch()}>
            <span className="collab-add-ico"><Plus size={15} /></span>
            <strong>挂新分叉子 Agent</strong>
            <small><GitBranch size={11} /> 独立目录并行探索 · 沉淀 synthesis.md</small>
          </button>
        )}
      </div>
    </div>
  );
}
