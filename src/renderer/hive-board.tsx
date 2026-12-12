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

    // 1. Real 1D Shallow-Water Fluid Engine (smooth viscous water, not bouncy jelly)
    const N = 48;
    const cols = Array.from({ length: N }, () => ({ y: 0, v: 0 }));
    const lDeltas = new Float32Array(N);
    const rDeltas = new Float32Array(N);
    const tension = 0.009;
    const damping = 0.072;
    const spread = 0.15;

    const splashAt = (xNorm: number, impulse: number) => {
      const idx = Math.max(0, Math.min(N - 1, Math.round(xNorm * (N - 1))));
      cols[idx].v += impulse;
      if (idx > 0) cols[idx - 1].v += impulse * 0.55;
      if (idx < N - 1) cols[idx + 1].v += impulse * 0.55;
    };

    // Subtle pointer interaction on parent card so moving mouse gently stirs the sea
    const cardEl = canvas.parentElement;
    let lastMouseX = -1;
    const onPointerMove = (ev: PointerEvent) => {
      if (!cardEl || curProgress <= 0.02) return;
      const rect = cardEl.getBoundingClientRect();
      const xNorm = (ev.clientX - rect.left) / Math.max(1, rect.width);
      const yNorm = (ev.clientY - rect.top) / Math.max(1, rect.height);
      const surfaceNorm = 1 - curProgress;
      if (Math.abs(yNorm - surfaceNorm) < 0.22 && Math.abs(xNorm - lastMouseX) > 0.015) {
        splashAt(xNorm, 2.4);
        lastMouseX = xNorm;
      }
    };
    cardEl?.addEventListener('pointermove', onPointerMove);

    // 2. Soft droplet sprite
    const spriteSize = 24;
    const sprite = document.createElement('canvas');
    sprite.width = spriteSize;
    sprite.height = spriteSize;
    const sctx = sprite.getContext('2d');
    if (sctx) {
      const half = spriteSize / 2;
      const g = sctx.createRadialGradient(half, half, 0, half, half, half);
      g.addColorStop(0, `${color}dd`);
      g.addColorStop(0.45, `${color}55`);
      g.addColorStop(1, `${color}00`);
      sctx.fillStyle = g;
      sctx.fillRect(0, 0, spriteSize, spriteSize);
    }

    // 3. Falling droplets that transfer real momentum into the water surface
    const drops = Array.from({ length: 5 }, (_, i) => ({
      x: Math.random() * Math.max(120, w),
      y: -i * 45 - Math.random() * 40,
      vy: 12 + Math.random() * 14,
      r: 2.2 + Math.random() * 1.4,
    }));
    const splashes: { x: number; y: number; vx: number; vy: number; r: number; a: number }[] = [];
    // Submerged bioluminescent plankton drifting with fluid currents
    const motes = Array.from({ length: 36 }, () => ({
      x: Math.random(),
      ry: 0.08 + Math.random() * 0.88,
      r: 1.5 + Math.random() * 2.2,
      phase: Math.random() * Math.PI * 2,
      a: 0.16 + Math.random() * 0.22,
    }));

    let last = performance.now();
    let swellTimer = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.04, (now - last) / 1000);
      last = now;
      const stepScale = dt * 60;
      const target = targetRef.current;
      curProgress += (target - curProgress) * Math.min(1, dt * 3.5);

      ctx.clearRect(0, 0, w, h);
      if (curProgress > 0.005) {
        const fillH = h * curProgress;
        const baseY = h - fillH;
        const t = now * 0.0016;

        // Gentle organic ocean swell impulse
        swellTimer += dt;
        if (swellTimer > 1.35 && curProgress < 0.99) {
          swellTimer = 0;
          splashAt(0.15 + Math.random() * 0.7, (Math.random() - 0.5) * 3.2);
        }

        // Step spring-mass wave physics
        for (let i = 0; i < N; i++) {
          const c = cols[i];
          const acc = -tension * c.y - damping * c.v;
          c.v += acc * stepScale;
          c.y += c.v * stepScale;
        }
        for (let iter = 0; iter < 6; iter++) {
          for (let i = 0; i < N; i++) {
            if (i > 0) {
              lDeltas[i] = spread * (cols[i].y - cols[i - 1].y);
              cols[i - 1].v += lDeltas[i] * stepScale * 0.25;
            }
            if (i < N - 1) {
              rDeltas[i] = spread * (cols[i].y - cols[i + 1].y);
              cols[i + 1].v += rDeltas[i] * stepScale * 0.25;
            }
          }
          for (let i = 0; i < N; i++) {
            if (i > 0) cols[i - 1].y += lDeltas[i] * 0.25;
            if (i < N - 1) cols[i + 1].y += rDeltas[i] * 0.25;
          }
        }

        const colX = (i: number) => (i / (N - 1)) * w;
        const rollWave = (i: number) =>
          Math.sin(i * 0.16 - t * 2.2) * 2.2 + Math.sin(i * 0.31 - t * 3.4) * 0.9;
        const colY = (i: number) => baseY + (curProgress >= 0.99 ? 0 : cols[i].y * 0.55 + rollWave(i));

        // Layer 1: Background depth wave (phase-shifted for 3D parallax sea feel)
        ctx.beginPath();
        ctx.moveTo(0, h);
        for (let i = 0; i < N; i++) {
          const x = colX(i);
          const y = baseY - 2 + (curProgress >= 0.99 ? 0 : -cols[N - 1 - i].y * 0.55 + Math.cos(i * 0.18 - t * 0.85) * 2.2);
          if (i === 0) ctx.lineTo(x, y);
          else {
            const px = colX(i - 1);
            const py = baseY - 2 + (curProgress >= 0.99 ? 0 : -cols[N - i].y * 0.55 + Math.cos((i - 1) * 0.18 - t * 0.85) * 2.2);
            ctx.quadraticCurveTo(px, py, (px + x) * 0.5, (py + y) * 0.5);
          }
        }
        ctx.lineTo(w, h);
        ctx.closePath();
        const backGrad = ctx.createLinearGradient(0, Math.max(0, baseY - 8), 0, h);
        backGrad.addColorStop(0, `${color}1e`);
        backGrad.addColorStop(1, `${color}0a`);
        ctx.fillStyle = backGrad;
        ctx.fill();

        // Layer 2: Primary physics fluid body
        ctx.beginPath();
        ctx.moveTo(0, h);
        ctx.lineTo(0, colY(0));
        for (let i = 1; i < N; i++) {
          const px = colX(i - 1);
          const py = colY(i - 1);
          const x = colX(i);
          const y = colY(i);
          ctx.quadraticCurveTo(px, py, (px + x) * 0.5, (py + y) * 0.5);
        }
        ctx.lineTo(w, colY(N - 1));
        ctx.lineTo(w, h);
        ctx.closePath();
        const bodyGrad = ctx.createLinearGradient(0, Math.max(0, baseY - 6), 0, h);
        bodyGrad.addColorStop(0, `${color}40`);
        bodyGrad.addColorStop(0.3, `${color}28`);
        bodyGrad.addColorStop(1, `${color}14`);
        ctx.fillStyle = bodyGrad;
        ctx.fill();

        // Layer 3: Soft luminous surface crest highlight
        if (curProgress < 0.99) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(0, colY(0));
          for (let i = 1; i < N; i++) {
            const px = colX(i - 1);
            const py = colY(i - 1);
            const x = colX(i);
            const y = colY(i);
            ctx.quadraticCurveTo(px, py, (px + x) * 0.5, (py + y) * 0.5);
          }
          ctx.lineTo(w, colY(N - 1));
          ctx.strokeStyle = `${color}88`;
          ctx.lineWidth = 1.4;
          ctx.shadowColor = color;
          ctx.shadowBlur = 8;
          ctx.stroke();
          ctx.restore();
        }

        // Layer 4: Submerged bioluminescent motes drifting with the fluid
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const m of motes) {
          const ci = Math.min(N - 1, Math.floor(m.x * (N - 1)));
          const py = colY(ci) + 6 + m.ry * Math.max(0, fillH - 10);
          if (py > h) continue;
          const px = m.x * w + Math.sin(t + m.phase) * 4 + cols[ci].v * 0.6;
          ctx.globalAlpha = m.a * (0.7 + 0.3 * Math.sin(t * 1.4 + m.phase));
          const d = m.r * 2.4;
          ctx.drawImage(sprite, px - d * 0.5, py - d * 0.5, d, d);
        }

        // Layer 5: Gravity-falling droplets that physically splash the water surface
        if (active && curProgress < 0.99) {
          const gravity = 140;
          for (const f of drops) {
            f.vy += gravity * dt;
            f.y += f.vy * dt;
            const ci = Math.max(0, Math.min(N - 1, Math.round((f.x / Math.max(1, w)) * (N - 1))));
            const surfY = colY(ci);
            if (f.y >= surfY) {
              // Real momentum transfer into the wave engine!
              splashAt(f.x / Math.max(1, w), Math.min(7.5, f.vy * 0.045));
              for (let k = 0; k < 3; k++) {
                splashes.push({
                  x: f.x,
                  y: surfY,
                  vx: (Math.random() - 0.5) * 48,
                  vy: -(24 + Math.random() * 40),
                  r: 1.5 + Math.random() * 1.4,
                  a: 0.7,
                });
              }
              f.x = Math.random() * w;
              f.y = -12 - Math.random() * 60;
              f.vy = 10 + Math.random() * 14;
            }
            if (f.y > -8) {
              ctx.globalAlpha = 0.65;
              const d = f.r * 2.6;
              ctx.drawImage(sprite, f.x - d * 0.5, f.y - d * 0.5, d, d);
            }
          }
          for (let i = splashes.length - 1; i >= 0; i--) {
            const sp = splashes[i];
            sp.vy += 170 * dt;
            sp.x += sp.vx * dt;
            sp.y += sp.vy * dt;
            sp.a -= 1.5 * dt;
            if (sp.a <= 0) {
              splashes.splice(i, 1);
              continue;
            }
            ctx.globalAlpha = sp.a;
            const d = sp.r * 2.2;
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
      cardEl?.removeEventListener('pointermove', onPointerMove);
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

      {/* Tree Connector (Full-bright per-member colored wires + calm shuttling light particles) */}
      <div className="collab-tree-connector" aria-hidden="true">
        <GlowingConnectorCanvas
          mode="top"
          leftColor={allCards[0]?.member.color || '#818cf8'}
          rightColor={allCards[1]?.member.color || '#f97316'}
          leftActive={allCards[0]?.data.state === 'active'}
          rightActive={allCards[1]?.data.state === 'active'}
        />
      </div>

      {/* 2-Column Member & Subagent Cards Grid (All members including Coordinator!) */}
      <div className="collab-grid">
        {allCards.map(({ member, data, isLead }, idx) => (
          <>
            {idx === 2 && (
              <div key="mid-conn" className="collab-mid-connector" aria-hidden="true">
                <GlowingConnectorCanvas
                  mode="mid"
                  leftColor={allCards[2]?.member.color || '#38bdf8'}
                  rightColor={allCards[3]?.member.color || '#6366f1'}
                  leftActive={allCards[2]?.data.state === 'active'}
                  rightActive={allCards[3]?.data.state === 'active'}
                />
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
