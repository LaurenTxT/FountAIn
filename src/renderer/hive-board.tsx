import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Activity, CheckCircle2, Cpu, Crown, GitFork, GripVertical, Plus, Radio, Sparkles, WifiOff, Zap } from 'lucide-react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { SpotlightCard } from './ui-studio/SpotlightCard';
import { ActivityChart } from './ui-studio/ActivityChart';
import { RippleButton } from './ui-studio/RippleButton';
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

    // 1. Silky-smooth 3-layer rolling ocean (no trampoline/rigid-body bounce!)
    // Soft droplet sprite
    const spriteSize = 24;
    const sprite = document.createElement('canvas');
    sprite.width = spriteSize;
    sprite.height = spriteSize;
    const sctx = sprite.getContext('2d');
    if (sctx) {
      const half = spriteSize / 2;
      const g = sctx.createRadialGradient(half, half, 0, half, half, half);
      g.addColorStop(0, `${color}cc`);
      g.addColorStop(0.45, `${color}44`);
      g.addColorStop(1, `${color}00`);
      sctx.fillStyle = g;
      sctx.fillRect(0, 0, spriteSize, spriteSize);
    }

    const drops = Array.from({ length: 5 }, (_, i) => ({
      x: Math.random() * Math.max(120, w),
      y: -i * 48 - Math.random() * 40,
      vy: 12 + Math.random() * 14,
      r: 3.4 + Math.random() * 1.8,
    }));
    const splashes: { x: number; y: number; vx: number; vy: number; r: number; a: number }[] = [];
    const impacts: { x: number; age: number }[] = [];
    const motes = Array.from({ length: 34 }, () => ({
      x: Math.random(),
      ry: 0.08 + Math.random() * 0.88,
      r: 1.4 + Math.random() * 2.0,
      phase: Math.random() * Math.PI * 2,
      a: 0.14 + Math.random() * 0.2,
    }));

    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.04, (now - last) / 1000);
      last = now;
      const target = targetRef.current;
      curProgress += (target - curProgress) * Math.min(1, dt * 3);

      ctx.clearRect(0, 0, w, h);
      if (curProgress > 0.005) {
        const fillH = h * curProgress;
        const baseY = h - fillH;
        const t = now * 0.0014;
        const amp = curProgress >= 0.99 ? 0 : 1;

        for (let i = impacts.length - 1; i >= 0; i--) {
          impacts[i].age += dt;
          if (impacts[i].age > 0.95) impacts.splice(i, 1);
        }
        const localRipple = (x: number) => {
          let dy = 0;
          for (const imp of impacts) {
            const dist = Math.abs(x - imp.x);
            if (dist > 44) continue;
            const env = Math.exp(-(dist * dist) / 420) * Math.exp(-imp.age * 3.2);
            dy += Math.sin(dist * 0.24 - imp.age * 16) * 2.4 * env;
          }
          return dy;
        };
        const waveY = (x: number, phase: number, freq: number, speed: number, height: number, withImpact = false) =>
          baseY + amp * (Math.sin(x * freq - t * speed + phase) * height + Math.sin(x * freq * 1.9 - t * speed * 1.4 + phase) * height * 0.35 + (withImpact ? localRipple(x) : 0));

        const drawWaveLayer = (phase: number, freq: number, speed: number, height: number, yOff: number, topAlpha: string, botAlpha: string, stroke?: string, withImpact = false) => {
          ctx.beginPath();
          ctx.moveTo(0, h);
          const step = 6;
          for (let x = 0; x <= w; x += step) {
            ctx.lineTo(x, waveY(x, phase, freq, speed, height, withImpact) + yOff);
          }
          ctx.lineTo(w, waveY(w, phase, freq, speed, height, withImpact) + yOff);
          ctx.lineTo(w, h);
          ctx.closePath();
          const grad = ctx.createLinearGradient(0, Math.max(0, baseY - 8), 0, h);
          grad.addColorStop(0, `${color}${topAlpha}`);
          grad.addColorStop(1, `${color}${botAlpha}`);
          ctx.fillStyle = grad;
          ctx.fill();

          if (stroke && amp > 0) {
            ctx.save();
            ctx.beginPath();
            for (let x = 0; x <= w; x += step) {
              const y = waveY(x, phase, freq, speed, height, withImpact) + yOff;
              if (x === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.lineTo(w, waveY(w, phase, freq, speed, height, withImpact) + yOff);
            ctx.strokeStyle = stroke;
            ctx.lineWidth = 1.2;
            ctx.shadowColor = color;
            ctx.shadowBlur = 6;
            ctx.stroke();
            ctx.restore();
          }
        };

        // 3 overlapping translucent rolling ocean swells
        drawWaveLayer(2.1, 0.014, 0.9, 3.2, -2, '16', '08');
        drawWaveLayer(0.9, 0.019, 1.35, 2.4, 0, '24', '0e');
        drawWaveLayer(0, 0.024, 1.75, 1.8, 1.5, '38', '14', `${color}77`, true);

        // Submerged bioluminescent motes gently drifting with the current
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const m of motes) {
          const px = ((m.x * w + t * 8) % (w + 16)) - 8;
          const surfY = waveY(px, 0, 0.024, 1.75, 1.8) + 4;
          const py = surfY + m.ry * Math.max(0, h - surfY);
          if (py > h) continue;
          ctx.globalAlpha = m.a * (0.7 + 0.3 * Math.sin(t * 1.4 + m.phase));
          const d = m.r * 2.4;
          ctx.drawImage(sprite, px - d * 0.5, py - d * 0.5, d, d);
        }

        // Gentle falling droplets that softly merge into the sea with tiny micro-splashes
        if (active && curProgress < 0.99) {
          const gravity = 120;
          for (const f of drops) {
            f.vy += gravity * dt;
            f.y += f.vy * dt;
            const surfY = waveY(f.x, 0, 0.024, 1.75, 1.8);
            if (f.y >= surfY) {
              impacts.push({ x: f.x, age: 0 });
              for (let k = 0; k < 2; k++) {
                splashes.push({
                  x: f.x,
                  y: surfY,
                  vx: (Math.random() - 0.5) * 30,
                  vy: -(14 + Math.random() * 22),
                  r: 1.3 + Math.random() * 1.1,
                  a: 0.55,
                });
              }
              f.x = Math.random() * w;
              f.y = -14 - Math.random() * 60;
              f.vy = 10 + Math.random() * 12;
            }
            if (f.y > -10) {
              ctx.globalAlpha = 0.78;
              const d = f.r * 2.8;
              ctx.drawImage(sprite, f.x - d * 0.5, f.y - d * 0.5, d, d);
            }
          }
          for (let i = splashes.length - 1; i >= 0; i--) {
            const sp = splashes[i];
            sp.vy += 140 * dt;
            sp.x += sp.vx * dt;
            sp.y += sp.vy * dt;
            sp.a -= 1.6 * dt;
            if (sp.a <= 0) {
              splashes.splice(i, 1);
              continue;
            }
            ctx.globalAlpha = sp.a;
            const d = sp.r * 2;
            ctx.drawImage(sprite, sp.x - d * 0.5, sp.y - d * 0.5, d, d);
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

function GlowingConnectorCanvas({ mode, leftColor, rightColor, leftActive, rightActive }: { mode: 'top' | 'mid'; leftColor: string; rightColor: string; leftActive: boolean; rightActive: boolean }) {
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

      const branches: { pts: [number, number][]; color: string; active: boolean }[] =
        mode === 'top'
          ? [
              { pts: [[w * 0.5, 0], [w * 0.5, h * 0.55], [w * 0.25, h * 0.45], [w * 0.25, h]], color: leftColor, active: leftActive },
              { pts: [[w * 0.5, 0], [w * 0.5, h * 0.55], [w * 0.75, h * 0.45], [w * 0.75, h]], color: rightColor, active: rightActive },
            ]
          : [
              { pts: [[w * 0.25, 0], [w * 0.25, h * 0.35], [w * 0.25, h * 0.65], [w * 0.25, h]], color: leftColor, active: leftActive },
              { pts: [[w * 0.75, 0], [w * 0.75, h * 0.35], [w * 0.75, h * 0.65], [w * 0.75, h]], color: rightColor, active: rightActive },
            ];

      // 1. Full-length brightly lit per-member-colored glowing wires
      for (const b of branches) {
        const [p0, p1, p2, p3] = b.pts;
        ctx.save();
        ctx.strokeStyle = b.color;
        ctx.lineWidth = b.active ? 2 : 1.5;
        ctx.shadowColor = b.color;
        ctx.shadowBlur = b.active ? 9 : 5;
        ctx.globalAlpha = b.active ? 0.92 : 0.55;
        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]);
        ctx.bezierCurveTo(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
        ctx.stroke();
        ctx.restore();
      }

      // 2. Calm, slow-gliding round white-hot particles tinted with each branch's color
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const particleCount = mode === 'top' ? 2 : 1;
      for (let pi = 0; pi < branches.length; pi++) {
        const b = branches[pi];
        const [p0, p1, p2, p3] = b.pts;
        const speed = b.active ? 0.00028 : 0.00014;
        const baseT = (now * speed) % 1;
        for (let k = 0; k < particleCount; k++) {
          const t = (baseT + k / particleCount + pi * 0.35) % 1;
          const [x, y] = cubicAt(t, p0, p1, p2, p3);
          const pr = b.active ? 3.4 : 2.8;
          const g = ctx.createRadialGradient(x, y, 0, x, y, pr);
          g.addColorStop(0, `${b.color}cc`);
          g.addColorStop(0.5, `${b.color}55`);
          g.addColorStop(1, `${b.color}00`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, pr, 0, Math.PI * 2);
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
  }, [mode, leftColor, rightColor, leftActive, rightActive]);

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
  const memberStartRef = useRef<Map<string, number>>(new Map());
  const [nowClock, setNowClock] = useState(Date.now);
  const anyActiveRun =
    Boolean(speakingId) ||
    runs.some((r) => r.projectId === projectId && ['running', 'queued'].includes(r.status)) ||
    activeTasksAll.some((t) => ACTIVE_STATUSES.has(t.status));
  useEffect(() => {
    if (!anyActiveRun) return;
    setNowClock(Date.now());
    const timer = window.setInterval(() => setNowClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [anyActiveRun]);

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

    const activeStepCount = liveRuns.reduce((sum, r) => {
      let steps = 0;
      let deltaChars = 0;
      for (const e of events) {
        if (e.runId !== r.runId) continue;
        if (e.kind === 'tool' || e.kind === 'reasoning') steps += 1;
        else if (e.kind === 'delta' || e.kind === 'output') deltaChars += (e.text?.length ?? 0);
      }
      return sum + steps + deltaChars / 160;
    }, 0);
    if (activeCount > 0) {
      if (!memberStartRef.current.has(member.id)) memberStartRef.current.set(member.id, nowClock);
    } else {
      memberStartRef.current.delete(member.id);
    }
    const startedAt = memberStartRef.current.get(member.id) ?? nowClock;
    const maxElapsedSec = activeCount > 0 ? Math.max(0, (nowClock - startedAt) / 1000) : 0;
    const tieredProgress = (sec: number): number => {
      if (sec <= 15) return 0.1 + (sec / 15) * 0.35; // Tier 1: 10% -> 45%
      if (sec <= 45) return 0.45 + ((sec - 15) / 30) * 0.27; // Tier 2: 45% -> 72%
      if (sec <= 120) return 0.72 + ((sec - 45) / 75) * 0.18; // Tier 3: 72% -> 90%
      return 0.9 + 0.08 * (1 - Math.exp(-(sec - 120) / 180)); // Tier 4: 90% -> 98%
    };
    const stepProg = 0.1 + 0.85 * (1 - Math.exp(-activeStepCount / 10));
    const timeProg = tieredProgress(maxElapsedSec);
    const liveStepProgress = Math.min(0.98, Math.max(stepProg, timeProg));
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

  const [cardOrder, setCardOrder] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('fountain.hiveCardOrder') || '[]');
      return Array.isArray(saved) ? saved.map(String) : [];
    } catch {
      return [];
    }
  });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const centerData = buildMemberCardData(center);
  const rawCards = people.map((member) => ({ member, data: buildMemberCardData(member), isLead: member.id === center.id }));
  const allCards = useMemo(() => {
    if (!cardOrder.length) return rawCards;
    return [...rawCards].sort((a, b) => {
      const ia = cardOrder.indexOf(a.member.id);
      const ib = cardOrder.indexOf(b.member.id);
      if (ia === -1 && ib === -1) return 0;
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
  }, [rawCards, cardOrder]);
  const totalRunning = allCards.reduce((s, c) => s + c.data.activeCount, 0);
  const onlineCount = allCards.filter((c) => c.data.state !== 'off').length;
  const progressPct = totalTasks > 0 ? Math.round((totalDone / totalTasks) * 100) : 0;

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const ids = allCards.map(c => c.member.id);
    const oldIdx = ids.indexOf(String(active.id));
    const newIdx = ids.indexOf(String(over.id));
    if (oldIdx < 0 || newIdx < 0) return;
    const next = arrayMove(ids, oldIdx, newIdx);
    setCardOrder(next);
    try { localStorage.setItem('fountain.hiveCardOrder', JSON.stringify(next)); } catch {}
  };

  const chartData = allCards.map(c => ({
    label: c.member.name,
    value:
      c.data.progress > 0
        ? Math.round(c.data.progress * 100)
        : c.data.state === 'done'
          ? 100
          : c.data.state === 'idle'
            ? 24
            : 6,
  }));

  return (
    <div className="collab-canvas" role="region" aria-label="成员与子 Agent 协作画布">
      {/* Header Bar */}
      <div className="collab-head">
        <span className="collab-title">
          <Cpu size={14} className="collab-title-ico" />
          协作画布
        </span>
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

      {/* Scrollable Mission Control Body */}
      <div className="collab-scroll-body">
        {/* Top Coordinator Command Card (SpotlightCard) */}
        <SpotlightCard
          className={`collab-card is-coordinator state-${centerData.state} ${selectedMemberId === center.id ? 'selected' : ''}`}
          style={{ '--card-color': center.color || 'var(--accent)' } as CSSProperties}
          accentColor={center.color || '#6d7cff'}
          tilt={false}
          onClick={() => onSelectMember(center.id)}
        >
          <div className="collab-card-top">
            <div className="collab-card-id">
              <div className={`collab-avatar-ring state-${centerData.state}`}>
                <Avatar member={center} size={34} ring={false} mood={centerData.state === 'active' ? 'working' : undefined} />
              </div>
              <div className="collab-name-col">
                <strong>
                  {center.name}
                  <small className="collab-coord-tag" title="Coordinator" aria-label="Coordinator"><Crown size={11} /></small>
                </strong>
                <span className="collab-role-sub">
                  {center.model ? `${center.model} · 项目统筹` : '项目统筹 · Coordinator'}
                </span>
              </div>
            </div>
            <span className={`collab-badge state-${centerData.state}`}>{centerData.badge}</span>
          </div>

          <div className="collab-kpi-strip">
            <div className="collab-kpi-item">
              <Radio size={11} className={onlineCount > 0 ? 'kpi-on' : ''} />
              <span>在线</span>
              <strong>{onlineCount}/{allCards.length}</strong>
            </div>
            <div className="collab-kpi-item">
              <Zap size={11} className={totalRunning > 0 ? 'kpi-active' : ''} />
              <span>并发</span>
              <strong>{totalRunning}</strong>
            </div>
            <div className="collab-kpi-item">
              <CheckCircle2 size={11} className={totalDone > 0 ? 'kpi-on' : ''} />
              <span>进度</span>
              <strong>{totalTasks > 0 ? `${totalDone}/${totalTasks}` : '待立项'}</strong>
            </div>
          </div>

          <div className="collab-progress-track" aria-label={`总进度 ${progressPct}%`}>
            <div
              className={`collab-progress-fill ${totalRunning > 0 ? 'is-live' : ''}`}
              style={{ width: `${Math.max(progressPct, totalRunning > 0 ? 12 : 0)}%` }}
            />
          </div>
        </SpotlightCard>

        {/* Single Clean Neural Fan Connector */}
        <div className="collab-tree-connector" aria-hidden="true">
          <GlowingConnectorCanvas
            mode="top"
            leftColor={allCards[0]?.member.color || '#818cf8'}
            rightColor={allCards[1]?.member.color || '#f97316'}
            leftActive={allCards[0]?.data.state === 'active'}
            rightActive={allCards[1]?.data.state === 'active'}
          />
        </div>

        {/* Section Label */}
        <div className="collab-section-label">
          <span>成员工位</span>
          <small>拖拽卡片可调整顺序</small>
        </div>

        {/* 2-Column Compact Sortable Member Deck (@dnd-kit + SpotlightCard) */}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={allCards.map(c => c.member.id)} strategy={rectSortingStrategy}>
            <div className="collab-grid">
              {allCards.map(({ member, data, isLead }) => (
                <SortableHiveCard
                  key={member.id}
                  id={member.id}
                  member={member}
                  data={data}
                  isLead={isLead}
                  selected={selectedMemberId === member.id}
                  onSelect={() => onSelectMember(member.id)}
                  onSpawnBranch={onSpawnBranch ? () => onSpawnBranch(member.id) : undefined}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>

        {/* Compact Recharts Telemetry Card */}
        <div className="collab-telemetry-card">
          <div className="collab-telemetry-head">
            <span className="collab-telemetry-title">
              <Activity size={12} />
              {totalRunning > 0 || totalTasks > 0 ? '成员实时推进度' : '团队就绪度概览'}
            </span>
            <span className="collab-telemetry-meta">
              {totalRunning > 0 ? `${progressPct}% 总进度` : `${onlineCount} 位已就绪`}
            </span>
          </div>
          <ActivityChart
            data={chartData}
            color={center.color || '#6d7cff'}
            title=""
            compact
          />
        </div>
      </div>

      {/* Pinned Bottom Action Button (RippleButton) */}
      {onSpawnBranch && (
        <div className="collab-footer-bar">
          <RippleButton type="button" className="collab-add-branch-btn" onClick={() => onSpawnBranch()}>
            <GitFork size={14} />
            <span>挂新分叉子 Agent</span>
            <Plus size={13} className="collab-add-plus" />
          </RippleButton>
        </div>
      )}
    </div>
  );
}

function SortableHiveCard({
  id,
  member,
  data,
  isLead,
  selected,
  onSelect,
  onSpawnBranch,
}: {
  id: string;
  member: TeamMember;
  data: { subagents: { id: string; title: string; action: string; tone: string }[]; state: string; badge: string; progress: number; doneCount: number; total: number };
  isLead: boolean;
  selected: boolean;
  onSelect: () => void;
  onSpawnBranch?: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const dragStyle: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.65 : 1,
    zIndex: isDragging ? 20 : undefined,
    '--card-color': member.color || 'var(--accent)',
  } as CSSProperties;

  const modelLabel = member.model
    ? member.model.replace(/^claude-/, '').replace(/^gemini-/, '').slice(0, 18)
    : member.product || member.executor;

  return (
    <div ref={setNodeRef} style={dragStyle} className="collab-sortable-slot">
      <SpotlightCard
        className={`collab-card state-${data.state} ${selected ? 'selected' : ''}`}
        accentColor={member.color || '#6d7cff'}
        tilt={false}
        onClick={onSelect}
      >
        <ParticleProgressCanvas color={member.color || '#818cf8'} progress={data.progress} active={data.state === 'active'} />

        {/* Card Top */}
        <div className="collab-card-top">
          <div className="collab-card-id">
            <span className="collab-drag-handle" {...attributes} {...listeners} title="拖拽调整顺序" onClick={e => e.stopPropagation()}>
              <GripVertical size={12} />
            </span>
            <div className={`collab-avatar-ring state-${data.state}`}>
              <Avatar member={member} size={28} ring={false} mood={data.state === 'active' ? 'working' : undefined} />
            </div>
            <div className="collab-name-col">
              <strong>
                {member.name}
                {isLead && <Crown size={11} className="collab-mini-crown" />}
              </strong>
              <span className="collab-model-tag">{modelLabel}</span>
            </div>
          </div>

          {onSpawnBranch && (
            <button
              type="button"
              className="collab-card-spawn"
              title={`给 ${member.name} 派生子 Agent`}
              aria-label={`给 ${member.name} 派生子 Agent`}
              onClick={(e) => { e.stopPropagation(); onSpawnBranch(); }}
            >
              <Plus size={12} />
            </button>
          )}
        </div>

        {/* Card Body */}
        {data.subagents.length > 0 ? (
          <div className="collab-subagents">
            {data.subagents.slice(0, 2).map((sub, i) => (
              <div key={sub.id} className={`collab-sub-row tone-${sub.tone}`}>
                <i className="collab-sub-dot" aria-hidden="true" />
                <span className="collab-sub-title">{data.subagents.length > 1 ? `#${i + 1} ` : ''}{sub.title}</span>
                <span className="collab-sub-act">{sub.action}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className={`collab-idle-body state-${data.state}`}>
            {data.state === 'off' ? (
              <>
                <WifiOff size={12} />
                <span>离线 · 点击查看连接</span>
              </>
            ) : (
              <>
                <Sparkles size={12} />
                <span>{member.motto ? member.motto.slice(0, 18) : '就绪 · 点击打开工位'}</span>
              </>
            )}
          </div>
        )}

        {/* Card Footer */}
        <div className="collab-card-foot">
          <span className={`collab-badge state-${data.state}`}>{data.badge}</span>
          <div className="collab-mini-bar" aria-hidden="true">
            <div
              className={`collab-mini-bar-fill state-${data.state}`}
              style={{
                width:
                  data.progress > 0
                    ? `${Math.round(data.progress * 100)}%`
                    : data.state === 'done'
                      ? '100%'
                      : data.state === 'idle'
                        ? '18%'
                        : '0%',
              }}
            />
          </div>
        </div>
      </SpotlightCard>
    </div>
  );
}
