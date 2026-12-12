import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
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

function ParticleProgressCanvas({ color, progress, active }: { color: string; progress: number; active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetRef = useRef(progress);
  targetRef.current = Math.max(0, Math.min(1, progress));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (targetRef.current <= 0 && !active) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let w = 0;
    let h = 0;
    let curProgress = targetRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = Math.max(1, rect.width);
      h = Math.max(1, rect.height);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const falling = Array.from({ length: 16 }, () => ({
      x: Math.random() * Math.max(100, w),
      y: -Math.random() * Math.max(80, h * 0.6),
      vx: (Math.random() - 0.5) * 18,
      vy: 15 + Math.random() * 30,
      r: 1.8 + Math.random() * 2.2,
      bounces: 0,
      a: 0.45 + Math.random() * 0.5,
    }));
    const ripples: { x: number; y: number; r: number; a: number }[] = [];
    const settled = Array.from({ length: 44 }, () => ({
      x: Math.random(),
      ry: Math.random(),
      r: 1.5 + Math.random() * 2.8,
      phase: Math.random() * Math.PI * 2,
      a: 0.22 + Math.random() * 0.45,
    }));

    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const target = targetRef.current;
      curProgress += (target - curProgress) * Math.min(1, dt * 4.5);

      ctx.clearRect(0, 0, w, h);
      if (curProgress > 0.005) {
        const fillH = h * curProgress;
        const fillY = h - fillH;
        const t = now * 0.0022;
        const waveAt = (x: number) => (curProgress >= 0.99 ? 0 : Math.sin(x * 0.03 + t) * 2.5);

        const grad = ctx.createLinearGradient(0, fillY, 0, h);
        grad.addColorStop(0, `${color}38`);
        grad.addColorStop(0.25, `${color}26`);
        grad.addColorStop(1, `${color}14`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(0, h);
        ctx.lineTo(0, fillY + waveAt(0));
        for (let x = 16; x < w; x += 16) {
          ctx.lineTo(x, fillY + waveAt(x));
        }
        ctx.lineTo(w, fillY + waveAt(w));
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();

        if (curProgress < 0.99) {
          ctx.strokeStyle = `${color}88`;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(0, fillY + waveAt(0));
          for (let x = 16; x < w; x += 16) {
            ctx.lineTo(x, fillY + waveAt(x));
          }
          ctx.lineTo(w, fillY + waveAt(w));
          ctx.stroke();
        }

        for (const p of settled) {
          const py = fillY + 4 + p.ry * Math.max(0, fillH - 8);
          if (py > h) continue;
          const px = p.x * w + Math.sin(t + p.phase) * 3;
          ctx.save();
          ctx.globalAlpha = p.a * (0.75 + 0.25 * Math.sin(t * 1.4 + p.phase));
          ctx.fillStyle = color;
          ctx.shadowColor = color;
          ctx.shadowBlur = 7;
          ctx.beginPath();
          ctx.arc(px, py, p.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // Gravity-accelerated falling orbs with bounce + landing ripples
        if (active && curProgress < 0.99) {
          const gravity = 340;
          for (const f of falling) {
            f.vy += gravity * dt;
            f.x += f.vx * dt;
            f.y += f.vy * dt;
            const surfaceY = fillY + waveAt(f.x) - f.r;
            if (f.y >= surfaceY) {
              if (f.bounces === 0 && f.vy > 70) {
                f.y = surfaceY;
                f.vy = -f.vy * 0.34;
                f.vx = (Math.random() - 0.5) * 42;
                f.bounces = 1;
                ripples.push({ x: f.x, y: fillY + waveAt(f.x), r: 2, a: 0.65 });
              } else {
                f.x = Math.random() * w;
                f.y = -4 - Math.random() * 28;
                f.vx = (Math.random() - 0.5) * 14;
                f.vy = 10 + Math.random() * 25;
                f.bounces = 0;
              }
            }
            if (f.y > -6) {
              ctx.save();
              ctx.globalAlpha = f.bounces > 0 ? f.a * 0.7 : f.a;
              ctx.fillStyle = color;
              ctx.shadowColor = color;
              ctx.shadowBlur = 8;
              ctx.beginPath();
              ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }
          for (let i = ripples.length - 1; i >= 0; i--) {
            const rp = ripples[i];
            rp.r += 26 * dt;
            rp.a -= 1.4 * dt;
            if (rp.a <= 0) {
              ripples.splice(i, 1);
              continue;
            }
            ctx.save();
            ctx.globalAlpha = rp.a;
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.35, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [color, active, progress > 0]);

  if (progress <= 0 && !active) return null;
  return <canvas ref={canvasRef} className="collab-particle-canvas" aria-hidden="true" />;
}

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

    const activeStepCount = liveRuns.reduce((sum, r) => sum + events.filter((e) => e.runId === r.runId && (e.kind === 'tool' || e.kind === 'reasoning')).length, 0);
    const liveStepProgress = 0.15 + 0.75 * (1 - Math.exp(-activeStepCount / 6));
    const progress = mine.length > 0
      ? Math.min(1, (doneCount + activeCount * liveStepProgress) / mine.length)
      : activeCount > 0
        ? liveStepProgress
        : 0;
    const pct = Math.round(progress * 100);
    const badge =
      activeCount > 1
        ? `×${activeCount} · ${pct}%`
        : activeCount === 1
          ? `${pct}%`
          : state === 'blocked'
            ? '需处理'
            : state === 'wait'
              ? '待开始'
              : mine.length > 0 && doneCount === mine.length
                ? '已完成 100%'
                : mine.length > 0
                  ? `${pct}%`
                  : ready(member)
                    ? '待命'
                    : '离线';

    return { subagents, activeCount, doneCount, total: mine.length, state, badge, progress };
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

      {/* Tree Connector (Crisp curved fiber-optic lines + glowing light beams) */}
      <div className="collab-tree-connector" aria-hidden="true">
        <svg viewBox="0 0 400 28" preserveAspectRatio="none">
          <defs>
            <linearGradient id="collab-beam-idle" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#818cf8" stopOpacity="0" />
              <stop offset="50%" stopColor="#a5b4fc" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#818cf8" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="collab-beam-active" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0" />
              <stop offset="50%" stopColor="#7dd3fc" stopOpacity="1" />
              <stop offset="100%" stopColor="#60a5fa" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d="M 200 0 C 200 15, 100 11, 100 28" className="collab-wire" vectorEffect="non-scaling-stroke" />
          <path d="M 200 0 C 200 15, 300 11, 300 28" className="collab-wire" vectorEffect="non-scaling-stroke" />
          <path d="M 200 0 C 200 15, 100 11, 100 28" pathLength={100} className={`collab-beam ${allCards[0]?.data.state === 'active' ? 'active' : ''}`} vectorEffect="non-scaling-stroke" />
          <path d="M 200 0 C 200 15, 300 11, 300 28" pathLength={100} className={`collab-beam delay-1 ${allCards[1]?.data.state === 'active' ? 'active' : ''}`} vectorEffect="non-scaling-stroke" />
        </svg>
      </div>

      {/* 2-Column Member & Subagent Cards Grid (All members including Coordinator!) */}
      <div className="collab-grid">
        {allCards.map(({ member, data, isLead }, idx) => (
          <>
            {idx === 2 && (
              <div key="mid-conn" className="collab-mid-connector" aria-hidden="true">
                <svg viewBox="0 0 400 22" preserveAspectRatio="none">
                  <path d="M 100 0 L 100 22" className="collab-wire" vectorEffect="non-scaling-stroke" />
                  <path d="M 300 0 L 300 22" className="collab-wire" vectorEffect="non-scaling-stroke" />
                  <path d="M 100 0 L 100 22" pathLength={100} className={`collab-beam delay-2 ${allCards[2]?.data.state === 'active' ? 'active' : ''}`} vectorEffect="non-scaling-stroke" />
                  <path d="M 300 0 L 300 22" pathLength={100} className={`collab-beam delay-3 ${allCards[3]?.data.state === 'active' ? 'active' : ''}`} vectorEffect="non-scaling-stroke" />
                </svg>
              </div>
            )}
            <div
              key={member.id}
              className={`collab-card state-${data.state} ${selectedMemberId === member.id ? 'selected' : ''}`}
              style={{ '--card-color': member.color || 'var(--accent)' } as CSSProperties}
              onClick={() => onSelectMember(member.id)}
            >
              <ParticleProgressCanvas color={member.color || '#818cf8'} progress={data.progress} active={data.state === 'active'} />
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
