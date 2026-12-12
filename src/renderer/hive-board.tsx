import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { Crown, Plus } from 'lucide-react';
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

    // Pre-render a crisp 3D luminous orb sprite (white-hot specular core + rich color + soft bloom)
    const spriteSize = 32;
    const sprite = document.createElement('canvas');
    sprite.width = spriteSize;
    sprite.height = spriteSize;
    const sctx = sprite.getContext('2d');
    if (sctx) {
      const half = spriteSize / 2;
      const g = sctx.createRadialGradient(half - 2, half - 2, 0.5, half, half, half);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.22, `${color}f0`);
      g.addColorStop(0.55, `${color}66`);
      g.addColorStop(1, `${color}00`);
      sctx.fillStyle = g;
      sctx.fillRect(0, 0, spriteSize, spriteSize);
    }

    const falling = Array.from({ length: 14 }, () => ({
      x: Math.random() * Math.max(120, w),
      y: -Math.random() * Math.max(100, h),
      vx: (Math.random() - 0.5) * 10,
      vy: 20 + Math.random() * 40,
      r: 3 + Math.random() * 4,
      a: 0.55 + Math.random() * 0.4,
    }));
    const sparks: { x: number; y: number; vx: number; vy: number; r: number; a: number }[] = [];
    // Multi-scale luminous particle bed (dense tiny pearls + soft bokeh orbs)
    const bed = Array.from({ length: 110 }, (_, idx) => {
      const bokeh = idx < 18;
      return {
        x: Math.random(),
        // Bias density toward bottom for natural piled-up feel
        ry: Math.pow(Math.random(), 0.72),
        r: bokeh ? 8 + Math.random() * 10 : 2.2 + Math.random() * 4.5,
        phase: Math.random() * Math.PI * 2,
        speed: 0.6 + Math.random() * 1.1,
        a: bokeh ? 0.14 + Math.random() * 0.14 : 0.3 + Math.random() * 0.55,
      };
    });

    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const target = targetRef.current;
      curProgress += (target - curProgress) * Math.min(1, dt * 4);

      ctx.clearRect(0, 0, w, h);
      if (curProgress > 0.005) {
        const fillH = h * curProgress;
        const fillY = h - fillH;
        const t = now * 0.0018;

        // 1. Soft feathered aurora under-glow (NO hard top line!)
        const feather = Math.min(36, fillH * 0.55 + 14);
        const grad = ctx.createLinearGradient(0, Math.max(0, fillY - feather), 0, h);
        grad.addColorStop(0, `${color}00`);
        grad.addColorStop(0.32, `${color}18`);
        grad.addColorStop(0.75, `${color}28`);
        grad.addColorStop(1, `${color}3a`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, Math.max(0, fillY - feather), w, h - Math.max(0, fillY - feather));

        // 2. Additive-bloom 3D luminous particle sea
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const p of bed) {
          const py = fillY + p.ry * fillH;
          if (py > h + p.r) continue;
          const px = p.x * w + Math.sin(t * p.speed + p.phase) * 3.5;
          const edgeFade = Math.min(1, (py - fillY + 10) / 22);
          ctx.globalAlpha = Math.max(0, p.a * edgeFade * (0.72 + 0.28 * Math.sin(t * 1.5 + p.phase)));
          const d = p.r * 2;
          ctx.drawImage(sprite, px - p.r, py - p.r, d, d);
        }

        // 3. Gravity-accelerated falling light-streaks + impact sparkle bursts
        if (active && curProgress < 0.99) {
          const gravity = 360;
          for (const f of falling) {
            f.vy += gravity * dt;
            f.x += f.vx * dt;
            f.y += f.vy * dt;
            if (f.y >= fillY + 6) {
              // Spawn 3 tiny additive sparkles on impact
              for (let k = 0; k < 3; k++) {
                sparks.push({
                  x: f.x,
                  y: fillY + 4,
                  vx: (Math.random() - 0.5) * 64,
                  vy: -(28 + Math.random() * 52),
                  r: 2 + Math.random() * 2.5,
                  a: 0.75,
                });
              }
              f.x = Math.random() * w;
              f.y = -10 - Math.random() * 40;
              f.vx = (Math.random() - 0.5) * 10;
              f.vy = 18 + Math.random() * 35;
            }
            if (f.y > -12) {
              ctx.globalAlpha = f.a;
              const d = f.r * 2;
              ctx.drawImage(sprite, f.x - f.r, f.y - f.r, d, d);
            }
          }

          for (let i = sparks.length - 1; i >= 0; i--) {
            const sp = sparks[i];
            sp.vy += 180 * dt;
            sp.x += sp.vx * dt;
            sp.y += sp.vy * dt;
            sp.a -= 1.8 * dt;
            if (sp.a <= 0) {
              sparks.splice(i, 1);
              continue;
            }
            ctx.globalAlpha = sp.a;
            const d = sp.r * 2;
            ctx.drawImage(sprite, sp.x - sp.r, sp.y - sp.r, d, d);
          }
        }
        ctx.restore();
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

function GlowingConnectorCanvas({ mode, active }: { mode: 'top' | 'mid'; active: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let w = 0;
    let h = 0;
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

    const cubicAt = (t: number, p0: [number, number], p1: [number, number], p2: [number, number], p3: [number, number]): [number, number] => {
      const u = 1 - t;
      return [
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
      ];
    };

    const tick = (now: number) => {
      ctx.clearRect(0, 0, w, h);
      const lineColor = active ? '#60a5fa' : '#818cf8';
      const speed = active ? 0.00085 : 0.00042;
      const baseT = (now * speed) % 1;

      const paths: [number, number][][] =
        mode === 'top'
          ? [
              [[w * 0.5, 0], [w * 0.5, h * 0.55], [w * 0.25, h * 0.45], [w * 0.25, h]],
              [[w * 0.5, 0], [w * 0.5, h * 0.55], [w * 0.75, h * 0.45], [w * 0.75, h]],
            ]
          : [
              [[w * 0.25, 0], [w * 0.25, h * 0.35], [w * 0.25, h * 0.65], [w * 0.25, h]],
              [[w * 0.75, 0], [w * 0.75, h * 0.35], [w * 0.75, h * 0.65], [w * 0.75, h]],
            ];

      // 1. Full-length brightly lit glowing wire
      ctx.save();
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = active ? 2 : 1.7;
      ctx.shadowColor = lineColor;
      ctx.shadowBlur = active ? 10 : 6;
      ctx.globalAlpha = active ? 0.95 : 0.75;
      for (const [p0, p1, p2, p3] of paths) {
        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]);
        ctx.bezierCurveTo(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
        ctx.stroke();
      }
      ctx.restore();

      // 2. Perfectly round white-hot glowing particles shuttling continuously along each wire
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const particleCount = mode === 'top' ? 3 : 2;
      for (let pi = 0; pi < paths.length; pi++) {
        const [p0, p1, p2, p3] = paths[pi];
        for (let k = 0; k < particleCount; k++) {
          const t = (baseT + k / particleCount + pi * 0.18) % 1;
          const [x, y] = cubicAt(t, p0, p1, p2, p3);
          const g = ctx.createRadialGradient(x, y, 0.4, x, y, 5.5);
          g.addColorStop(0, '#ffffff');
          g.addColorStop(0.35, active ? '#7dd3fc' : '#c7d2fe');
          g.addColorStop(1, 'rgba(96, 165, 250, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, 5.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [mode, active]);

  return <canvas ref={ref} style={{ width: '100%', height: '100%', display: 'block' }} aria-hidden="true" />;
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
              {totalTasks > 0 && <span>统筹 {totalDone}/{totalTasks}</span>}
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

      {/* Tree Connector (Full-bright glowing wires + round shuttling light particles) */}
      <div className="collab-tree-connector" aria-hidden="true">
        <GlowingConnectorCanvas mode="top" active={totalRunning > 0} />
      </div>

      {/* 2-Column Member & Subagent Cards Grid (All members including Coordinator!) */}
      <div className="collab-grid">
        {allCards.map(({ member, data, isLead }, idx) => (
          <>
            {idx === 2 && (
              <div key="mid-conn" className="collab-mid-connector" aria-hidden="true">
                <GlowingConnectorCanvas mode="mid" active={totalRunning > 0} />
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

              {data.subagents.length > 0 && (
                <div className="collab-subagents">
                  {data.subagents.slice(0, 3).map((sub, i) => (
                    <div key={sub.id} className={`collab-sub-row tone-${sub.tone}`}>
                      <i className="collab-sub-dot" aria-hidden="true" />
                      <span className="collab-sub-title">{data.subagents.length > 1 ? `子 Agent #${i + 1} · ` : ''}{sub.title}</span>
                      <span className="collab-sub-act">{sub.action}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ))}

        {onSpawnBranch && (
          <button type="button" className="collab-card collab-add-branch is-full-row" onClick={() => onSpawnBranch()}>
            <span className="collab-add-ico"><Plus size={15} /></span>
            <strong>挂新分叉子 Agent</strong>
          </button>
        )}
      </div>
    </div>
  );
}
