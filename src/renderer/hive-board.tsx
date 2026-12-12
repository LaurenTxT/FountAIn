import { useMemo, type CSSProperties } from 'react';
import { Crown } from 'lucide-react';
import type { Task } from '../shared/project-flow';
import { Avatar, type TeamMember } from './members';
import './hive-board.css';

interface HiveBoardProps {
  people: TeamMember[];
  leadId?: string;
  speakingId?: string;
  tasks: Task[];
  live: boolean;
  ready: (member: TeamMember) => boolean;
  selectedMemberId: string | null;
  onSelectMember: (memberId: string) => void;
}

const DONE_STATUSES = new Set(['review_passed', 'review_skipped', 'integrated', 'accepted']);
const ACTIVE_STATUSES = new Set(['running', 'correcting']);
const WAIT_STATUSES = new Set(['reviewing', 'awaiting_review', 'pending', 'blocked']);

/** Pointy-top or flat-top hexagon SVG path centered at (cx, cy) with radius r. */
function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const rad = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + r * Math.cos(rad)).toFixed(1)},${(cy + r * Math.sin(rad)).toFixed(1)}`);
  }
  return pts.join(' ');
}

export function HiveBoard({
  people,
  leadId,
  speakingId,
  tasks,
  live,
  ready,
  selectedMemberId,
  onSelectMember,
}: HiveBoardProps) {
  const { center, satellites, totalDone, totalTasks } = useMemo(() => {
    if (!people.length) return { center: undefined, satellites: [] as TeamMember[], totalDone: 0, totalTasks: 0 };
    const leader = people.find((m) => m.id === leadId) ?? people[0];
    const others = people.filter((m) => m.id !== leader.id);
    const activeTasks = live ? tasks.filter((t) => t.status !== 'cancelled') : [];
    const done = activeTasks.filter((t) => DONE_STATUSES.has(t.status)).length;
    return { center: leader, satellites: others, totalDone: done, totalTasks: activeTasks.length };
  }, [people, leadId, tasks, live]);

  if (!center) return null;

  // Honeycomb geometry inside a crisp 360x268 SVG viewBox
  const W = 360;
  const H = 268;
  const cx = W / 2;
  const cy = H / 2 + 4;
  const R = 54; // hex radius
  const dist = R * 1.82; // honeycomb center-to-center distance

  // Place up to 6 satellites on honeycomb neighbor angles (top, top-right, bottom-right, bottom, bottom-left, top-left)
  const slotAngles =
    satellites.length === 1
      ? [0]
      : satellites.length === 2
        ? [-150, -30]
        : satellites.length === 3
          ? [-90, 30, 150]
          : satellites.length === 4
            ? [-150, -30, 30, 150]
            : satellites.length === 5
              ? [-90, -30, 30, 150, -150]
              : [-90, -30, 30, 90, 150, -150];

  const memberStats = (member: TeamMember) => {
    const mine = live ? tasks.filter((t) => t.memberId === member.id && t.status !== 'cancelled') : [];
    const done = mine.filter((t) => DONE_STATUSES.has(t.status)).length;
    const isSpeaking = speakingId === member.id;
    const activeTasks = mine.filter((t) => ACTIVE_STATUSES.has(t.status));
    const activeTask = activeTasks[0];
    const activeCount = activeTasks.length;
    const blockedTask = mine.find((t) => t.status === 'blocked');
    const waitTask = mine.find((t) => WAIT_STATUSES.has(t.status));
    const state: 'active' | 'blocked' | 'waiting' | 'done' | 'idle' | 'off' =
      isSpeaking || activeTask
        ? 'active'
        : blockedTask
          ? 'blocked'
          : waitTask
            ? 'waiting'
            : mine.length > 0 && done === mine.length
              ? 'done'
              : ready(member)
                ? 'idle'
                : 'off';
    const label = activeCount > 1
      ? `×${activeCount} 并行`
      : activeTask
        ? '执行中'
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
    return { mine, done, total: mine.length, activeCount, state, label, ratio, headline: (activeTask ?? blockedTask ?? waitTask ?? mine[0])?.title };
  };

  const centerStats = memberStats(center);
  const centerRatio = totalTasks > 0 ? totalDone / totalTasks : centerStats.ratio;
  const perimeter = R * 6;
  const runningSubagents = live ? tasks.filter((t) => ACTIVE_STATUSES.has(t.status)).length : 0;
  const isLiveAny = Boolean(speakingId) || runningSubagents > 0;

  const satNodes = satellites.slice(0, 6).map((member, idx) => {
    const deg = slotAngles[idx] ?? -90 + idx * 60;
    const rad = (Math.PI / 180) * deg;
    const x = cx + Math.cos(rad) * dist;
    const y = cy + Math.sin(rad) * dist;
    return { member, x, y, deg, stats: memberStats(member) };
  });

  return (
    <div className="hive-board" role="region" aria-label="成员蜂巢协作图">
      <div className="hive-head">
        <span className="hive-title">蜂巢协作{runningSubagents > 0 ? ` · ${runningSubagents} 个子 Agent 并行中` : ''}</span>
        <span className={`hive-live ${isLiveAny ? 'on' : ''}`}>
          <i aria-hidden="true" />
          {isLiveAny ? 'Live' : live ? '进行中' : '待命'}
        </span>
      </div>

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

          {/* Satellite hexagons */}
          {satNodes.map(({ member, x, y, stats }) => (
            <g key={member.id} className={`hive-hex-group state-${stats.state} ${selectedMemberId === member.id ? 'selected' : ''}`}>
              <polygon className="hive-hex-bg" points={hexPoints(x, y, R)} />
              {stats.ratio > 0 && (
                <polygon
                  className="hive-hex-progress"
                  points={hexPoints(x, y, R)}
                  strokeDasharray={`${(perimeter * stats.ratio).toFixed(1)} ${perimeter}`}
                />
              )}
            </g>
          ))}

          {/* Center coordinator hexagon */}
          <g className={`hive-hex-group is-center state-${centerStats.state} ${selectedMemberId === center.id ? 'selected' : ''}`}>
            <polygon className="hive-hex-bg center" points={hexPoints(cx, cy, R + 3)} />
            {centerRatio > 0 && (
              <polygon
                className="hive-hex-progress"
                points={hexPoints(cx, cy, R + 3)}
                strokeDasharray={`${((R + 3) * 6 * centerRatio).toFixed(1)} ${(R + 3) * 6}`}
              />
            )}
          </g>

          {/* Curved handoff / waiting arcs from center to satellites */}
          {satNodes.map(({ member, x, y, stats }) => {
            if (stats.state !== 'active' && stats.state !== 'waiting' && stats.state !== 'blocked') return null;
            const mx = (cx + x) / 2 + (y - cy) * 0.14;
            const my = (cy + y) / 2 - (x - cx) * 0.14;
            const isActive = stats.state === 'active';
            return (
              <path
                key={`arc-${member.id}`}
                className={`hive-arc ${isActive ? 'is-active' : 'is-wait'}`}
                d={`M ${cx} ${cy} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`}
                markerEnd={isActive ? 'url(#hive-arrow-blue)' : 'url(#hive-arrow-amber)'}
              />
            );
          })}
        </svg>

        {/* Interactive HTML overlays positioned at exact hex centers */}
        <button
          type="button"
          className={`hive-node is-center state-${centerStats.state} ${selectedMemberId === center.id ? 'selected' : ''}`}
          style={{ left: `${(cx / W) * 100}%`, top: `${(cy / H) * 100}%`, '--node-color': center.color || 'var(--accent)' } as CSSProperties}
          title={`${center.name}（Coordinator / Leader）· ${centerStats.label}（点击打开快捷操作）`}
          onClick={() => onSelectMember(center.id)}
        >
          <span className="hive-crown" aria-hidden="true"><Crown size={11} /></span>
          <Avatar member={center} size={28} ring={false} mood={centerStats.state === 'active' ? 'working' : undefined} />
          <strong className="hive-node-name">{center.name}</strong>
          <small className="hive-node-sub">{totalTasks > 0 ? `${totalDone}/${totalTasks} done` : centerStats.label}</small>
        </button>

        {satNodes.map(({ member, x, y, stats }) => (
          <button
            key={member.id}
            type="button"
            className={`hive-node state-${stats.state} ${selectedMemberId === member.id ? 'selected' : ''}`}
            style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, '--node-color': member.color || 'var(--accent)' } as CSSProperties}
            title={`${member.name} · ${stats.label}${stats.headline ? ` · ${stats.headline}` : ''}（点击打开快捷操作）`}
            onClick={() => onSelectMember(member.id)}
          >
            <Avatar member={member} size={26} ring={false} mood={stats.state === 'active' ? 'working' : undefined} />
            <strong className="hive-node-name">{member.name}</strong>
            <small className="hive-node-sub">{stats.label}</small>
          </button>
        ))}
      </div>

      <div className="hive-legend" aria-hidden="true">
        <span><i className="leg-done" />已完成</span>
        <span><i className="leg-active" />执行 / 回复</span>
        <span><i className="leg-wait" />等待 / 复核</span>
      </div>
    </div>
  );
}
