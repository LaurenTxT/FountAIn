import type { ReactNode } from 'react';
import { Check, Hand, Moon, Users, X } from 'lucide-react';
import type { RoomDiscussion } from '../shared/discussion';
import { DISCUSSION_LABELS, pendingOwnerQuestions } from '../shared/discussion';
import type { RoomState } from '../shared/types';
import { Avatar, useTeam, type TeamMember } from './members';
import { useTicker } from './ui';
import {callUsageLabel} from '../shared/call-usage';

const LIVE = ['talking', 'raising', 'closing', 'summarizing'];
const BALLOT: Record<string, string> = { pending: '正在举手', invalid: '举手格式无效', stopped: '已撤回', failed: '举手需核对' };

function phaseLabel(d: RoomDiscussion) {
  if (d.phase === 'idle') return d.endedBy === 'user' ? '本次讨论已由你结束' : d.style === 'chat' ? '大家先聊到这儿' : DISCUSSION_LABELS.idle;
  if (d.phase === 'talking') return d.style === 'chat' ? '正在闲聊' : '正在开会';
  return DISCUSSION_LABELS[d.phase];
}

/** Who is in the room and how the conversation stands, in one bar: the invite chips double as the speakers' status. */
export function RoomPresence({ discussion: d, state, invited, ready, locked, busy, modelLabels, onToggle, onPause, onResume, onEnd, onConfigure,onHost,onMention,onRest,onAnswer,showNextStep=true,flowNextStep=false,extraActions }: {
  discussion?: RoomDiscussion; state: RoomState; invited: string[]; ready: (member: TeamMember) => boolean; locked: boolean; busy: boolean;
  modelLabels?: Record<string, { short: string; full: string }>;
  onToggle: (id: string) => void; onPause: () => void; onResume: () => void; onEnd: () => void;
  onConfigure?:(id:string)=>void;
  onHost?:(id:string)=>void;
  onMention?:(member:TeamMember)=>void;
  onRest?:(memberId:string,resting:boolean)=>void;
  onAnswer?:(questionId:string)=>void;
  showNextStep?:boolean;
  /** A project flow step is already offered; skip the minutes suggestion so only one 下一步 shows. */
  flowNextStep?:boolean;
  extraActions?: ReactNode;
}) {
  const team = useTeam(), tick = useTicker(state.active, 15000), now = Math.max(tick, Date.now());
  const running = Boolean(d && d.phase !== 'idle');
  const handActive = Boolean(running && d?.handRaise && ['collecting','waiting', 'done'].includes(d.handRound?.status ?? ''));
  const name = (id: string) => team.get(id)?.name ?? '成员';
  const speechBudget=d?.budgetKind==='speech';
  const available = d?.limit ? Math.max(0, d.limit - (speechBudget?d.speechCalls??0:d.calls)) : undefined;
  const roundCost = !speechBudget&&d?.handRaise && d.members.length > 1 ? d.members.length + 1 : 1;
  const questions = pendingOwnerQuestions(d);
  const nextStep=!showNextStep?undefined:questions.length?'等你回答后继续讨论。':d?.phase==='awaiting-host'?'下一步：点名一位已举手的成员继续发言。':d?.style!=='chat'&&d?.phase==='waiting_user'&&!flowNextStep?'下一步：整理会议纪要，核对本轮结论。':undefined;
  const details = d ? [
    ...(d.phase !== 'idle' && d.reason && d.reason !== nextStep && d.reason !== '重启后已暂停讨论，请核对进展后继续；不会自动重发旧轮次。' ? [d.reason] : []),
    ...(d.phase === 'closing' ? ['正在确认每位成员是否还有遗漏或异议。'] : []),
    ...(handActive && d.handRound?.status === 'done' ? [d.handRound.fallback ? '没有人需要补充，等你说话' : `本轮补充：${name(d.handRound.selected ?? '')}`] : []),
  ] : [];
  const budget = Boolean(d && (available !== undefined || d.minutes > 0));
  const tone = !d ? '' : LIVE.includes(d.phase) ? 'live' : ['blocked', 'budget'].includes(d.phase) ? 'warn' : ['paused', 'waiting_user','awaiting-host'].includes(d.phase) ? 'hold' : 'rest';
  return <section role="region" className={`room-presence ${d ? `phase-${d.phase}` : ''}`} aria-label="在场与讨论状态" aria-live="polite">
    <div className="room-presence-row">
      <div className="room-presence-roster">
        <span className="room-presence-label" title="在场成员" aria-label="在场成员"><Users size={13} /></span>
        <div className="room-presence-members" role="group" aria-label="邀请谁加入">{team.members.map(member => {
          const on = invited.includes(member.id), ok = ready(member);
          if (onRest && state.restingMemberIds?.includes(member.id)) return <button key={member.id} type="button"
            className="guest-chip guest-chip-resting" disabled={busy} aria-label={'请 '+member.name+' 回来'}
            title={'请 '+member.name+' 回来参加后续讨论'} onClick={()=>onRest(member.id,false)}>
            <Avatar member={member} size={24} ring={false} mood="resting"/><span className="guest-chip-name">{member.name}</span><small>休息中</small>
          </button>;
          const speaking = state.active && state.speaking === member.id;
          const ballot = handActive && on ? d?.handRound?.ballots[member.id] : undefined;
          const raised = ballot?.status === 'done' && (ballot.want ?? 0) > 0;
          const skipped=on?d?.skippedMembers?.[member.id]:undefined;
          const awaiting=d?.phase==='awaiting-host',pick=(awaiting||d?.phase==='raising'&&d.hostPick&&d.handRound?.status==='collecting')&&raised&&!skipped&&Boolean(onHost);
          const tag = skipped ? '已跳过' : speaking ? '发言中' : ballot?.status === 'done' ? (ballot.want ? `举手 ${ballot.want}/3` : '不补充') : ballot ? BALLOT[ballot.status] : undefined;
          const modelInfo = on && ok ? modelLabels?.[member.id] : undefined;
          const baseTitle = skipped?.reason || ballot?.why || ballot?.error || (!ok ? `${member.product} 还没准备好` : locked ? on ? '正在发言中，稍后可调整' : '发言进行中，稍后可以邀请' : on ? '点一下请 TA 离开' : '点一下邀请 TA 加入当前讨论');
          const chipTitle = `${pick?ballot?.why:onConfigure&&on?'调整 '+member.name+' 的项目配置':baseTitle}${modelInfo ? `\n当前模型：${modelInfo.full}` : ''}`;
          return <span key={member.id} className="guest-chip-group"><button type="button" className={`guest-chip member-${member.id} ${on ? 'on' : ''} ${locked ? 'locked' : ''} ${speaking ? 'speaking' : ''} ${ok ? '' : 'unready'}`}
            aria-pressed={on} aria-label={pick?'请 '+member.name+' 发言':undefined} disabled={pick?!ok||busy:awaiting?true:onConfigure&&on?busy:!ok||locked||busy} title={chipTitle} onClick={() => pick?onHost!(member.id):onConfigure&&on?onConfigure(member.id):onToggle(member.id)}>
            <span className={`guest-chip-avatar ${on && !pick && onMention ? 'mentionable' : ''}`} title={on && !pick && onMention ? `点击头像 @${member.name}` : undefined} onClick={event => { if (on && !pick && onMention) { event.stopPropagation(); onMention(member); } }}><Avatar member={member} size={24} ring={false} mood={speaking ? 'working' : undefined} />{raised && <Hand size={11} className="guest-chip-hand" role="img" aria-label={`${member.name} 已举手`} />}</span>
            <span className="guest-chip-name">{member.name}</span>
            {modelInfo && !pick && <small className="guest-chip-model">{modelInfo.short}</small>}
            {tag ? <small className="guest-chip-tag">{tag}</small> : on && !locked && !modelInfo && <Check size={12} />}
            {pick&&ballot?.why&&<small className="guest-chip-reason">{ballot.why}</small>}
          </button>{onRest&&on&&<button type="button" className="guest-chip-rest" aria-label={'让 '+member.name+' 休息'}
            title={'让 '+member.name+' 暂时休息'} disabled={busy} onClick={()=>onRest(member.id,true)}><Moon size={13}/></button>}{onConfigure&&on&&<button type="button" className="guest-chip-leave" aria-label={'请 '+member.name+' 离开'} title={'请 '+member.name+' 离开会议室'} disabled={locked||busy} onClick={()=>onToggle(member.id)}><X size={11}/></button>}</span>;
        })}</div>
      </div>
      {(d || extraActions) && <div className="room-presence-status">
        {d && <>
          <span
            className={`room-phase ${tone}`}
            title={[
              d.phase === 'idle' ? d.reason : undefined,
              d.callUsage ? `${callUsageLabel(d.callUsage)}${speechBudget ? ` · 正式发言 ${d.speechCalls ?? 0} 次` : ''}` : undefined,
              budget && available !== undefined ? `剩余 ${available} 次${speechBudget ? '正式发言' : '调用'}` : undefined,
            ].filter(Boolean).join('\n') || undefined}
          >
            {phaseLabel(d)}
          </span>
          {d.callUsage?.unknown ? <small className="room-presence-usage"><span className="room-presence-unknown">结果未知 {d.callUsage.unknown}</span></small> : null}
          {!state.active && ['paused', 'blocked', 'budget'].includes(d.phase) && <button type="button" className="button small primary" disabled={busy||Boolean(questions.length&&!d.interruption)} onClick={onResume}>{d.unknownRunId || d.unknownRunIds?.length ? '核对后继续' : '继续讨论'}</button>}
          {!state.active && ['waiting_user','idle'].includes(d.phase) && Object.keys(d.skippedMembers??{}).length>0 && <button type="button" className="button small secondary" disabled={busy||Boolean(questions.length&&!d.interruption)} onClick={onResume}>{d.unknownRunId||d.unknownRunIds?.length?'核对后重新加入异常成员':'重新加入异常成员'}</button>}
        </>}
        {extraActions}
      </div>}
    </div>
    {d && questions.length > 0 && <div className="room-presence-detail">
      <p className="room-next-step">等你回答后继续讨论。</p>
    </div>}
  </section>;
}
