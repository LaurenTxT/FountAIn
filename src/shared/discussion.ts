import type { MemberProfile, RoomMessage } from './types';
import { discussionObject, DiscussionFormatError } from './discussion-format';
import { roomReaction } from './room';
/** Room control is private structured data, never inferred from the visible prose. */
export type DiscussionPhase = 'talking' | 'raising' | 'awaiting-host' | 'closing' | 'summarizing' | 'idle' | 'waiting_user' | 'paused' | 'blocked' | 'budget';
/** chat (闲聊): open-ended; members may answer with just an emoji, and suggest winding down only after a good stretch of talk.
 *  work (开会): one seated response round per human message, followed by optional one-time supplements and a human wait.
 *  Settings default to unlimited chat and two formal speeches per seated meeting member. */
export type DiscussionStyle = 'chat' | 'work';
export interface DiscussionQuestion { id: string; from: string; to: string; text: string; messageId: string; answeredBy?: string; expiredBy?: string }
/** Expiry records a missed casual question without pretending it was answered. */
export const pendingDiscussionQuestion = (q: DiscussionQuestion) => !q.answeredBy && !q.expiredBy;
export const pendingOwnerQuestions = (discussion?: RoomDiscussion) =>
  discussion && discussion.phase !== 'idle' ? discussion.questions.filter(q => q.to === 'user' && pendingDiscussionQuestion(q)) : [];
export interface HandVote { want: 0 | 1 | 2 | 3; why: string }
export interface HandBallot extends Partial<HandVote> { runId?: string; status: 'pending' | 'done' | 'invalid' | 'failed' | 'stopped'; error?: string; limited?: boolean }
export interface HandRound {
  id: string; revision: number; status: 'collecting' | 'waiting' | 'done' | 'stale' | 'stopped' | 'failed';
  ballots: Record<string, HandBallot>; selected?: string; fallback?: boolean;
}
export type DelegatedDeliverable = 'plan' | 'minutes' | 'summary' | 'decision';
export interface DelegatedClose {
  leadId: string;
  deliverable: DelegatedDeliverable;
  label: string;
  stage: 'lead_open' | 'discuss' | 'closing' | 'done';
}

const DISCUSS_FIRST_RE = /(?:先|一起|大家|拉.*?(?:一起|来|过来)|各自|互相|群聊|轮流).{0,8}(?:讨论|聊聊|商量|头脑风暴|碰撞|议一议|辩一辩)|讨论(?:着|一下|一轮|完|后|完之后|完毕)|商量(?:一下|完)/i;
const CLOSE_LEAD_RE = /(?:收口|收尾|起草|总结|汇总|整理|拍板|定夺|出[个一]?版?|定[个一]?方案|给[个一]?结论|负责(?:收口|收尾|汇总|总结|起草|定稿)|由你.{0,10}(?:收口|收尾|起草|总结|汇总|整理|拍板|定|出))/i;

/** Detect a natural-language delegation like "@Claude 你们先讨论着，最后由你收口方案".
 *  Generalized across any single mentioned member and deliverable type. */
export function detectDelegatedClose(
  text: string,
  mentionedIds: string[],
  participantIds: string[],
): DelegatedClose | undefined {
  if (mentionedIds.length !== 1) return undefined;
  const leadId = mentionedIds[0];
  if (!participantIds.includes(leadId) || participantIds.length < 2) return undefined;
  if (!DISCUSS_FIRST_RE.test(text) || !CLOSE_LEAD_RE.test(text)) return undefined;

  let deliverable: DelegatedDeliverable = 'summary';
  let label = '收口结论';
  if (/(?:方案|计划|排期|蓝图|规划|提案|起草)/i.test(text)) {
    deliverable = 'plan';
    label = '收口方案';
  } else if (/(?:纪要|会议记录)/i.test(text)) {
    deliverable = 'minutes';
    label = '整理纪要';
  } else if (/(?:拍板|定夺|决策|选型|对比结论|定下来)/i.test(text)) {
    deliverable = 'decision';
    label = '收口决策';
  }
  return { leadId, deliverable, label, stage: 'lead_open' };
}

export interface MainObjective {
  text: string;
  messageId: string;
  setAt: string;
}

export interface AgreedPoint {
  id: string;
  text: string;
  sourceMessageId?: string;
  authorName?: string;
  kind: 'user_agree' | 'user_react' | 'delegated_close' | 'minutes';
  at: string;
}

const AGREE_POSITIVE_RE = /(?:^|[\s，,。!！])(?:同意|认同|赞成|采纳|拍板|就按这[个套样]|就这么定|就这么办|按你说的|按[他她TA]说的|这个(?:方向|方案|思路|点|建议)(?:不错|很好|可以|行|对)|没错|对[，,！!]|可以[，,。！!]?就(?:按|用|这样)|agreed|sounds good|lgtm)/i;
const AGREE_NEGATIVE_RE = /(?:不同意|不认同|不太认同|不赞成|先不定|别按这|不要按|反对|否决|不太行|不行|算了)/i;

/** Detect when the user explicitly affirms or adopts a member's point or proposal. */
export function isUserAgreement(text: string): boolean {
  const cleaned = text.replace(/[@＠][^\s@＠]+/g, '').trim();
  if (!cleaned || cleaned.length > 300) return false;
  if (AGREE_NEGATIVE_RE.test(cleaned)) return false;
  return AGREE_POSITIVE_RE.test(cleaned);
}

/** Produce a compact, readable 1–2 sentence snippet for the agreed-points ledger. */
export function summarizeAgreedSnippet(text: string, maxLen = 220): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`>#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxLen) return plain;
  return plain.slice(0, maxLen - 1).trimEnd() + '…';
}

/** Append an agreed point with deduplication and bounded retention (latest 24). */
export function appendAgreedPoint(list: AgreedPoint[] | undefined, point: AgreedPoint, maxItems = 24): AgreedPoint[] {
  const prev = list ?? [];
  if (!point.text.trim()) return prev;
  if (point.sourceMessageId && prev.some(p => p.sourceMessageId === point.sourceMessageId)) return prev;
  if (prev.some(p => p.text === point.text)) return prev;
  const next = [...prev, point];
  return next.length > maxItems ? next.slice(next.length - maxItems) : next;
}

const SHORT_ACK_TOKEN = '(?:好[的呀啊]?|可以|行|嗯+|ok|okay|yes|继续|开始|同意|确认|没问题|收到|明白|对|是的|赞成)';
const SHORT_ACK_RE = new RegExp(`^${SHORT_ACK_TOKEN}(?:[\\s,，、。!！]*${SHORT_ACK_TOKEN})*[!！。.~～]*$`, 'i');

/** Keep the user's primary discussion objective anchored across turns.
 *  Short confirmations (e.g. "好的", "继续") preserve the existing main objective instead of overwriting it. */
export function nextMainObjective(
  current: MainObjective | undefined,
  text: string,
  messageId: string,
  at: string,
): MainObjective | undefined {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return current;
  const withoutMentions = cleaned.replace(/[@＠][^\s@＠]+/g, '').trim();
  if (current && (!withoutMentions || SHORT_ACK_RE.test(withoutMentions))) {
    return current;
  }
  return { text: cleaned.slice(0, 600), messageId, setAt: at };
}

export interface RoomDiscussion {
  id: string; members: string[]; phase: DiscussionPhase; revision: number; style?: DiscussionStyle;
  seen: Record<string, number>; lastSpoke: Record<string, number>; priority: string[]; handoff?: string; handoffFromMessageId?: string;
  passed?: string[]; relevant?: string[];
  mainObjective?: MainObjective;
  agreedPoints?: AgreedPoint[];
  meetingRound?:{messageId:string;pending:string[];mentionedOnly:boolean;handSelection?:boolean;waitAfterRound?:boolean;supplemented?:string[];handoffTargets?:string[];delegatedClose?:DelegatedClose};meetingCursor?:string;stoppedMembers?:string[];
  /** Isolate unsuccessful members across rounds. Only an explicit resume retries them. */
  skippedMembers?:Record<string,{reason:string;runId?:string;unknown?:boolean;limited?:boolean}>;
  callUsage?:import('./call-usage').CallUsage;
  calls: number; limit: number; allowance: number; minutes: number; deadline: number;
  /** Auxiliary requests remain in calls; new settings limit only formal speech per human round. */
  budgetKind?: 'speech' | 'calls'; speechCalls?:number;
  handRaise?: boolean; handCalls?: number; handRound?: HandRound;
  hostPick?: boolean; hostWaitStartedAt?: number;
  questions: DiscussionQuestion[]; reviewRequired: string[]; noProgress: number;
  latestUserId: string; reason?: string; unknownRunId?: string; unknownRunIds?: string[]; acknowledgedRunIds?: string[];
  mentionQueue?:{memberId:string;messageId:string}[]; workWaiting?:boolean;
  interruption?: {messageId:string; pending:string[]; previousUserId:string; deferredQuestionIds?:string[]; returnPhase:'talking'|'waiting_user'|'paused'};
  proposal?: { id: string; revision: number; proposer: string; accepted: string[]; skipped?:string[] };
  /** Remarks since the user last spoke or since the last proposal to wind down; a chat may propose only after enough of them. */
  sinceProposal?: number;
  meetingSuggestion?: { messageId: string; memberId: string; topic: string; reason?: string; method: 'meeting' | 'sdd' };
  casualStall?: { topic: string; count: number };
  /** Call count of the last emoji added alongside a remark; keeps them occasional. */
  emojiAt?: number;
  /** Call count at which the current meeting round began; hands go up once everyone has spoken since. */
  roundFrom?: number;
  /** A separate, read-only call after unanimous meeting closure. Never used by casual chat. */
  meetingMinutes?: { proposalId: string; memberId: string; status: 'pending' | 'running' | 'done' | 'failed' | 'stopped' | 'stale'; messageId?: string; runId?: string; error?: string; source?:'user'; interruptedSpeech?:boolean };
  endedBy?: 'user' | 'members'; endedAt?: string;
}
export function hasMeetingRemarks(d:RoomDiscussion|undefined,messages:RoomMessage[]){return Boolean(d&&d.style!=='chat'&&d.phase!=='idle'&&messages.some(m=>m.discussionId===d.id&&d.members.includes(m.author)&&m.status==='done'&&m.text.trim()&&!m.system&&!m.discussionControl&&!m.discussionStale));}
export interface DiscussionReply {
  version: 1; turn: string; revision: number;
  action: 'speak' | 'pass' | 'react' | 'propose' | 'accept' | 'reject' | 'ask_user';
  body: string; replyTo?: string; next?: string; proposalId?: string;
  /** One of ROOM_REACTIONS: the whole answer for react, an optional extra on speak. */
  emoji?: string;
  questions?: { to: string; text: string }[]; answers?: string[];
  materialSearch?: string; copyMaterials?: string[];
  proposeKickoff?: { topic?: string; reason?: string; method?: 'sdd' };
  spawnBranches?: { memberId?: string; name?: string; goal: string }[];
  startFanout?: { goal: string; memberIds?: string[] };
  casualStall?: string;
  /** Internal diagnostics, never copied from model-supplied fields. */
  formatWarnings?: string[]; reviewQuestions?: boolean;
  unverifiedVote?: boolean;
}
export const DISCUSSION_LABELS: Record<DiscussionPhase, string> = {
  talking: '自由讨论中', raising: '大家正在举手', 'awaiting-host': '等你点名', closing: '正在核对收尾', summarizing: '正在整理会议纪要', idle: '本次讨论已自然结束',
  waiting_user: '等你说话', paused: '已暂停', blocked: '等待核对', budget: '达到讨论预算，已暂停',
};
export function parseDiscussionReply(text: string, turn: string, revision: number): DiscussionReply {
  const value = discussionObject(text);
  const keys = ['version','turn','revision','action','body','replyTo','next','proposalId','questions','answers','emoji','materialSearch','copyMaterials','proposeKickoff','spawnBranches','startFanout','casualStall'];
  const vote = value.action === 'accept' || value.action === 'reject';
  let unverifiedVote = false;
  const warnings: string[] = [];
  for (const [key,expected] of Object.entries({version:1,turn,revision})) {
    if (vote && key !== 'version' && value[key] !== expected) {
      unverifiedVote = true;
      continue;
    }
    if (value[key] === undefined) {
      if (value.action === 'propose' || key === 'version') throw new DiscussionFormatError('讨论控制信息缺少必需的轮次字段。', true);
      warnings.push(`已自动补齐 ${key}`);
      continue;
    }
    if (value[key] !== expected) {
      if (value.action === 'propose' || key === 'version') throw new DiscussionFormatError('讨论控制信息与当前轮次不符，请核对后继续。');
      warnings.push(`已自动对齐 ${key}`);
    }
  }
  if (!['speak','pass','react','propose','accept','reject','ask_user'].includes(value.action) || typeof value.body !== 'string' || value.body.length > 100000) throw new DiscussionFormatError('讨论动作或正文格式无效。', true);
  const silent = ['pass','react','accept'].includes(value.action);
  const invalidBody = silent ? value.body.trim() !== '' : !value.body.trim();
  const silentControl = silent && (value.next || value.questions !== undefined && (!Array.isArray(value.questions) || value.questions.length) || value.answers !== undefined && (!Array.isArray(value.answers) || value.answers.length));
  if (!vote && invalidBody) throw new DiscussionFormatError('发言与讨论动作不一致。', true);
  if (!vote && silentControl) throw new DiscussionFormatError('沉默不能同时提出新的调度要求。');
  const reply: DiscussionReply = { version:1,turn,revision,action:value.action,body:value.body,formatWarnings:warnings };
  if (value.action === 'speak' && value.turn === turn && value.revision === revision &&
    typeof value.casualStall === 'string' && value.casualStall.trim()) {
    reply.casualStall = value.casualStall.trim().slice(0, 100);
  }
  if(vote&&(unverifiedVote||invalidBody||silentControl))reply.unverifiedVote=true;
  const warn = (text:string) => reply.formatWarnings!.push(text);
  if (value.materialSearch !== undefined || value.copyMaterials !== undefined) {
    if(value.action !== 'speak' || value.turn !== turn || value.revision !== revision) {
      warn('取件请求与当前发言不匹配，未执行。');
    } else {
      if(typeof value.materialSearch === 'string' && value.materialSearch.trim() && value.materialSearch.length<=120)
        reply.materialSearch = value.materialSearch.trim();
      if(Array.isArray(value.copyMaterials) && value.copyMaterials.length<=12 &&
        value.copyMaterials.every((name:unknown)=>typeof name === 'string' && name.trim() && name.length<=500))
        reply.copyMaterials = [...new Set(value.copyMaterials)];
    }
  }
  if (value.proposeKickoff !== undefined) {
    if (value.action !== 'speak' || value.turn !== turn || value.revision !== revision) {
      warn('立项提议与当前发言不匹配，未执行。');
    } else if (typeof value.proposeKickoff === 'string') {
      const topic = value.proposeKickoff.trim().slice(0, 600);
      if (topic) reply.proposeKickoff = { topic };
      else warn('已忽略空的立项提议。');
    } else if (value.proposeKickoff && typeof value.proposeKickoff === 'object' && !Array.isArray(value.proposeKickoff)) {
      const raw = value.proposeKickoff as Record<string, unknown>;
      const topic = typeof raw.topic === 'string' ? raw.topic.trim().slice(0, 600) : '';
      const reason = typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 300) : '';
      if (topic || reason) reply.proposeKickoff = { ...(topic ? { topic } : {}), ...(reason ? { reason } : {}), ...(raw.method === 'sdd' ? { method: 'sdd' } : {}) };
      else warn('已忽略空的立项提议。');
    } else {
      warn('已忽略无效的立项提议。');
    }
  }
  if (value.spawnBranches !== undefined) {
    if (value.action === 'speak' && value.turn === turn && value.revision === revision && Array.isArray(value.spawnBranches)) {
      const items = value.spawnBranches
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map(x => ({
          ...(typeof x.memberId === 'string' && x.memberId.trim() ? { memberId: x.memberId.trim() } : {}),
          ...(typeof x.name === 'string' && x.name.trim() ? { name: x.name.trim().slice(0, 60) } : {}),
          goal: typeof x.goal === 'string' ? x.goal.trim().slice(0, 1200) : '',
        }))
        .filter(x => x.goal.length > 0)
        .slice(0, 4);
      if (items.length > 0) reply.spawnBranches = items;
    }
  }
  if (value.startFanout !== undefined) {
    if (value.action === 'speak' && value.turn === turn && value.revision === revision && value.startFanout && typeof value.startFanout === 'object' && !Array.isArray(value.startFanout)) {
      const raw = value.startFanout as Record<string, unknown>;
      const goal = typeof raw.goal === 'string' ? raw.goal.trim().slice(0, 1200) : '';
      const memberIds = Array.isArray(raw.memberIds) ? raw.memberIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0) : undefined;
      if (goal) reply.startFanout = { goal, ...(memberIds?.length ? { memberIds } : {}) };
    }
  }
  if (reply.action === 'react') {
    const emoji = typeof value.emoji === 'string' ? roomReaction(value.emoji) : undefined;
    if (!emoji) throw new DiscussionFormatError('表情回应只能使用 👍 ❤️ 😄 👀 ❓ 之一。', true);
    reply.emoji = emoji;
  } else if (value.emoji !== undefined) {
    const emoji = reply.action === 'speak' && typeof value.emoji === 'string' ? roomReaction(value.emoji) : undefined;
    if (emoji) reply.emoji = emoji; else warn('已忽略无法使用的表情');
  }
  if (Object.keys(value).some(key => !keys.includes(key))) warn('已忽略额外的控制字段');
  for (const key of ['replyTo','next','proposalId'] as const) if (value[key] !== undefined) {
    if (typeof value[key] === 'string' && value[key].trim() && value[key].length <= 160) reply[key] = value[key];
    else if (key === 'proposalId' && vote) reply.unverifiedVote = true;
    else warn(`已忽略无效的 ${key} 关联`);
  }
  if (value.questions !== undefined) {
    reply.questions = [];
    if (!Array.isArray(value.questions) || value.questions.length > 8) { warn('待答问题格式或数量无效，需要再次核对'); reply.reviewQuestions = true; }
    if (Array.isArray(value.questions)) for (const q of value.questions.slice(0,8)) {
      if (q && typeof q.to === 'string' && q.to.trim() && q.to.length <= 160 && typeof q.text === 'string' && q.text.trim() && q.text.length <= 2000) reply.questions.push({to:q.to,text:q.text.trim()});
      else { warn('已忽略无法识别的待答问题，需要再次核对'); reply.reviewQuestions = true; }
    }
  }
  if (value.answers !== undefined) {
    if (!Array.isArray(value.answers) || value.answers.length > 64) warn('已忽略无效或超量的回答关联');
    reply.answers = Array.isArray(value.answers) ? [...new Set(value.answers.slice(0,64).filter((id:unknown):id is string => typeof id === 'string' && id.length > 0 && id.length <= 160))] : [];
    if (Array.isArray(value.answers) && reply.answers.length !== value.answers.length) warn('已忽略无效或重复的回答关联');
  }
  return reply;
}

/** Explicit obligations win; otherwise personality, relevance and time since speaking weight the draw. */
export function requiredDiscussionSpeaker(d: RoomDiscussion): string | undefined {
  const eligible=(id:string)=>d.members.includes(id)&&!d.stoppedMembers?.includes(id)&&!d.skippedMembers?.[id];
  if(d.style!=='chat'&&d.meetingRound){if(d.phase==='talking')return d.meetingRound.pending.find(eligible)??d.priority.find(eligible);if(d.phase==='closing'&&d.proposal)return d.members.find(id=>eligible(id)&&!d.proposal!.accepted.includes(id)&&!d.proposal!.skipped?.includes(id));}
  return d.priority.find(eligible) ?? d.questions.find(q => pendingDiscussionQuestion(q) && eligible(q.to))?.to ?? d.reviewRequired.find(eligible) ??
    (d.phase === 'closing' && d.proposal ? d.members.find(id => eligible(id)&&!d.proposal!.accepted.includes(id)&&!d.proposal!.skipped?.includes(id)) : undefined);
}
export function nextDiscussionSpeaker(d: RoomDiscussion, profiles: Pick<MemberProfile,'id'|'talkativeness'|'costMode'>[] = [], random: () => number = Math.random, quotas:Record<string,number>={}): string {
  const directed = requiredDiscussionSpeaker(d);
  if (directed) return directed;
  const isOnDemand = (id: string) => profiles.find(p => p.id === id)?.costMode === 'on_demand';
  if(d.style!=='chat'&&d.meetingRound){const from=d.meetingCursor?d.members.indexOf(d.meetingCursor):-1;return [...d.members.slice(from+1),...d.members.slice(0,from+1)].find(id=>!isOnDemand(id)&&(quotas[id]??1)>0&&!d.stoppedMembers?.includes(id)&&!d.skippedMembers?.[id])??'';}
  const last = [...d.members].sort((a,b) => (d.lastSpoke[b] ?? -1) - (d.lastSpoke[a] ?? -1))[0];
  const available=d.members.filter(id=>!isOnDemand(id)&&(quotas[id]??1)>0&&!d.stoppedMembers?.includes(id)&&!d.skippedMembers?.[id]);
  let candidates = available.filter(id => !d.passed?.includes(id));
  if (!candidates.length) candidates = available;
  // A meeting goes round the table: whoever has waited longest, in seating order. Being handed the word only breaks a tie,
  // so two members passing it back and forth cannot skip the others; a direct question still goes first (above).
  if (d.style !== 'chat' && candidates.length) {
    const waited = (id:string) => d.lastSpoke[id] ?? -1;
    return candidates.reduce((best,id) => waited(id) < waited(best) || waited(id) === waited(best) && id === d.handoff ? id : best);
  }
  if (candidates.length > 1 && d.lastSpoke[last] !== undefined) candidates = candidates.filter(id => id !== last);
  const weighted = candidates.map(id => {
    const prof = profiles.find(p => p.id === id);
    const preference = prof?.talkativeness ?? 'normal';
    const costScale = prof?.costMode === 'economy' ? 0.72 : 1;
    const personality = (preference === 'quiet' ? 0.6 : preference === 'chatty' ? 1.6 : 1) * costScale;
    const age = Math.max(1, d.calls - (d.lastSpoke[id] ?? -1));
    const relevance = d.handoff === id ? 3 : d.relevant?.includes(id) ? 1.8 : 1;
    return { id, weight: personality * (1 + Math.sqrt(age)) * relevance * (quotas[id]??1) };
  });
  const value = random(), unit = Number.isFinite(value) ? Math.max(0,Math.min(1-Number.EPSILON,value)) : 0;
  let draw = unit * weighted.reduce((sum,p) => sum+p.weight,0);
  for (const item of weighted) { draw -= item.weight; if (draw < 0) return item.id; }
  return weighted.at(-1)?.id ?? '';
}

export function parseHandVote(text: string): HandVote {
  let value: any; try { value = discussionObject(text); } catch { throw new Error('举手回复格式无效，本次意愿未采用。'); }
  if (!value || Array.isArray(value) ||
    !Number.isInteger(value.want) || value.want < 0 || value.want > 3 || typeof value.why !== 'string' || !value.why.trim() || value.why.length > 200) throw new Error('举手意愿须为 0–3，理由须为一句简短文字。');
  return { want: value.want, why: value.why.trim() };
}

/** Hand votes only choose a speaker; they carry no authority to answer questions or end the topic. */
export function chooseHandSpeaker(d: RoomDiscussion, votes: Record<string, HandBallot>, profiles: Pick<MemberProfile,'id'|'talkativeness'>[] = [], random: () => number = Math.random, quotas:Record<string,number>={}) {
  const eligible=d.members.filter(id => !['failed','stopped'].includes(votes[id]?.status)&&(quotas[id]??1)>0);
  if(!eligible.length)return {selected:undefined,fallback:true};
  const score=(id:string)=>votes[id]?.status==='done'?(votes[id].want??0)*(quotas[id]??1):0;
  const highest = Math.max(0,...eligible.map(score));
  const candidates = highest ? eligible.filter(id => score(id)===highest) : eligible;
  const selection = { ...d, ...(highest ? {style:'chat' as const} : {}), priority: [], questions: [], reviewRequired: [], passed: [...d.members.filter(id => !candidates.includes(id)),...(highest?[]:(d.passed??[]).filter(id=>candidates.includes(id)))], handoff: highest?undefined:d.handoff };
  // A normal pass cannot put every eligible member back behind failed votes.
  if(candidates.every(id=>selection.passed.includes(id)))selection.passed=d.members.filter(id=>!candidates.includes(id));
  return { selected: nextDiscussionSpeaker(selection,profiles,random,quotas), fallback: highest === 0 };
}

// Only standalone direct commands count; quotes, questions and examples stay ordinary chat.
export function discussionCommand(text: string): 'pause' | 'resume' | undefined {
  const phrase = text.trim().replace(/[。！!]+$/u, '');
  if (/^(?:先停一停|先停一下|先别聊了|暂停讨论|暂停自由讨论|停止讨论|别聊了|你们先停一下)$/.test(phrase)) return 'pause';
  if (/^(?:继续讨论|继续聊吧|接着聊|恢复讨论|恢复自由讨论)$/.test(phrase)) return 'resume';
}

/** A direct human instruction to wait after this response round; quoted examples carry no control. */
export function waitAfterMeetingRound(text:string){
  const direct=text.replace(/```[\s\S]*?```|“[^”]*”|「[^」]*」|"(?:\\.|[^"\\])*"/g,'');
  return /(?:这|本)轮(?:答|回答|发言)完(?:后)?[，,\s]*(?:先)?(?:等|等待)我(?:的)?(?:下一条|下一个)(?:问题|消息|提问)/u.test(direct)||/\bafter (?:this|the) round[,\s]+wait for my next (?:question|message)\b/i.test(direct);
}
