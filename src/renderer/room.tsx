import { chatImage } from './project-document';
import { MemberSelect } from './member-select';
import { SideThreadDrawer, SIDE_THREADS_EVENT, listMessageSideThreads, type SideThreadTarget } from './side-thread-drawer';
import {readableContent} from '../shared/content-presentation';
import { applyCostModeToConfig, classifyCostTier } from '../shared/cost-mode';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { ArrowDown, BookmarkPlus, ChevronDown, Coffee, Columns2, Copy, CornerDownRight, Download, GitBranch, Hand, MoreHorizontal, Pencil, Reply, RotateCcw, Timer, Unlink, Users, Zap, Eraser, FileStack, Layers, LoaderCircle, MessageSquarePlus, MessagesSquare, Send, SmilePlus, Sparkles, StopCircle, Trash2 } from 'lucide-react';
import type { Attachment, RoomHistory, RoomId, RoomMessage, RoomThread, Snapshot } from '../shared/types';
import type { PersonalRoomData } from '../shared/member-workspaces';
import { DEFAULT_ROOM_THREAD, ROOM_REACTIONS, isRoomPass, roomMarkerPending, roomMentions, roomReaction } from '../shared/room';
import { RoomPresence } from './discussion-status';
import { streamDiscussionBody } from '../shared/discussion-format';
import {hasMeetingRemarks,pendingDiscussionQuestion,pendingOwnerQuestions,type DiscussionStyle} from '../shared/discussion';
import {Modal} from './modals';
import { isSendKey } from './composer-keys';
import { RoomBackdrop } from './room-backdrop';
import { projectRelayRequest } from '../shared/project-relay';
import { MessageScrollRail } from './message-rail';
import { Markdown, highlightMentions, plainText } from './Markdown';
import { Avatar, Portrait, UserAvatar, useTeam, type TeamMember } from './members';
import { copyText, runnable, time, type Invoke } from './ui';
import { NewTopicDialog, SummaryNote, TopicPanel, useSummarizer } from './topics';
import { HandoffDialog, RoomNote, type HandoffSource } from './handoff';
import { ContextMenu, type MenuItem, type MenuState } from './interactions';
import { MemoryProposalDialog } from './memory';
import { AttachButton, AttachmentList, AttachmentTray, useAttachments } from './attachments';
import { VoiceInputButton } from './voice-input';
import { AnimatedTabs } from './ui-studio/AnimatedTabs';
import { RippleButton } from './ui-studio/RippleButton';
import { Briefcase } from 'lucide-react';
import { ImagePlus } from 'lucide-react';
import { GeneratedImages, ImageGenerationDialog } from './generated-images';
import { ErrorBoundary } from './ErrorBoundary';
import {mergeMemberReports} from '../shared/member-report-history';
import {useComposerDraft} from './composer-draft';
import { effectiveConfigText, requestedConfig } from '../shared/executor-config';

const INVITED_KEY = 'fountain.room.invited';
/** Per topic: the newest message time the user has seen, for the divider shown on return. */
const SEEN_KEY = 'fountain.room.seen';
/** Whether the full-body portrait stage is shown alongside the chat; on by default. */
const STAGE_KEY = 'fountain.room.stage';
/** Reading buffer between AI turns in free chat (ms): 0, 6000, or 12000. */
const PACE_KEY = 'fountain.room.pace';
/** Finished member messages longer than this start folded. */
const isLong = (text: string) => text.length > 700 || text.split('\n').length > 14;
const SUGGESTIONS = ['大家今天过得怎么样？', '互相做个自我介绍吧', '开个会：下周我们一起做点什么？'];
/** Where the pending-items entry wants the room to show: a topic and, optionally, one message in it. */
export type RoomFocus = { threadId?: string; messageId?: string; nonce: number };
const mergeMessages = (...groups: RoomMessage[][]) => [...new Map(groups.flat().map(message => [message.id, message])).values()];

function cleanReplySnippet(raw: string, maxLen = 80): string {
  return plainText(raw).slice(0, maxLen);
}
const QUESTION_STOP = /[？?。！!]+$/u;
const REC_TAG = /[（(]\s*(?:推荐|建议|优先)\s*[）)]|^(?:推荐|建议)[：:]\s*/u;
function splitSearchReceipts(raw: string): { body: string; receipts: { files: string[]; hasMore: boolean }[] } {
  if (!raw.includes('资料搜索结果：')) return { body: raw, receipts: [] };
  const receipts: { files: string[]; hasMore: boolean }[] = [];
  const body = raw
    .replace(/(?:^|\n+)资料搜索结果：([^\n]+)/g, (_m, content: string) => {
      const files = [...content.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
      if (!files.length) return _m;
      receipts.push({ files, hasMore: content.includes('还有其他匹配') });
      return '';
    })
    .trim();
  return { body, receipts };
}
/** Extract 1-click quick-choice suggestions (with optional recommended flag) from common A/B or yes/no member questions. */
function extractQuestionChoices(raw: string): { text: string; recommended?: boolean }[] {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const colonIdx = Math.max(clean.lastIndexOf('：'), clean.lastIndexOf(':'));
  const body = colonIdx >= 0 && clean.length - colonIdx > 6 ? clean.slice(colonIdx + 1).trim() : clean;
  const trimmed = body.replace(QUESTION_STOP, '').trim();
  const normalize = (s: string) => {
    const recommended = REC_TAG.test(s);
    const text = s.replace(REC_TAG, '').replace(/^(?:先|直接)?是/u, '').trim();
    return { text, ...(recommended ? { recommended: true } : {}) };
  };
  const orMatch = trimmed.match(/^(?:你是想|你希望|请问|请问是|是)?(.{2,65}?)[，,、\s]*还是\s*(.{2,65})$/u);
  if (orMatch) {
    const a = normalize(orMatch[1]);
    const b = normalize(orMatch[2]);
    if (a.text && b.text && a.text !== b.text) {
      return b.recommended && !a.recommended ? [b, a] : [a, b];
    }
  }
  if (/(?:是否|确认.{0,30}吗|可以吗|行吗|好吗|同意.{0,12}吗|要不要|需要.{0,16}吗)/u.test(clean)) {
    return [{ text: '可以，按这个来', recommended: true }, { text: '先等等，我补充一下' }];
  }
  return [];
}

/** Reactions under a message; on members' messages in the current topic the user can add or remove theirs. */
function Reactions({ message, name, userAvatar, onToggle }: { message: RoomMessage; name: (author: string) => string; userAvatar?: string; onToggle?: (emoji: string) => void }) {
  const team = useTeam();
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!picker.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  const entries = Object.entries(message.reactions ?? {});
  if (!entries.length && !onToggle) return null;
  const pick = (emoji: string) => { setOpen(false); onToggle?.(emoji); };
  return <div className={`room-reactions ${entries.length ? '' : 'empty'}`}>
    {entries.map(([emoji, authors]) => {
      const who = authors.map(name).join('、'), mine = authors.includes('user');
      return <button type="button" key={emoji} className={`reaction-chip ${mine ? 'mine' : ''}`} disabled={!onToggle} title={who} aria-label={`${emoji} ${who}`} aria-pressed={onToggle ? mine : undefined} onClick={() => onToggle?.(emoji)}>
        <span className="reaction-emoji">{emoji}</span>
        <span className="reaction-faces">{authors.slice(0, 3).map(author => author === 'user' ? <UserAvatar key={author} name={name('user')} avatar={userAvatar} size={16} /> : <Avatar key={author} member={team.get(author)} id={author} size={16} ring={false} />)}</span>
        {authors.length > 3 && <small>{authors.length}</small>}
      </button>;
    })}
    {onToggle && <span className="reaction-add-wrap" ref={picker}>
      <button type="button" className="reaction-add" aria-label="添加表情回应" aria-expanded={open} title="添加表情回应" onClick={() => setOpen(value => !value)}><SmilePlus size={14} /></button>
      {open && <span className="reaction-picker" role="menu" aria-label="选择表情">{ROOM_REACTIONS.map(item => <button type="button" role="menuitem" key={item.emoji} title={item.label} aria-label={`回应 ${item.emoji} ${item.label}`} onClick={() => pick(item.emoji)}>{item.emoji}</button>)}</span>}
    </span>}
  </div>;
}

/** Task text for a project, quoting who said what in the room. */
const handoffText = (speaker: string, text: string) => `请根据茶歇室的讨论完成下面的任务。\n\n${speaker}：${text}`;

/** What a project's meeting room adds to the shared chat: its own people, cards for flow messages and a dock above the composer. */
export interface ProjectRoomChat {
  /** Who takes part (chosen in 请大家一起来); toggling a chip here changes it. */
  roster: string[]; onRoster: (memberIds: string[]) => void;
  onConfigureMember?: (memberId:string)=>void;
  onTaskRequest?:(memberId:string,goal:string,mode:'add'|'supplement')=>Promise<boolean>;
  supplementPreview?: (memberId: string) => { available: boolean; detail: string };
  /** The flow dock already shows a next step, so the discussion layer does not suggest another one. */
  flowNextStep?:boolean;
  /** A live card for a plan, decision or round-report message, or undefined to show the message as text. */
  renderFlow?: (message: RoomMessage) => ReactNode | undefined;
  /** Flow state that has no message of its own: drafting, stuck items, waiting for quota, choosing a lead. */
  dock?: ReactNode;
  empty?: ReactNode;
}
type RoomData = Snapshot['room'] & Partial<PersonalRoomData>;
/** `recordActions` lets the host put the record actions (compress, export) into its own topic menu,
 *  so the room shows one menu instead of a second tool row. */
export interface RoomSurface {title:string;hint:string;readOnly?:boolean;active?:boolean;renderMessage?:(message:RoomMessage,text:string)=>ReactNode|undefined;dock?:ReactNode;recordActions?:MutableRefObject<MenuItem[]>}
export interface PersonalRoomChat {
  kind:'desk'|'report'; memberId:string; title:string; hint:string;
  headerActions?:ReactNode; composerControls?:(room:RoomData)=>ReactNode;
  /** Report pages have no topics; this row takes the topic bar's place (e.g. the member switcher). */
  subbar?:ReactNode;
  renderMessage?:(message:RoomMessage)=>ReactNode|undefined;
  messageActions?:(message:RoomMessage,messages:RoomMessage[])=>ReactNode;
  dock?:ReactNode; empty?:ReactNode;
}

export function RoomView({ snapshot, invoke: rawInvoke, onOpenSession, onDocument, onOpenSdd, split, focus, roomId = 'global', project, personal,surface }: { snapshot: Snapshot; invoke: Invoke; onOpenSession?: (projectId: string, sessionId: string) => void; onDocument?: (target: string) => void; onOpenSdd?: (topic: string) => void; split?: { active: boolean; toggle: () => void }; focus?: RoomFocus; roomId?: RoomId; project?: ProjectRoomChat; personal?:PersonalRoomChat;surface?:RoomSurface }) {
  const global = roomId === 'global';
  // Every room call names its room; the tea room keeps the old unscoped form.
  const invoke = useCallback(<T,>(method: string, params?: unknown, success?: string) => rawInvoke<T>(method, global || !method.startsWith('room.') ? params : { ...(params as Record<string, unknown> | undefined), roomId }, success), [rawInvoke, global, roomId]) as Invoke;
  // The snapshot carries the tea room; another room is read on its own and re-read when its revision moves.
  const [loaded, setLoaded] = useState<RoomData | null>(null);
  const revision = snapshot.rooms?.find(item => item.roomId === roomId)?.revision;
  const [reloads, setReloads] = useState(0);
  useEffect(() => {
    if (global) return; let cancelled = false;
    void rawInvoke<RoomData>('room.get', { roomId }).then(result => { if (!cancelled && result?.state) setLoaded(result); }).catch(() => {});
    return () => { cancelled = true; };
  }, [global, roomId, revision, reloads]);
  useEffect(() => { if (!global) setLoaded(null); }, [roomId]);
  const expectedTopic=snapshot.rooms?.find(r=>r.roomId===roomId)?.currentThreadId;
  const expectedFolder=snapshot.rooms?.find(r=>r.roomId===roomId)?.folderKey;
  const personalLoading=Boolean(personal&&(!loaded||loaded.roomId!==roomId||expectedTopic!==undefined&&loaded.currentThreadId!==expectedTopic||expectedFolder!==undefined&&loaded.folderKey!==expectedFolder));
  const room: RoomData = global ? snapshot.room : (personalLoading?undefined:loaded) ?? { state: { active: false, mode: 'chat' }, messages: [], threads: [], hasMore: false } as unknown as RoomData;
  const personalSession=personal?.kind==='desk'?snapshot.sessions.find(s=>s.id===room.sessionId):undefined;
  const [handoff, setHandoff] = useState<HandoffSource | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [proposing, setProposing] = useState(false);
  const [stageOn, setStageOn] = useState<boolean>(() => { try { return localStorage.getItem(STAGE_KEY) !== 'off'; } catch { return true; } });
  const [focusedMemberId, setFocusedMemberId] = useState<string | undefined>(undefined);
  const toggleStage = () => setStageOn(value => { const next = !value; try { localStorage.setItem(STAGE_KEY, next ? 'on' : 'off'); } catch {} return next; });
  const [imageDialog,setImageDialog]=useState<{text:string;attachments:Attachment[];draftVersion:number}|null>(null);
  const team = useTeam(), { state } = room, profile = snapshot.profile;
  const historyOnly=Boolean(surface?.readOnly||personalSession?.restoredHistoryOnly||personal&&!snapshot.members.some(member=>member.id===personal.memberId));
  const ready = (executor: string) => runnable(snapshot.providers.find(item => item.id === executor));
  const imageProvider=snapshot.providers.find(info=>info.id==='codex');
  const canGenerateImage=ready('codex')&&imageProvider?.capabilities.imageGeneration===true&&snapshot.settings.permissions.codex.network;
  const [ownInvited, setOwnInvited] = useState<string[]>(() => {
    try { const saved = JSON.parse(localStorage.getItem(INVITED_KEY) ?? 'null'); if (Array.isArray(saved)) return saved.filter(id => typeof id === 'string'); } catch {}
    return team.members.filter(member => ready(member.executor)).map(member => member.id);
  });
  // A project room's people are the project's roster; the tea room remembers its own invitation.
  const invited = personal ? [personal.memberId] : project ? project.roster : ownInvited;
  const setInvited = (next: string[] | ((previous: string[]) => string[])) => { const value = typeof next === 'function' ? next(invited) : next; if (project) project.onRoster(value); else setOwnInvited(value); };
  const usable = invited.map(id => team.members.find(member => member.id === id)).filter((member): member is TeamMember => Boolean(member && ready(member.executor) && !state.restingMemberIds?.includes(member.id)));
  const [mode, setMode] = useState<'chat' | 'meeting'>(() => (project ? 'meeting' : 'chat'));
  useEffect(() => { setMode(project ? 'meeting' : 'chat'); }, [roomId, Boolean(project)]);
  const [paceMs, setPaceMs] = useState<number>(() => {
    try { const raw = Number(localStorage.getItem(PACE_KEY)); if ([0, 6000, 12000].includes(raw)) return raw; } catch {}
    return 6000;
  });
  const choosePace = (ms: number) => { setPaceMs(ms); try { localStorage.setItem(PACE_KEY, String(ms)); } catch {} };
  const discussion = state.mode === 'discuss' ? state.discussion : undefined;
  const meetingSuggestion = discussion?.style === 'chat' ? discussion.meetingSuggestion : undefined;
  const [reviewingMeeting, setReviewingMeeting] = useState(false);
  async function reviewMeeting(approve: boolean) {
    if (!discussion || !meetingSuggestion || reviewingMeeting) return;
    setReviewingMeeting(true);
    try {
      const result = await invoke<{ method?: 'meeting' | 'sdd' }>('room.meeting.review', {
        discussionId: discussion.id, messageId: meetingSuggestion.messageId, approve,
      });
      if (result.method === 'sdd') onOpenSdd?.(meetingSuggestion.topic);
    } catch {} finally { setReviewingMeeting(false); }
  }
  const ownerQuestions=pendingOwnerQuestions(discussion);
  const [questionDialog,setQuestionDialog]=useState<{discussionId:string;questionId?:string;memberId:string;quote?:RoomMessage;text:string;attachments?:Attachment[]}>();
  const questionAttach=useAttachments(invoke,[],{items:questionDialog?.attachments??[],update:change=>setQuestionDialog(value=>value?{...value,attachments:change(value.attachments??[])}:value)});
  const [questionBusy,setQuestionBusy]=useState(false),[questionError,setQuestionError]=useState(''),[questionContextOpen,setQuestionContextOpen]=useState(false);
  const questionTextarea=useRef<HTMLTextAreaElement>(null);
  const canInterrupt=Boolean(discussion&&discussion.phase!=='idle'&&discussion.phase!=='summarizing'&&!discussion.interruption&&!discussion.unknownRunId&&!discussion.unknownRunIds?.length);
  const questionMembers=team.members.filter(member=>discussion?.members.includes(member.id)&&!state.restingMemberIds?.includes(member.id)&&!discussion.stoppedMembers?.includes(member.id)&&!discussion.skippedMembers?.[member.id]&&ready(member.executor));
  function openAnswer(questionId:string) {
    if(!discussion)return;
    setQuestionError('');setQuestionContextOpen(false);
    setQuestionDialog({discussionId:discussion.id,questionId,memberId:'',text:''});
  }
  function openInterruption(quote?:RoomMessage) {
    if(!discussion||!canInterrupt)return;
    setQuestionError('');setQuestionContextOpen(false);
    setQuestionDialog({discussionId:discussion.id,memberId:questionMembers.some(member=>member.id===quote?.author)?quote!.author:'',quote,text:''});
  }
  async function submitQuestion() {
    if(!questionDialog||(!questionDialog.text.trim()&&!questionAttach.items.length)||questionBusy||questionAttach.busy)return;
    setQuestionBusy(true);setQuestionError('');
    try {
      const {discussionId,questionId,text,memberId,quote}=questionDialog;
      if(questionId){
        await invoke('room.question.answer',{discussionId,questionId,text,attachments:questionAttach.items});
        const remaining=ownerQuestions.filter(item=>item.id!==questionId);
        if(remaining.length){
          setQuestionContextOpen(false);
          setQuestionDialog({discussionId,questionId:remaining[0].id,memberId:'',text:''});
          requestAnimationFrame(()=>questionTextarea.current?.focus());
          return;
        }
      } else {
        await invoke('room.question.interrupt',{discussionId,text,memberId:memberId||null,replyTo:quote?.id,attachments:questionAttach.items});
      }
      setQuestionDialog(undefined);
    }catch(error){setQuestionError((error as Error).message);}
    finally{setQuestionBusy(false);}
  }
  const [handRaise, setHandRaise] = useState(false);
  const [claudeRoutes, setClaudeRoutes] = useState<{ enabled: boolean; daily: string; work: string; dailyModel?: string } | null>(null);
  useEffect(() => {
    if (!snapshot.backendReady) return;
    let alive = true;
    const load = () => {
      void rawInvoke<{ enabled: boolean; daily: string; work: string; dailyModel?: string }>('claude.routes.get')
        .then(data => { if (alive) setClaudeRoutes(data); })
        .catch(() => {});
    };
    load();
    window.addEventListener('fountain:claude-routes-changed', load);
    return () => { alive = false; window.removeEventListener('fountain:claude-routes-changed', load); };
  }, [snapshot.backendReady, rawInvoke]);
  const [hostPick,setHostPick]=useState(true);
  // 闲聊 is an open-ended chat without a budget; 开会 is a discussion that closes once the topic is handled.
  const style: DiscussionStyle = mode === 'chat' ? 'chat' : 'work';
  const [minutesDialog,setMinutesDialog]=useState<{discussionId:string;revision:number;memberId:string;interrupt:boolean}>(),[minutesBusy,setMinutesBusy]=useState(false),[minutesError,setMinutesError]=useState('');
  const minutesMembers=team.members.filter(m=>discussion?.members.includes(m.id)&&ready(m.executor));
  async function openMinutes(){if(!discussion)return;const saved=discussion;setMinutesBusy(true);setMinutesError('');try{let lead:string|undefined;if(roomId.startsWith('project:')){const data=await rawInvoke<{flow?:{leadMemberId:string};overview?:{stage?:{leadMemberId?:string}}}>('projectFlow.get',{projectId:roomId.slice(8)});lead=data.overview?.stage?.leadMemberId??data.flow?.leadMemberId;}const candidates=saved.members.filter(id=>minutesMembers.some(m=>m.id===id));setMinutesDialog({discussionId:saved.id,revision:saved.revision,memberId:lead&&candidates.includes(lead)?lead:candidates[0]??'',interrupt:state.active});}catch{}finally{setMinutesBusy(false);}}
  async function confirmMinutes(){if(!minutesDialog)return;setMinutesBusy(true);setMinutesError('');try{await invoke('room.minutes',{discussionId:minutesDialog.discussionId,revision:minutesDialog.revision,memberId:minutesDialog.memberId});setMinutesDialog(undefined);}catch(e){setMinutesError((e as Error).message);}finally{setMinutesBusy(false);}}
  useEffect(() => { if (discussion) { const chat = discussion.style === 'chat'; setMode(chat ? 'chat' : 'meeting'); setInvited([...new Set([...discussion.members,...(state.restingMemberIds ?? [])])]); setHandRaise(Boolean(discussion.handRaise));setHostPick(discussion.hostPick!==false); } }, [discussion?.id, discussion?.style]);
  const [sending, setSending] = useState(false), [busy, setBusy] = useState(false),[stopping,setStopping]=useState(false);
  const [swarmMode, setSwarmMode] = useState(false);
  const [dismissedSwarmId, setDismissedSwarmId] = useState('');
  const [sideThreadTick, setSideThreadTick] = useState(0);
  useEffect(() => {
    const sync = () => setSideThreadTick(n => n + 1);
    window.addEventListener(SIDE_THREADS_EVENT, sync);
    return () => window.removeEventListener(SIDE_THREADS_EVENT, sync);
  }, []);
  const [archiveId, setArchiveId] = useState<string>();
  const [topicEdit, setTopicEdit] = useState<{ id: string; title: string } | null>(null);
  const [topicSaving, setTopicSaving] = useState(false);
  async function saveTopicTitle() {
    if (!topicEdit?.title.trim() || topicSaving) return;
    setTopicSaving(true);
    try {
      await invoke('room.rename', { threadId: topicEdit.id, title: topicEdit.title }, '话题名称已更新。');
      setTopicEdit(null);
    } catch {} finally {
      setTopicSaving(false);
    }
  }
  const [panel, setPanel] = useState(false), [newTopic, setNewTopic] = useState<{ from?: RoomThread } | null>(null);
  // Anyone ready may write a summary, even if they are not invited to the current conversation.
  const writers = team.members.filter(member => ready(member.executor)&&(!personal||member.id===personal.memberId));
  const summarizer = useSummarizer(writers);
  const currentId = room.currentThreadId ?? (global ? DEFAULT_ROOM_THREAD : '');
  const noTopic=personal?.kind==='desk'&&!currentId;
  const selectedId = archiveId ?? currentId, archived = selectedId !== currentId;
  const composer=useComposerDraft(snapshot.dataDirectory,currentId&&!personalLoading?{roomId,threadId:currentId,restoreEpoch:snapshot.restoreEpoch}:undefined,rawInvoke);
  const draft=composer.value.text,setDraft=(text:string)=>composer.update(value=>({...value,text}));
  const typingInChat = !personal && mode === 'chat' && Boolean(draft.trim());
  useEffect(() => {
    if (personal || !snapshot.backendReady) return;
    void invoke('room.pace', { delayMs: paceMs, typing: typingInChat }).catch(() => {});
  }, [personal, snapshot.backendReady, paceMs, typingInChat, invoke]);
  useEffect(() => () => { if (!personal) void invoke('room.pace', { typing: false }).catch(() => {}); }, [personal, invoke]);
  const replyTo=composer.value.replyTo,setReplyTo=(id:string|undefined)=>composer.update(value=>({...value,replyTo:id}));
  const relayEnabled = global || roomId.startsWith('project:') || personal?.kind === 'report';
  function isRelay(text: string) {
    if (!relayEnabled) return false;
    if (/^\/back\s*$/i.test(text.trim())) return true;
    const projects = snapshot.projects.filter(item => !item.kind);
    try {
      return Boolean(projectRelayRequest(text, projects.flatMap(item => {
        const parent = projects.find(project => project.id === item.parentId);
        return parent ? [item, { id: item.id, name: parent.name + ' / ' + item.name }] : [item];
      }), snapshot.members, personal?.memberId));
    } catch { return true; }
  }
  const relayDraft = isRelay(draft);
  const workIntent=composer.value.workIntent??'ask',setWorkIntent=(value:'ask'|'add'|'supplement')=>composer.update(previous=>({...previous,workIntent:value}));
  const attach=useAttachments(invoke,[],{items:composer.value.attachments,update:change=>composer.update(value=>({...value,attachments:change(value.attachments)}))});
  // Only messages that arrive while a topic is open animate in; opening a room or paging history does not.
  const enterAfter = useMemo(() => new Date().toISOString(), [roomId, selectedId]);
  const enter = (message: RoomMessage) => message.at > enterAfter ? ' enter' : '';
  const threads = room.threads?.length ? room.threads : noTopic?[]:[{ id: currentId, title: '当前话题', createdAt: '' }];
  const thread = threads.find(item => item.id === selectedId);
  const [history, setHistory] = useState<RoomHistory | null>(null), [loading, setLoading] = useState(false);
  const request = useRef(0), loadingRef = useRef(false);
  useEffect(()=>{if(personal){++request.current;setHistory(null);setArchiveId(undefined);setNewTopic(null);}},[expectedFolder]);
  const list = useRef<HTMLDivElement>(null), textarea = useRef<HTMLTextAreaElement>(null), pinned = useRef(true);
  const voiceBaseDraft = useRef('');
  const anchor = useRef<{ height: number; top: number } | null>(null);
  // Reading position: arrivals while scrolled up are counted, and on return a divider marks where the user left off.
  const seenKey = `${SEEN_KEY}:${currentId}`;
  const readSeen = () => { try { return localStorage.getItem(seenKey) ?? undefined; } catch { return undefined; } };
  const [unseen, setUnseen] = useState(0), [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [dividerAt, setDividerAt] = useState<string | undefined>(readSeen);
  const newest = useRef<string | undefined>(undefined), jumped = useRef(false);
  const markSeen = () => { if (newest.current) try { localStorage.setItem(seenKey, newest.current); } catch {} };
  const page = history?.threadId === selectedId ? history : null;
  const messages = useMemo(() => {const result=archived ? page?.messages ?? [] : mergeMessages(page?.messages ?? [], room.messages);return personal?.kind==='report'?mergeMemberReports(result):personal?result.sort((a,b)=>a.at.localeCompare(b.at)||Number(a.author!=='user')-Number(b.author!=='user')||a.id.localeCompare(b.id)):result;}, [archived, page, room.messages, personal?.kind]);
  const hasMore = page?.hasMore ?? (!archived && Boolean(room.hasMore));
  const before = page ? page.before : archived ? undefined : room.before;
  const acknowledged=useRef<string|undefined>(undefined);
  const acknowledge=()=>{const token=room.readToken;if(personal&&token&&pinned.current&&!archived&&acknowledged.current!==token){acknowledged.current=token;void invoke('room.read',{readToken:token}).catch(()=>{acknowledged.current=undefined;});}};
  useEffect(()=>{acknowledge();},[room.readToken,archived]);
  const [mention, setMention] = useState<{ start: number; end: number; query: string } | null>(null), [mentionIndex, setMentionIndex] = useState(0);
  const candidates = mention ? usable.filter(member => member.name.toLowerCase().startsWith(mention.query.toLowerCase())) : [];
  const named = roomMentions(draft, team.members);
  const mentionedWorker = project && named.ids.length === 1 && !named.ambiguous.length
    ? usable.find(member => member.id === named.ids[0]) : undefined;
  const workRequestMode = Boolean(!relayDraft && project?.onTaskRequest && workIntent !== 'ask');
  const supplement = mentionedWorker && project?.supplementPreview?.(mentionedWorker.id);
  const workRequestBlock = workRequestMode
    ? !mentionedWorker ? '请只点名一位本房间可用成员。'
      : attach.items.length ? '任务要求入口只接收文字。请先移除附件，或用会议消息发送附件。'
      : workIntent === 'supplement' && supplement && !supplement.available ? supplement.detail : ''
    : '';

  const participants = named.ids.length ? named.ids.map(id => usable.find(member => member.id === id)).filter((member): member is TeamMember => Boolean(member)) : usable;

  useEffect(() => { if (global&&!personal) try { localStorage.setItem(INVITED_KEY, JSON.stringify(ownInvited)); } catch {} }, [ownInvited, global, Boolean(personal)]);
  async function loadHistory(older: boolean) {
    if (loadingRef.current || (older && (!hasMore || !before))) return;
    const revision = ++request.current;
    loadingRef.current = true; setLoading(true);
    if (older && list.current) { pinned.current = false; anchor.current = { height: list.current.scrollHeight, top: list.current.scrollTop }; }
    try {
      const result = await invoke<RoomHistory>('room.history', { threadId: selectedId, before: older ? before : undefined, limit: 100 });
      if (revision === request.current) setHistory(previous => ({ ...result, messages: older ? mergeMessages(result.messages, previous?.threadId === selectedId ? previous.messages : [], archived ? [] : room.messages) : result.messages }));
    } catch { if (revision === request.current) anchor.current = null; } finally { if (revision === request.current) { loadingRef.current = false; setLoading(false); } }
  }
  useEffect(() => {
    ++request.current; loadingRef.current = false; setLoading(false); setHistory(null); setMention(null); anchor.current = null; pinned.current = true;
    if (archived) void loadHistory(false);
    return () => { ++request.current; };
  }, [selectedId]);
  useEffect(() => { if (archiveId && !threads.some(item => item.id === archiveId)) setArchiveId(undefined); }, [archiveId, threads]);
  useEffect(() => {
    if (archived) return;
    if (!room.messages.length) { ++request.current; loadingRef.current = false; setLoading(false); setHistory(null); }
    else setHistory(previous => previous?.threadId === currentId ? { ...previous, messages: mergeMessages(previous.messages, room.messages) } : previous);
  }, [archived, currentId, room.messages]);
  useLayoutEffect(() => {
    if (anchor.current && list.current) { list.current.scrollTop = anchor.current.top + list.current.scrollHeight - anchor.current.height; anchor.current = null; }
  }, [messages]);
  const openedAtBottom=useRef('');
  useLayoutEffect(()=>{const key=roomId+':'+selectedId;if(personal&&messages.length&&list.current&&openedAtBottom.current!==key){openedAtBottom.current=key;pinned.current=true;list.current.scrollTop=list.current.scrollHeight;}},[roomId,selectedId,messages,Boolean(personal)]);

  const streamedBodies = useRef(new Map<string,{key:string;text:string}>());
  const { live, liveActivity, runTraces } = useMemo(() => {
    const map = new Map<string, string>();
    type PlanStep = { text: string; status: 'completed' | 'in_progress' | 'pending' };
    type TraceStep = { kind: 'edit' | 'run' | 'read' | 'search' | 'tool'; label: string; target: string; detail?: string; oldPreview?: string; newPreview?: string; added?: number; deleted?: number };
    const traceMap = new Map<string, TraceStep[]>();
    const countLines = (s: unknown) => (typeof s === 'string' && s.length > 0 ? s.split(/\r?\n/).length : 0);
    const basename = (p: unknown) => (typeof p === 'string' ? p.replace(/\\/g, '/').split('/').filter(Boolean).pop() || p : '');
    const parseTraceSteps = (evs: Snapshot['events']): TraceStep[] => {
      const out: TraceStep[] = [];
      for (const ev of evs) {
        if (ev.kind === 'reasoning') {
          const matches = (ev.text || '').match(/\*\*([^*]{3,80})\*\*/g);
          if (matches) {
            for (const m of matches) {
              const title = m.replace(/\*\*/g, '').trim();
              const prev = out[out.length - 1];
              if (title && (!prev || prev.target !== title)) {
                out.push({ kind: 'tool', label: 'Thought', target: title });
              }
            }
          }
          continue;
        }
        if (ev.kind !== 'tool' || (ev.data as any)?.type === 'tool_result') continue;
        const d = (ev.data ?? {}) as Record<string, any>;
        const rawName = String(d.name ?? d.tool ?? d.type ?? '').toLowerCase();
        const inp = (d.input ?? d.args ?? d.arguments ?? d) as Record<string, any>;
        const path = String(inp.file_path ?? inp.path ?? inp.Path ?? inp.TargetFile ?? inp.filename ?? d.path ?? '').trim();
        if (/edit|write|replace|patch|create_file|apply/.test(rawName)) {
          if (!path && !inp.description) continue;
          const oldStr = String(inp.old_string ?? inp.Target ?? inp.old_str ?? '');
          const newStr = String(inp.new_string ?? inp.Replacement ?? inp.new_str ?? inp.content ?? inp.Content ?? '');
          const added = countLines(newStr);
          const deleted = countLines(oldStr);
          const target = basename(path) || String(inp.description || rawName);
          const prev = out[out.length - 1];
          if (prev && prev.kind === 'edit' && prev.target === target && prev.added === added && prev.deleted === deleted) continue;
          out.push({
            kind: 'edit',
            label: 'Edited',
            target,
            detail: path || undefined,
            oldPreview: oldStr ? oldStr.slice(0, 260) : undefined,
            newPreview: newStr ? newStr.slice(0, 260) : undefined,
            added: added || deleted ? added : undefined,
            deleted: added || deleted ? deleted : undefined,
          });
        } else if (/bash|command|shell|exec|terminal|run/.test(rawName)) {
          const summary = String(inp.description ?? inp.toolSummary ?? '').trim();
          const cmd = String(inp.command ?? inp.CommandLine ?? '').trim();
          if (!summary && !cmd) continue; // skip empty start-placeholder events ("Ran command")
          const cleanCmd = cmd.replace(/^"?[A-Za-z]:\\[^"]*?(?:OpenAI\.Codex[^"]*?|powershell(?:\.exe)?|pwsh(?:\.exe)?|cmd(?:\.exe)?)"?\s+/i, '').replace(/^(?:-(?:NoLogo|NoProfile|NonInteractive|ExecutionPolicy\s+\S+|Command|c)\s+|\/[ck]\s+)+/i, '').replace(/^["']([\s\S]+)["']$/, '$1').trim() || cmd;
          const target = summary || (cleanCmd.length > 72 ? `${cleanCmd.slice(0, 72)}…` : cleanCmd);
          const prev = out[out.length - 1];
          if (prev && prev.kind === 'run' && prev.target === target) continue;
          out.push({ kind: 'run', label: 'Ran', target, detail: cmd || undefined });
        } else if (/read|view|cat|open/.test(rawName)) {
          if (!path && !inp.description) continue;
          const target = basename(path) || String(inp.description);
          const prev = out[out.length - 1];
          if (prev && prev.kind === 'read' && prev.target === target) continue;
          out.push({ kind: 'read', label: 'Read', target, detail: path || undefined });
        } else if (/grep|search|glob|find|list/.test(rawName)) {
          const q = String(inp.pattern ?? inp.query ?? inp.description ?? inp.path ?? '').trim();
          if (!q) continue;
          const target = q.length > 64 ? `${q.slice(0, 64)}…` : q;
          const prev = out[out.length - 1];
          if (prev && prev.kind === 'search' && prev.target === target) continue;
          out.push({ kind: 'search', label: 'Searched', target, detail: path || undefined });
        } else if (rawName) {
          const desc = String(inp.description ?? inp.summary ?? '').trim();
          if (!desc) continue;
          out.push({ kind: 'tool', label: friendlyToolLabel(rawName), target: desc.slice(0, 64) });
        }
      }
      return out.slice(-40);
    };
    const activityMap = new Map<string, {
      phaseLabel: string;
      waitingApproval: boolean;
      reasoning: string;
      steps: string[];
      plan: PlanStep[];
      lastEventAt?: string;
    }>();
    const parsePlanSteps = (event: Snapshot['events'][number]): PlanStep[] => {
      const data = event.data as any;
      const rawList =
        (Array.isArray(data?.input?.todos) && data.input.todos) ||
        (Array.isArray(data?.todos) && data.todos) ||
        (Array.isArray(data?.entries) && data.entries) ||
        (Array.isArray(data?.plan) && data.plan) ||
        null;
      if (rawList) {
        return rawList
          .map((item: any): PlanStep | null => {
            const rawStatus = String(item?.status ?? 'pending').toLowerCase();
            const status: PlanStep['status'] =
              rawStatus === 'completed' || rawStatus === 'done'
                ? 'completed'
                : rawStatus === 'in_progress' || rawStatus === 'inprogress' || rawStatus === 'running'
                  ? 'in_progress'
                  : 'pending';
            const label = String((status === 'in_progress' && item?.activeForm) || item?.content || item?.step || item?.title || '').trim();
            return label ? { text: label, status } : null;
          })
          .filter((x: PlanStep | null): x is PlanStep => Boolean(x))
          .slice(0, 12);
      }
      if (!event.text?.trim()) return [];
      return event.text
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean)
        .slice(0, 10)
        .map((line): PlanStep => {
          if (/^(?:✓|✅|completed:|done:)/i.test(line)) return { text: line.replace(/^(?:✓|✅|completed:|done:)\s*/i, ''), status: 'completed' };
          if (/^(?:…|●|in_progress:|inprogress:)/i.test(line)) return { text: line.replace(/^(?:…|●|in_progress:|inprogress:)\s*/i, ''), status: 'in_progress' };
          return { text: line.replace(/^(?:·|○|-|\*|pending:)\s*/i, ''), status: 'pending' };
        })
        .filter(item => item.text.length > 0 && !item.text.startsWith('{') && !item.text.startsWith('['));
    };
    const friendlyToolLabel = (name?: string) => {
      const key = String(name ?? '').toLowerCase();
      if (/read|view|open|cat/.test(key)) return '正在查阅文件';
      if (/grep|glob|search|find|list/.test(key)) return '正在检索项目内容';
      if (/edit|write|patch|replace/.test(key)) return '正在编辑文件';
      if (/bash|shell|exec|command|terminal/.test(key)) return '正在运行脚本验证';
      if (/web|fetch/.test(key)) return '正在查阅资料';
      return '正在处理任务';
    };
    const retained = new Map<string,{key:string;text:string}>();
    for (const message of messages) {
      if (!message.runId) continue;
      const evs = snapshot.events.filter(event => event.runId === message.runId);
      const steps = parseTraceSteps(evs);
      if (steps.length > 0) traceMap.set(message.id, steps);
    }
    for (const message of messages) if (message.status === 'speaking' && message.runId) {
      const events = snapshot.events.filter(event => event.runId === message.runId);
      const deltas = events.filter(event => event.kind === 'delta').map(event => event.text).join('');
      const raw = message.discussionId ? deltas || events.filter(event => event.kind === 'message' && (event.data as any)?.role !== 'user').at(-1)?.text || '' : deltas;
      const status = snapshot.runs.find(run => run.id === message.runId)?.status;
      const key = `${message.runId}:${message.discussionTurn??''}:${message.discussionRevision??''}`;
      const previous = streamedBodies.current.get(message.id);
      // Other rooms load messages separately. A completed snapshot can arrive before room.get's final message.
      // Carry only this exact turn's validated preview across that gap, never across a failure or a new run.
      const carry = !global && !raw && (status === 'ended' || status === 'completed') && previous?.key === key ? previous.text : '';
      const hidden = !global && status && ['stopping','stopped','interrupted','unknown','failed'].includes(status);
      const text = hidden ? '' : raw ? message.discussionId ? streamDiscussionBody(raw,message.discussionTurn,message.discussionRevision) : raw : carry;
      map.set(message.id,text);
      if (!hidden && !text) {
        const waitingApproval = snapshot.approvals.some(a => a.runId === message.runId && a.state === 'pending');
        const reasoning = events.filter(event => event.kind === 'reasoning').map(event => event.text.trim()).filter(Boolean).join('\n').replace(/\*\*/g, '');
        // Extract latest structured stage checklist (Claude TodoWrite / Codex plan / ACP plan / Cursor todos)
        const latestPlanEvent = events.filter(event => event.kind === 'plan').at(-1);
        const plan = latestPlanEvent ? parsePlanSteps(latestPlanEvent) : [];
        // Collect ONLY human-readable narration (model reasoning, intermediate prose, or human-written tool descriptions)
        // Never show raw tool_result / base64 / raw shell commands.
        const toolNotes = events
          .filter(event => event.kind === 'tool' && (event.data as any)?.type !== 'tool_result')
          .map(event => {
            const desc = (event.data as any)?.input?.description;
            return typeof desc === 'string' && desc.trim() && !desc.trim().startsWith('{') && !desc.trim().startsWith('[')
              ? desc.trim()
              : '';
          })
          .filter(Boolean);
        const dedupedNotes = toolNotes.filter((note, idx) => idx === 0 || note !== toolNotes[idx - 1]).slice(-60);
        const clippedReasoning = reasoning ? (reasoning.length > 1600 ? `…${reasoning.slice(-1600)}` : reasoning) : '';
        const lastToolUse = events.filter(event => event.kind === 'tool' && (event.data as any)?.type !== 'tool_result').at(-1);
        const lastEvent = events.filter(event => ['reasoning', 'tool', 'plan', 'delta', 'output'].includes(event.kind)).at(-1);
        const activePlanStep = plan.find(s => s.status === 'in_progress');
        const phaseLabel = waitingApproval
          ? '等待你批准操作'
          : activePlanStep
            ? '分阶段执行中'
            : lastEvent?.kind === 'tool'
              ? friendlyToolLabel((lastToolUse?.data as any)?.name ?? (lastToolUse?.data as any)?.tool)
              : reasoning
                ? '思考中'
                : deltas
                  ? '正在组织回复'
                  : '思考中';
        activityMap.set(message.id, {
          phaseLabel,
          waitingApproval,
          reasoning: clippedReasoning,
          steps: dedupedNotes,
          plan,
          lastEventAt: lastEvent?.at,
        });
      }
      if (!global) retained.set(message.id,{key,text});
    }
    streamedBodies.current = retained;
    return { live: map, liveActivity: activityMap, runTraces: traceMap };
  }, [global, messages, snapshot.approvals, snapshot.events, snapshot.runs]);
  const hasSpeaking = messages.some(message => message.status === 'speaking');
  const [sideThreads, setSideThreads] = useState<(SideThreadTarget & { _id: string })[]>([]);
  const extractSelectionText = (sel: Selection): string => {
    if (sel.rangeCount === 0) return sel.toString().trim();
    const range = sel.getRangeAt(0);
    const commonEl = range.commonAncestorContainer instanceof HTMLElement
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
    const singleMath = commonEl?.closest('[data-tex]') as HTMLElement | null;
    if (singleMath?.dataset.tex) return singleMath.dataset.tex;
    const frag = range.cloneContents();
    frag.querySelectorAll('[data-tex]').forEach(node => {
      const tex = (node as HTMLElement).dataset.tex;
      if (tex) node.replaceWith(document.createTextNode(tex.startsWith('$$') ? `\n${tex}\n` : ` ${tex} `));
    });
    frag.querySelectorAll('td, th').forEach(cell => cell.appendChild(document.createTextNode(' | ')));
    frag.querySelectorAll('p, tr, li, h1, h2, h3, h4, h5, h6, blockquote').forEach(el => el.appendChild(document.createTextNode('\n')));
    return (frag.textContent || sel.toString()).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  };
  const openSideThread = (target: SideThreadTarget) => {
    let resolvedTarget = target;
    if (!target.excerpt && !target.image) {
      const sel = window.getSelection();
      const selText = sel ? extractSelectionText(sel) : '';
      if (sel && selText.length >= 1 && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const candidates = [sel.anchorNode, sel.focusNode, range.commonAncestorContainer]
          .map(n => (n instanceof HTMLElement ? n : n?.parentElement))
          .filter((el): el is HTMLElement => Boolean(el));
        const lineEl = candidates.map(el => el.closest('[data-message-id]') as HTMLElement | null).find(Boolean);
        if (lineEl?.getAttribute('data-message-id') === target.message.id) {
          resolvedTarget = { ...target, excerpt: selText.slice(0, 400) };
        }
      }
    }
    const id = `${resolvedTarget.message.id}::${(resolvedTarget.excerpt ?? '').trim().slice(0, 60)}::${resolvedTarget.image?.id ?? ''}`;
    setSideThreads(prev => {
      const existing = prev.find(t => t._id === id);
      if (existing) return [...prev.filter(t => t._id !== id), existing];
      return [...prev, { ...resolvedTarget, _id: id }];
    });
  };
  const focusSideThread = (id: string) => {
    setSideThreads(prev => {
      const target = prev.find(t => t._id === id);
      if (!target || prev[prev.length - 1]?._id === id) return prev;
      return [...prev.filter(t => t._id !== id), target];
    });
  };
  const closeSideThread = (id: string) => setSideThreads(prev => prev.filter(t => t._id !== id));
  const [selectionAsk, setSelectionAsk] = useState<{ message: RoomMessage; excerpt: string; x: number; y: number } | null>(null);
  useEffect(() => { setSideThreads([]); setSelectionAsk(null); }, [roomId]);
  useEffect(() => {
    const updateSelectionAsk = (e?: Event) => {
      if (e?.target instanceof Element && e.target.closest('.side-thread-sel-pill')) return;
      window.requestAnimationFrame(() => {
        const sel = window.getSelection();
        const text = sel ? extractSelectionText(sel) : '';
        if (!sel || text.length < 1 || sel.rangeCount === 0) { setSelectionAsk(null); return; }
        const range = sel.getRangeAt(0);
        const candidates = [sel.anchorNode, sel.focusNode, range.commonAncestorContainer]
          .map(n => (n instanceof HTMLElement ? n : n?.parentElement))
          .filter((el): el is HTMLElement => Boolean(el));
        const lineEl = candidates.map(el => el.closest('[data-message-id]') as HTMLElement | null).find(Boolean) ?? null;
        const bubbleEl = candidates.map(el => el.closest('.room-bubble')).find(Boolean) ?? null;
        if (!lineEl || !bubbleEl) { setSelectionAsk(null); return; }
        const mid = lineEl.getAttribute('data-message-id');
        const msg = messages.find(m => m.id === mid && m.author !== 'user' && m.status !== 'speaking');
        if (!msg) { setSelectionAsk(null); return; }
        const rect = range.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) { setSelectionAsk(null); return; }
        const rects = range.getClientRects();
        const endRect = rects.length ? rects[rects.length - 1] : rect;
        const preferBelow = endRect.bottom + 36 <= window.innerHeight;
        setSelectionAsk({
          message: msg,
          excerpt: text.slice(0, 400),
          x: Math.min(window.innerWidth - 40, Math.max(12, endRect.right - 14)),
          y: preferBelow ? endRect.bottom + 6 : Math.max(12, rect.top - 34),
        });
      });
    };
    document.addEventListener('mouseup', updateSelectionAsk);
    document.addEventListener('keyup', updateSelectionAsk);
    return () => {
      document.removeEventListener('mouseup', updateSelectionAsk);
      document.removeEventListener('keyup', updateSelectionAsk);
    };
  }, [messages]);
  const [msgGitChanges, setMsgGitChanges] = useState<Map<string, { target: string; detail: string; added: number; deleted: number; created?: boolean }[]>>(() => {
    try {
      const raw = localStorage.getItem('fountain.msgGitChanges');
      if (raw) {
        const parsed = (JSON.parse(raw) as [string, { target: string; detail: string; added: number; deleted: number; created?: boolean }[]][])
          .filter(([, list]) => Array.isArray(list) && list.length > 0 && list.length <= 120);
        return new Map(parsed);
      }
    } catch {}
    return new Map();
  });
  const gitBeforeRef = useRef<Map<string, Map<string, { added: number; deleted: number; mtimeMs?: number; size?: number; lines?: number }> | 'loading'>>(new Map());
  const lastUserNotebookSaveRef = useRef(0);
  useEffect(() => {
    const mark = () => { lastUserNotebookSaveRef.current = Date.now(); };
    window.addEventListener('fountain:notebook-saved', mark);
    return () => window.removeEventListener('fountain:notebook-saved', mark);
  }, []);
  const gitProjectId = roomId.startsWith('project:') ? roomId.slice(8) : undefined;
  useEffect(() => {
    if (!gitProjectId) return;
    const speakingIds = messages.filter(m => m.status === 'speaking' && m.author !== 'user').map(m => m.id);
    const newlyStarted = speakingIds.filter(id => !gitBeforeRef.current.has(id));
    if (newlyStarted.length > 0) {
      for (const id of newlyStarted) gitBeforeRef.current.set(id, 'loading');
      void rawInvoke<{ isRepo: boolean; files?: { path: string; added?: number; deleted?: number }[]; fsSnapshot?: { path: string; mtimeMs: number; size: number; lines?: number }[] }>('project.git.status', { projectId: gitProjectId }, undefined, { background: true })
        .then(res => {
          if (!res) return;
          const snap = new Map<string, { added: number; deleted: number; mtimeMs?: number; size?: number; lines?: number }>();
          if (res.isRepo) {
            for (const f of res.files ?? []) snap.set(f.path, { added: f.added ?? 0, deleted: f.deleted ?? 0 });
          } else {
            for (const f of res.fsSnapshot ?? []) snap.set(f.path, { added: 0, deleted: 0, mtimeMs: f.mtimeMs, size: f.size, lines: f.lines });
          }
          for (const id of newlyStarted) {
            if (gitBeforeRef.current.get(id) === 'loading') gitBeforeRef.current.set(id, new Map(snap));
          }
        })
        .catch(() => {});
    }
    const finishedIds = [...gitBeforeRef.current.keys()].filter(id => !speakingIds.includes(id));
    if (finishedIds.length > 0) {
      const baselines = new Map<string, Map<string, { added: number; deleted: number; mtimeMs?: number; size?: number; lines?: number }>>();
      for (const id of finishedIds) {
        const snap = gitBeforeRef.current.get(id);
        gitBeforeRef.current.delete(id);
        if (snap && snap !== 'loading') baselines.set(id, snap);
      }
      if (baselines.size === 0) return;
      void rawInvoke<{ isRepo: boolean; files?: { path: string; added?: number; deleted?: number }[]; fsSnapshot?: { path: string; mtimeMs: number; size: number; lines?: number }[] }>('project.git.status', { projectId: gitProjectId }, undefined, { background: true })
        .then(res => {
          if (!res) return;
          setMsgGitChanges(prev => {
            const next = new Map(prev);
            for (const [id, before] of baselines.entries()) {
              const changed: { target: string; detail: string; added: number; deleted: number; created?: boolean }[] = [];
              if (res.isRepo) {
                for (const f of res.files ?? []) {
                  const a = f.added ?? 0;
                  const d = f.deleted ?? 0;
                  const b = before.get(f.path);
                  if (!b || a !== b.added || d !== b.deleted) {
                    changed.push({
                      target: f.path.replace(/\\/g, '/').split('/').filter(Boolean).pop() || f.path,
                      detail: f.path,
                      added: b ? Math.max(0, a - b.added) : a,
                      deleted: b ? Math.max(0, d - b.deleted) : d,
                      created: !b,
                    });
                  }
                }
              } else {
                for (const f of res.fsSnapshot ?? []) {
                  const b = before.get(f.path);
                  if (!b || f.mtimeMs !== b.mtimeMs || f.size !== b.size) {
                    const delta = !b
                      ? (f.lines ?? 0)
                      : (f.lines !== undefined && b.lines !== undefined ? f.lines - b.lines : 0);
                    changed.push({
                      target: f.path.replace(/\\/g, '/').split('/').filter(Boolean).pop() || f.path,
                      detail: f.path,
                      added: delta > 0 ? delta : 0,
                      deleted: delta < 0 ? -delta : 0,
                      created: !b,
                    });
                  }
                }
              }
              const recentUserNotebook = Date.now() - lastUserNotebookSaveRef.current < 90_000;
              const aiEditedNotebook = (runTraces.get(id) ?? []).some(s => s.kind === 'edit' && /NOTEBOOK\.md$/i.test(s.detail || s.target));
              const filtered = recentUserNotebook && !aiEditedNotebook ? changed.filter(c => !/NOTEBOOK\.md$/i.test(c.detail || c.target)) : changed;
              if (filtered.length > 0 && filtered.length <= 120) next.set(id, filtered);
            }
            try {
              const entries = [...next.entries()].slice(-200);
              localStorage.setItem('fountain.msgGitChanges', JSON.stringify(entries));
            } catch {}
            return next;
          });
        })
        .catch(() => {});
    }
  }, [gitProjectId, messages, rawInvoke]);
  const [speakingNow, setSpeakingNow] = useState(Date.now);
  useEffect(() => {
    if (!hasSpeaking) return;
    setSpeakingNow(Date.now());
    const timer = window.setInterval(() => setSpeakingNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasSpeaking]);
  const formatSeconds = (sec: number) => sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
  const elapsedSec = (at?: string) => {
    const start = at ? Date.parse(at) : NaN;
    return Number.isFinite(start) ? Math.max(0, Math.floor((speakingNow - start) / 1000)) : 0;
  };
  const lastLength = [...live.values()].join('').length + [...liveActivity.values()].map(a => a.reasoning.length + a.steps.length + a.plan.length).reduce((a, b) => a + b, 0) + messages.length;
  useEffect(() => {
    const node = list.current; if (!node) return;
    const toBottom = () => { if (pinned.current) node.scrollTop = node.scrollHeight; };
    const observer = new ResizeObserver(toBottom);
    observer.observe(node);
    for (const child of Array.from(node.children)) observer.observe(child);
    toBottom(); return () => observer.disconnect();
  }, [lastLength, selectedId, dividerAt]);
  // Only a real topic change re-reads the position; a repeated mount must not pick up what this view just stored.
  const shownThread = useRef(currentId);
  useEffect(() => {
    if (shownThread.current === currentId) return;
    shownThread.current = currentId; newest.current = undefined; jumped.current = false; setUnseen(0); setDividerAt(readSeen());
  }, [currentId]);
  useEffect(() => {
    if (archived || !messages.length) return;
    const latest = messages.reduce((top, message) => message.at > top ? message.at : top, ''), before = newest.current;
    if (!before || latest > before) newest.current = latest;
    const node = list.current;
    const nearBottom = !node || (node.scrollHeight - node.scrollTop - node.clientHeight < 140);
    if (nearBottom) {
      pinned.current = true;
      setUnseen(0);
    }
    if (before && !pinned.current) {
      const arrived = messages.filter(message => message.at > before && message.author !== 'user' && !message.discussionControl).length;
      if (arrived) setUnseen(count => count + arrived);
    }
    if (pinned.current) markSeen();
  }, [archived, messages]);
  const dividerIndex = !archived && dividerAt ? messages.findIndex(message => message.at > dividerAt && message.author !== 'user' && !message.discussionControl) : -1;
  // Opening the room with unread messages starts at the divider rather than the bottom.
  useLayoutEffect(() => {
    const node = list.current, divider = node?.querySelector<HTMLElement>('.room-new-divider');
    if (personal || jumped.current || !node || !divider) return;
    jumped.current = true;
    if (node.scrollHeight > node.clientHeight) { pinned.current = false; node.scrollTop += divider.getBoundingClientRect().top - node.getBoundingClientRect().top - 12; }
  }, [dividerIndex]);
  function jumpToLatest() {
    const node = list.current; if (!node) return;
    pinned.current = true; node.scrollTop = node.scrollHeight; setUnseen(0); markSeen();acknowledge();
  }
  // Opening a pending item: switch to its topic, then bring the message into view once it is loaded.
  const focusing = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!focus) return;
    setArchiveId(focus.threadId && focus.threadId !== currentId && threads.some(item => item.id === focus.threadId) ? focus.threadId : undefined);
    focusing.current = focus.messageId;
  }, [focus?.nonce]);
  useLayoutEffect(() => {
    const id = focusing.current, node = list.current; if (!id || !node) return;
    const target = node.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`); if (!target) return;
    focusing.current = undefined; pinned.current = false; jumped.current = true;
    target.scrollIntoView({ block: 'center' }); target.classList.remove('focus-flash'); void target.offsetWidth; target.classList.add('focus-flash');
  }, [messages, focus?.nonce]);
  const [midTurnTargetId, setMidTurnTargetId] = useState<string | undefined>();
  const [expandedParallel, setExpandedParallel] = useState<Record<string, string | null>>({});
  const speaking = state.active ? team.get(state.speaking) : undefined;
  const activeSpeakers = useMemo(() => {
    if (!state.active || state.compressing || state.generatingImage) return [];
    const ids = state.speakingIds?.length ? state.speakingIds : (state.speaking ? [state.speaking] : []);
    return ids.map(id => team.get(id)).filter((m): m is NonNullable<typeof m> => Boolean(m));
  }, [state.active, state.compressing, state.generatingImage, state.speakingIds, state.speaking, team]);
  const compressing = state.compressing ? team.get(state.compressing) : undefined;
  const activeSpeaker = state.active && !compressing && !state.generatingImage
    ? ((midTurnTargetId ? activeSpeakers.find(m => m.id === midTurnTargetId) : undefined) ?? activeSpeakers[0] ?? speaking ?? (personal ? team.get(personal.memberId) : undefined))
    : undefined;
  const replyTargetAuthor = replyTo ? messages.find(m => m.id === replyTo)?.author : undefined;
  const targetsOtherMember =
    (named.ids.length > 0 && !(named.ids.length === 1 && named.ids[0] === activeSpeaker?.id)) ||
    (!named.ids.length && Boolean(replyTargetAuthor && team.get(replyTargetAuthor) && replyTargetAuthor !== activeSpeaker?.id));
  const midTurnMode = Boolean(activeSpeaker && !targetsOtherMember && !archived && !historyOnly && !ownerQuestions.length && !discussion?.interruption);
  const pendingFollowUps = state.pendingFollowUps ?? [];
  const current = threads.find(item => item.id === currentId) ?? { id: currentId, title: '当前话题', createdAt: '' };

  function toggle(id: string) { setInvited(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]); }
  function updateMention(value: string, caret: number) {
    const prefix = value.slice(0, caret), start = Math.max(prefix.lastIndexOf('@'), prefix.lastIndexOf('＠'));
    const query = prefix.slice(start + 1);
    setMention(start >= 0 && query.length <= 40 && !/[\n@＠，。！？,:;：；!?()[\]{}]/.test(query) ? { start, end: caret, query } : null);
    setMentionIndex(0);
  }
  function chooseMention(member: TeamMember) {
    if (!mention) return;
    const value = `${draft.slice(0, mention.start)}@${member.name} ${draft.slice(mention.end)}`;
    const caret = mention.start + member.name.length + 2;
    setDraft(value); setMention(null);
    requestAnimationFrame(() => { textarea.current?.focus(); textarea.current?.setSelectionRange(caret, caret); });
  }
  async function sendMidTurn(midMode: 'queue' | 'immediate', text = draft) {
    const body = text.trim();
    if ((!body && !attach.items.length) || sending || busy || compressing || !activeSpeaker || archived || historyOnly || personalLoading || noTopic) return;
    const sentVersion = composer.version, submitted = { ...composer.value, text };
    setSending(true); pinned.current = true; setDividerAt(undefined);
    try {
      await invoke('room.midTurn', {
        mode: midMode,
        memberId: activeSpeaker.id,
        text: body,
        replyTo,
        ...(attach.items.length ? { attachments: attach.items } : {}),
      }, midMode === 'queue' ? `已排队，等 ${activeSpeaker.name} 说完后自动发送。` : undefined);
      composer.sent(submitted, sentVersion);
      setMention(null);
    } catch {} finally { setSending(false); }
  }
  async function promoteFollowUp(id: string) {
    if (sending || busy) return;
    setSending(true);
    try { await invoke('room.midTurn.promote', { id }); } catch {} finally { setSending(false); }
  }
  async function cancelFollowUp(id: string) {
    if (sending || busy) return;
    try { await invoke('room.midTurn.cancel', { id }); } catch {}
  }
  async function send(text = draft) {
    const body = text.trim();
    if(ownerQuestions.length||discussion?.interruption)return;
    const sentVersion=composer.version,submitted={...composer.value,text};
    const slashSwarm = !personal ? /^\/swarm(?:\s+([\s\S]*))?$/i.exec(body) : null;
    if (!personal && (swarmMode || slashSwarm)) {
      const goal = (slashSwarm ? (slashSwarm[1] ?? '') : body).trim();
      if (!goal) {
        setSwarmMode(true);
        setDraft('');
        requestAnimationFrame(() => textarea.current?.focus());
        return;
      }
      if (sending || busy || compressing || state.active || archived || historyOnly || personalLoading || noTopic) return;
      setSending(true); pinned.current = true; setDividerAt(undefined);
      try {
        await invoke('room.swarm.start', {
          goal,
          memberIds: usable.map(member => member.id),
          ...(attach.items.length ? { attachments: attach.items } : {}),
        });
        composer.sent(submitted, sentVersion);
        setMention(null);
        setSwarmMode(false);
        setDismissedSwarmId('');
      } catch {} finally { setSending(false); }
      return;
    }
    if (workRequestMode) {
      if (workRequestBlock || !mentionedWorker || !project?.onTaskRequest || workIntent === 'ask' || sending || busy || archived || historyOnly || !snapshot.backendReady) return;
      const marker = '@' + mentionedWorker.name.toLowerCase();
      const offset = body.replaceAll('＠', '@').toLowerCase().indexOf(marker);
      const goal = (offset < 0 ? body : body.slice(0, offset) + body.slice(offset + marker.length)).trim();
      if (!goal) return;
      setSending(true);
      try {
        if (await project.onTaskRequest(mentionedWorker.id, goal, workIntent)) {
          composer.sent(submitted,sentVersion);
          setMention(null);
        }
      } finally { setSending(false); }
      return;
    }
    if (midTurnMode) return sendMidTurn('queue', text);
    if ((!body && !attach.items.length) || sending || busy || compressing || (state.active && state.mode !== 'discuss') || archived || historyOnly || personalLoading || noTopic) return;
    setSending(true); pinned.current = true; setDividerAt(undefined);
    try { await invoke('room.send', { text: body, memberIds: usable.map(member => member.id), mode: 'discuss', style, maxMinutes: 0, handRaise: mode === 'meeting' && handRaise,hostPick, replyTo, ...(attach.items.length ? { attachments: attach.items } : {}) }); composer.sent(submitted,sentVersion); setMention(null); } catch {} finally { setSending(false); }
  }
  async function resumeDiscussion() {
    const acknowledgeUnknown = Boolean(discussion?.unknownRunId || discussion?.unknownRunIds?.length);

    try { await invoke('room.resume', { acknowledgeUnknown, maxMinutes: 0, handRaise: mode === 'meeting' && handRaise,hostPick }); } catch {}
  }
  async function chooseHand(choice:'member'|'auto'|'skip',memberId?:string){
    if(busy||!discussion?.handRound||!(discussion.phase==='awaiting-host'||discussion.phase==='raising'&&discussion.hostPick&&discussion.handRound.status==='collecting'))return;
    setBusy(true);try{await invoke('room.host',{discussionId:discussion.id,revision:discussion.revision,handRoundId:discussion.handRound.id,choice,memberId});}catch{}finally{setBusy(false);}
  }
  async function endDiscussion() {
    if(!discussion||busy)return;
    const acknowledgeUnknown=Boolean(discussion.unknownRunId||discussion.unknownRunIds?.length);

    setBusy(true);
    try{await invoke('room.end',{discussionId:discussion.id,acknowledgeUnknown},'本次讨论已由你结束。');}catch{}finally{setBusy(false);}
  }
  const afterTopicChange = () => { setReloads(n => n + 1); ++request.current; loadingRef.current = false; setLoading(false); setHistory(null); setArchiveId(undefined); setMention(null); pinned.current = true; };
  async function manage(action: 'clear' | 'delete') {
    const question = action === 'delete' ? `删除归档话题「${thread?.title}」？这段记录将永久删除，当前话题不受影响。`
      : '清空当前话题？消息会删除，成员也会忘掉本话题。归档记录和项目会话保留。';
    if (!window.confirm(question)) return;
    setBusy(true);
    try { await invoke(`room.${action}`, action === 'delete' ? { threadId: selectedId } : undefined, action === 'delete' ? '归档话题已删除。' : '当前话题已清空。'); if(action==='clear')composer.clear(); afterTopicChange(); } catch {} finally { setBusy(false); }
  }
  async function compressCurrent() {
    if (!summarizer.member || !window.confirm(`让 ${summarizer.member.name} 把当前话题压缩成摘要？之后成员从摘要继续，消息仍然保留。这会使用一次成员额度。`)) return;
    setBusy(true);
    try { await invoke('room.compress', { threadId: currentId, memberId: summarizer.member.id }, '已压缩，成员接下来从摘要继续。'); pinned.current = true; } catch {} finally { setBusy(false); }
  }
  async function uninherit() {
    if (!thread?.inherited || !window.confirm(`不再延续「${thread.inherited.title}」？成员会只从本话题自己的内容继续，原来的话题记录不受影响。`)) return;
    setBusy(true);
    try { await invoke('room.uninherit', { threadId: thread.id }, '已不再延续之前的话题。'); } catch {} finally { setBusy(false); }
  }
  async function exportTopic(threadId = selectedId) {
    setBusy(true);
    try {
      const result = await invoke<{ title: string; content: string }>('room.export', { threadId });
      await invoke('file.save', { name: `FountAIn ${personal?personal.kind==='desk'?'工位':'汇报':'聊天室'} - ${result.title}.md`, content: result.content });
    } catch {} finally { setBusy(false); }
  }
  const name = (message: RoomMessage) => message.authorName ?? (message.author === 'user' ? profile.name || '你' : team.get(message.author)?.name ?? '成员');
  const quoteOptions=questionDialog&&!questionDialog.questionId ?
    [...new Map([...(questionDialog.quote?[questionDialog.quote]:[]),...messages.filter(message=>
      !message.discussionControl&&!message.contextOnly&&!message.system&&(message.author==='user'||message.status==='done')&&message.text.trim()).slice(-24).reverse()]
      .map(message=>[message.id,message])).values()] : [];
  const authorName = (author: string) => author === 'user' ? profile.name || '你' : team.get(author)?.name ?? '成员';
  // Less frequent message actions live in one menu, opened from "…" or by right-clicking the message.
  async function recallMessage(message: RoomMessage, edit: boolean) {
    if (!snapshot.backendReady || historyOnly || archived || personal) return;
    try {
      await invoke('room.recall', { messageId: message.id }, edit ? '已撤回，内容已放回输入框。' : '消息已撤回。');
      if (edit) {
        composer.update(previous => ({
          ...previous,
          text: message.text || previous.text,
          attachments: message.attachments?.length ? message.attachments : previous.attachments,
        }));
        requestAnimationFrame(() => textarea.current?.focus());
      }
    } catch {}
  }
  function quickMention(targetName: string) {
    if (archived || personal || !targetName) return;
    const tag = `@${targetName} `;
    composer.update(previous => {
      const already = previous.text.includes(`@${targetName}`) || previous.text.includes(`＠${targetName}`);
      if (already) return previous;
      const prefix = previous.text && !/\s$/.test(previous.text) ? `${previous.text} ` : previous.text;
      return { ...previous, text: `${prefix}${tag}` };
    });
    requestAnimationFrame(() => {
      const el = textarea.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }
  function replyToMessage(message: RoomMessage) {
    const targetName = name(message);
    const mentionPrefix = !personal && message.author !== 'user' ? `@${targetName} ` : '';
    composer.update(previous => {
      const hasMention = mentionPrefix && (previous.text.includes(`@${targetName}`) || previous.text.includes(`＠${targetName}`));
      return {
        ...previous,
        replyTo: message.id,
        text: mentionPrefix && !hasMention ? `${mentionPrefix}${previous.text}` : previous.text,
      };
    });
    requestAnimationFrame(() => {
      const el = textarea.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }
  function messageMenu(message: RoomMessage, _canReply: boolean): MenuItem[] {
    const text = message.text;
    const canRecall = message.author === 'user' && !message.system && !historyOnly && !archived && !personal && snapshot.backendReady;
    const canSideThread = message.author !== 'user' && !archived && message.status !== 'speaking';
    return [
      ...(canSideThread ? [{ label: '分支追问', icon: <MessageSquarePlus size={14} />, onSelect: () => openSideThread({ message }) }] : []),
      ...(message.author === 'user' ? [{ label: '复制文字', icon: <Copy size={14} />, disabled: !text, onSelect: () => { void copyText(text); } }] : []),
      ...(canRecall ? [
        { label: '撤回并重新编辑', icon: <Pencil size={14} />, onSelect: () => void recallMessage(message, true) },
        { label: '撤回消息', icon: <RotateCcw size={14} />, onSelect: () => void recallMessage(message, false) },
      ] : []),
    ];
  }
  const openMessageMenu = (event: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, items: MenuItem[]) => { event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, items }); };
  const moreButton = (message: RoomMessage, canReply: boolean) => <button type="button" className="icon-button room-more-button" aria-label={`${name(message)} 的消息操作`} title="更多操作" onClick={event => openMessageMenu(event, messageMenu(message, canReply))}><MoreHorizontal size={14} /></button>;
  async function react(message: RoomMessage, emoji: string) { try { await invoke('room.react', { messageId: message.id, emoji }); } catch {} }

  const autoCompressOn = snapshot.settings.autoCompressContext !== false;
  const autoCompressAvailable = !personal && !surface && (global || roomId.startsWith('project:'));
  const autoCompressName = team.get(snapshot.settings.autoCompressMemberId)?.name;
  const autoCompressLabel = '自动压缩设置 · ' + (autoCompressOn ? autoCompressName ?? (snapshot.settings.autoCompressMemberId ? '管理员不可用' : '自动选人') : '已关闭');
  const [autoCompressDialog,setAutoCompressDialog]=useState<{enabled:boolean;memberId:string}>();
  const [savingAutoCompress,setSavingAutoCompress]=useState(false);
  const [autoCompressError,setAutoCompressError]=useState('');
  function openAutoCompress() {
    setAutoCompressError('');
    setAutoCompressDialog({enabled:autoCompressOn,memberId:snapshot.settings.autoCompressMemberId??''});
  }
  async function saveAutoCompress() {
    if(!autoCompressDialog)return;
    setSavingAutoCompress(true);setAutoCompressError('');
    try {
      await invoke('room.autoCompress',{enabled:autoCompressDialog.enabled,memberId:autoCompressDialog.memberId||null},'自动压缩设置已保存。');
      setAutoCompressDialog(undefined);
    }catch(error){setAutoCompressError((error as Error).message);}
    finally{setSavingAutoCompress(false);}
  }
  const recordItems: MenuItem[] = [
    ...(messages.length > 0 ? [{ label: '压缩上下文', icon: <Sparkles size={14} />, disabled: busy || state.active || Boolean(compressing) || !summarizer.member || !snapshot.backendReady || Boolean(surface?.readOnly), onSelect: () => void compressCurrent() }] : []),
    ...(autoCompressAvailable ? [{ label: autoCompressLabel, icon: <Sparkles size={14} />, disabled: !snapshot.backendReady, onSelect: openAutoCompress }] : []),
    { label: '导出会议记录', icon: <Download size={14} />, disabled: busy || state.active || !messages.length || !snapshot.backendReady, onSelect: () => void exportTopic() },
    ...(surface ? [] : ['separator' as const, { label: '清空会议记录', icon: <Eraser size={14} />, danger: true, disabled: busy || state.active || !messages.length || !snapshot.backendReady, onSelect: () => void manage('clear') }]),
  ];
  if (surface?.recordActions) surface.recordActions.current = recordItems;
  const Root = project || personal ? 'section' : 'main';
  async function selectTopic(id:string){if(personal||global){if(busy||id===currentId)return;setBusy(true);try{await invoke('room.select',{threadId:id});afterTopicChange();}catch{}finally{setBusy(false);}}else setArchiveId(id===currentId?undefined:id);}
  const stageCast = useMemo<TeamMember[]>(() => {
    if (personal) { const target = team.get(personal.memberId); return target ? [target] : []; }
    const ids = invited.length ? invited : team.members.map(member => member.id);
    const listMembers = ids.map(id => team.get(id)).filter((member): member is TeamMember => Boolean(member));
    return listMembers.length ? listMembers : team.members;
  }, [personal?.memberId, invited, team]);
  const lastAiSpeakerId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; --i) {
      const m = messages[i];
      if (!m.system && !m.contextOnly && !m.discussionControl && m.author !== 'user' && m.author !== 'system') return m.author;
    }
    return undefined;
  }, [messages]);
  const spotlight: TeamMember | undefined = useMemo(() => {
    if (personal) return stageCast[0];
    if (speaking) return speaking;
    if (focusedMemberId) { const chosen = stageCast.find(member => member.id === focusedMemberId); if (chosen) return chosen; }
    if (lastAiSpeakerId) { const recent = stageCast.find(member => member.id === lastAiSpeakerId) ?? team.get(lastAiSpeakerId); if (recent) return recent; }
    return stageCast[0];
  }, [personal, stageCast, speaking, focusedMemberId, lastAiSpeakerId, team]);
  const presenceModels = useMemo(() => {
    const map: Record<string, { short: string; full: string }> = {};
    const costLabels: Record<string, string> = { normal: '全勤', economy: '智能省流', on_demand: '按需' };
    const isMeetingNow = state.active && discussion ? discussion.style !== 'chat' : mode === 'meeting';
    const tier = classifyCostTier({ isCasualRoom: true, isMeeting: isMeetingNow });
    const shorten = (model: string) => {
      const m = model.toLowerCase();
      if (m.includes('fable')) return 'fable';
      if (m.includes('opus')) return 'opus';
      if (m.includes('sonnet')) return 'sonnet';
      if (m.includes('haiku')) return 'haiku';
      if (m.includes('astra')) return 'astra';
      if (m.includes('sol')) return 'sol';
      if (m.includes('terra')) return 'terra';
      if (m.includes('luna')) return 'luna';
      if (m.includes('carbon')) return 'carbon';
      if (m.includes('hydrogen')) return 'hydrogen';
      if (m.includes('argon')) return 'argon';
      if (m.includes('neon')) return 'neon';
      if (m.includes('v4-pro')) return 'v4-pro';
      if (m.includes('flash')) return 'flash';
      return model.length > 14 ? model.slice(0, 14) : model;
    };
    const project = snapshot.projects.find(item => item.id === gitProjectId);
    const sessions = new Map(snapshot.sessions.map(session => [session.id, session]));
    for (const member of team.members) {
      const profile = snapshot.members.find(m => m.id === member.id);
      const info = snapshot.providers.find(p => p.id === member.executor);
      const isSpeaking = state.active && (state.speaking === member.id || Boolean(state.speakingIds?.includes(member.id)));
      let model: string | undefined;
      let effort: string | undefined;
      let historical = false;
      if (isSpeaking) {
        for (let i = messages.length - 1; i >= 0; i--) {
          const msg = messages[i];
          if (msg.author === member.id && msg.runId) {
            const run = snapshot.runs.find(r => r.id === msg.runId);
            const cfg = run?.effectiveConfig ?? run?.requestedConfig;
            if (cfg?.model) { model = cfg.model; effort = cfg.effort; break; }
          }
        }
      }
      if (!model) {
        const baseCfg = {
          model: profile?.model || snapshot.settings.models?.[member.executor] || info?.model,
          effort: profile?.effort || snapshot.settings.efforts?.[member.executor],
          modelSource: (profile?.model ? 'member' : 'default') as 'member' | 'default',
          effortSource: 'default' as const,
          capturedAt: '',
        };
        const configured = profile ? requestedConfig(project ?? {}, profile, snapshot.settings, undefined, snapshot.executors?.find(item => item.id === member.executor)) : baseCfg;
        const routed = applyCostModeToConfig({ ...configured, model: configured.model ?? info?.model }, {
          executor: member.executor,
          costMode: profile?.costMode,
          economyModel: profile?.economyModel,
          engineeringModel: profile?.engineeringModel,
        }, tier);
        model = routed.model;
        effort = routed.effort;
      }
      if (!model) {
        const candidates = snapshot.runs.filter(run =>
          (sessions.get(run.sessionId)?.memberId === member.id ||
            (!sessions.get(run.sessionId)?.memberId && run.provider === member.executor &&
              team.members.filter(item => item.executor === member.executor).length === 1)) &&
          run.effectiveConfig?.modelStatus === 'reported' && run.effectiveConfig.model);
        candidates.sort((a, b) => Number(b.projectId === gitProjectId) - Number(a.projectId === gitProjectId) || b.updatedAt.localeCompare(a.updatedAt));
        model = candidates[0]?.effectiveConfig?.model;
        effort = candidates[0]?.effectiveConfig?.effort;
        historical = Boolean(model);
      }
      if (model) {
        const modeTag = costLabels[profile?.costMode ?? 'normal'] ?? '全勤';
        const isClaudeRouted = member.executor === 'claude' && Boolean(claudeRoutes?.enabled);
        const isDailyLane = global || !isMeetingNow;
        const laneTag = isClaudeRouted ? (isDailyLane ? (claudeRoutes!.daily || '日常') : (claudeRoutes!.work || '工作')) : undefined;
        const displayModel = isClaudeRouted && isDailyLane && claudeRoutes!.dailyModel && claudeRoutes!.dailyModel !== 'inherit' ? claudeRoutes!.dailyModel : model;
        map[member.id] = {
          short: laneTag ? `${shorten(displayModel)} · ${laneTag}` : shorten(displayModel),
          full: `${modeTag} · ${historical ? '最近实报 ' : ''}${displayModel}${effort ? ` · ${effort}` : ''}${laneTag ? ` · ${laneTag}渠道` : ''}`,
        };
      }
    }
    return map;
  }, [team.members, snapshot.members, snapshot.providers, snapshot.settings, snapshot.executors, snapshot.projects, snapshot.sessions, snapshot.runs, gitProjectId, messages, state.active, state.speaking, state.speakingIds, discussion?.style, mode, global, claudeRoutes]);
  const showStage = stageOn && Boolean(spotlight);
  const handleRoomDragOver = (event: React.DragEvent) => {
    if (Array.from(event.dataTransfer?.types ?? []).includes('application/x-fountain-project-file')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      return;
    }
    attach.dropTarget.onDragOver(event);
  };
  const handleRoomDrop = (event: React.DragEvent) => {
    const projectFile = event.dataTransfer?.getData('application/x-fountain-project-file');
    if (projectFile) {
      event.preventDefault();
      event.stopPropagation();
      const token = `@${projectFile} `;
      setDraft(draft && !/\s$/.test(draft) ? `${draft} ${token}` : `${draft}${token}`);
      window.requestAnimationFrame(() => textarea.current?.focus());
      return;
    }
    attach.dropTarget.onDrop(event);
  };
  return <Root className={`room ${project ? 'room-embedded' : ''} ${personal ? 'personal-room' : ''} ${showStage ? 'has-stage' : ''}`} aria-label={personal?personal.kind==='desk'?'工位聊天':'汇报对话':project ? '会议聊天' : undefined} onDragEnter={attach.dropTarget.onDragEnter} onDragLeave={attach.dropTarget.onDragLeave} onDragOver={handleRoomDragOver} onDrop={handleRoomDrop}>
    {(!project && (!personal || personal.kind === 'desk')) && <RoomBackdrop />}
    <div className="room-top">
    {project ? (surface?.recordActions || !(surface?.title || surface?.hint)) ? null : <div className="room-tool-row">
      <div className="room-tool-left" style={{ flex: '1 1 auto', minWidth: 0, marginRight: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
        {(surface?.title || surface?.hint) && <span className="room-tool-title">{surface?.title??''}{surface?.hint&&<small>{surface.hint}</small>}</span>}
        {thread?.summary && <div className="topic-bar-summary" style={{ flex: '1 1 auto', minWidth: 0 }}><SummaryNote thread={thread} /></div>}
      </div>
    </div> : <>
    <header className="room-head">
      <span className="room-icon"><MessagesSquare size={20} /></span>
      <div className="room-title"><h1 title={personal?.hint??'闲聊时自由接话，开会时轮流发言，随时都可以插话。'}>{personal?.title??'茶歇室'}</h1></div>
      <div className="room-actions">
        {personal?.headerActions}
        <button type="button" className={`button small secondary ${stageOn ? 'pressed' : ''}`} aria-pressed={stageOn} title={stageOn ? '收起角色立绘' : '显示角色立绘'} onClick={toggleStage}><Sparkles size={14} />{stageOn ? '隐藏立绘' : '显示立绘'}</button>
        {split && <button type="button" className={`button small secondary ${split.active ? 'pressed' : ''}`} aria-pressed={split.active} title={split.active ? '回到单独的聊天室' : '聊天室和当前项目会话左右并排'} onClick={split.toggle}><Columns2 size={14} />{split.active ? '取消并排' : '并排显示'}</button>}
        {personal?.kind==='report'&&<button type="button" className="icon-button" title="导出完整话题" aria-label="导出当前话题" disabled={busy || state.active || !messages.length || !snapshot.backendReady} onClick={() => void exportTopic()}><Download size={16} /></button>}
      </div>
    </header>
    {personal?.kind==='report'&&personal.subbar&&<div className="room-topic-bar">{personal.subbar}</div>}
    {topicEdit && <Modal title="编辑话题名称" onClose={() => { if (!topicSaving) setTopicEdit(null); }}>
      <form onSubmit={event => { event.preventDefault(); void saveTopicTitle(); }}>
        <div className="modal-body">
          <label className="field">话题名称
            <input autoFocus aria-label="话题名称" value={topicEdit.title} maxLength={64} disabled={topicSaving}
              onChange={event => setTopicEdit({ ...topicEdit, title: event.target.value })} />
          </label>
        </div>
        <div className="modal-footer">
          <button type="button" className="button secondary" disabled={topicSaving} onClick={() => setTopicEdit(null)}>取消</button>
          <button type="submit" className="button primary" disabled={topicSaving || !topicEdit.title.trim()}>{topicSaving ? '保存中…' : '保存'}</button>
        </div>
      </form>
    </Modal>}
    {personal?.kind!=='report'&&<div className="room-topic-bar"><label className="topic-picker"><select aria-label="话题记录" value={selectedId} disabled={busy||noTopic||Boolean((personal||global)&&state.active)} onChange={event => void selectTopic(event.target.value)}>{noTopic&&<option value="">当前文件夹暂无话题</option>}{threads.map(item => <option key={item.id} value={item.id}>{item.id===currentId ? '当前 · ' : item.archivedAt ? '归档 · ' : ''}{item.title}</option>)}</select></label>
      {thread && <button type="button" className="icon-button topic-edit" aria-label="编辑话题名称" title="编辑话题名称" disabled={busy || !snapshot.backendReady} onClick={() => setTopicEdit({ id: thread.id, title: thread.title })}><Pencil size={14} /></button>}
      {archived ? <span className="topic-archived">历史记录 <button type="button" className="link-button" onClick={() => setArchiveId(undefined)}>回到当前话题</button><button type="button" className="link-button" disabled={busy || state.active || Boolean(compressing)} onClick={() => thread && void selectTopic(thread.id)}><FileStack size={12} />接着聊</button></span>
        : <button type="button" className="button small secondary" disabled={busy || state.active || Boolean(compressing) || !snapshot.backendReady} onClick={() => setNewTopic({})}><MessageSquarePlus size={14} />开新话题</button>}
      <button type="button" className={`icon-button topic-more ${panel ? 'pressed' : ''}`} aria-label="话题操作" aria-haspopup="menu" title="话题管理、压缩、导出和清空" onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); setMenu({ x: rect.left, y: rect.bottom + 6, items: [
        { label: panel ? '收起话题管理' : '话题管理', icon: <Layers size={14} />, onSelect: () => setPanel(value => !value) },
        ...(!archived && messages.length > 0 ? [{ label: '压缩上下文', icon: <Sparkles size={14} />, disabled: busy || state.active || Boolean(compressing) || !summarizer.member || !snapshot.backendReady || historyOnly, onSelect: () => void compressCurrent() }] : []),
        ...(!archived && !historyOnly && autoCompressAvailable ? [{ label: autoCompressLabel, icon: <Sparkles size={14} />, disabled: !snapshot.backendReady, onSelect: openAutoCompress }] : []),
        { label: personal ? '导出当前话题' : '导出聊天室', icon: <Download size={14} />, disabled: busy || state.active || !messages.length || !snapshot.backendReady, onSelect: () => void exportTopic() },
        'separator' as const,
        archived ? { label: '删除归档话题', icon: <Trash2 size={14} />, danger: true, disabled: busy || state.active, onSelect: () => void manage('delete') }
          : { label: '清空当前话题', icon: <Eraser size={14} />, danger: true, disabled: busy || state.active || !messages.length || !snapshot.backendReady, onSelect: () => void manage('clear') },
      ] }); }}><MoreHorizontal size={16} /></button>
      {thread && (thread.summary || thread.inherited) && <div className="topic-bar-summary"><SummaryNote thread={thread} /><span className="topic-bar-links">{thread.summary?.proposals?.length ? <button type="button" className="link-button topic-memory" title={`有 ${thread.summary.proposals.length} 条可写入记忆`} onClick={() => setProposing(true)}><BookmarkPlus size={12} />{thread.summary.proposals.length} 条记忆</button> : null}{thread.inherited && !archived && <button type="button" className="link-button topic-uninherit" disabled={busy || state.active || Boolean(compressing) || !snapshot.backendReady} title="不再延续之前的话题摘要" onClick={() => void uninherit()}><Unlink size={12} />断开</button>}{global&&thread.summary && <button type="button" className="link-button topic-handoff" title="把摘要交给项目" onClick={() => setHandoff({ threadId: thread.id, text: `请根据团队聊天室话题「${thread.title}」的讨论摘要完成任务。\n\n${thread.summary!.text}` })}><Briefcase size={12} />转交项目</button>}</span></div>}
    </div>}</>}
    {project && surface?.recordActions && thread?.summary && <div className="room-topic-bar"><div className="topic-bar-summary"><SummaryNote thread={thread} /></div></div>}
    {!archived && !personal && !surface?.readOnly && <RoomPresence discussion={discussion} state={state} invited={invited} ready={member => ready(member.executor)}
      locked={state.active} busy={busy || Boolean(compressing) || !snapshot.backendReady} modelLabels={presenceModels} onToggle={toggle}
      showNextStep={!surface} flowNextStep={Boolean(project?.flowNextStep)} onConfigure={project?.onConfigureMember}
      onRest={relayEnabled ? (memberId,resting)=>void invoke('room.member.rest',{memberId,resting}).catch(()=>{}) : undefined}
      onAnswer={openAnswer}
      onHost={id=>void chooseHand('member',id)} onMention={member => quickMention(member.name)}
      onPause={() => void invoke('room.pause').catch(() => {})} onResume={() => void resumeDiscussion()} onEnd={() => void endDiscussion()}
      extraActions={project && !surface?.recordActions ? <>
        {thread?.summary && !(surface?.title || surface?.hint) && <SummaryNote thread={thread} compact />}
        <button type="button" className={`button small quiet ${stageOn ? 'pressed' : ''}`} aria-pressed={stageOn} title={stageOn ? '收起角色立绘' : '显示角色立绘'} onClick={toggleStage}><Sparkles size={13} />立绘</button>
        <button type="button" className="icon-button topic-more" aria-label="会议记录操作" aria-haspopup="menu" title="压缩、导出和清空会议记录" onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); setMenu({ x: rect.left, y: rect.bottom + 6, items: recordItems }); }}><MoreHorizontal size={15} /></button>
      </> : undefined} />}
    {!archived && !personal && state.swarm && state.swarm.id !== dismissedSwarmId && (() => {
      const sw = state.swarm!;
      const liveSwarm = ['planning', 'running', 'synthesizing'].includes(sw.phase);
      const doneCount = sw.workers.filter(w => w.status === 'done').length;
      const phaseLabel = sw.phase === 'planning'
        ? `${sw.coordinatorName} 拆解中…`
        : sw.phase === 'running'
          ? `并行执行 ${doneCount}/${sw.workers.length}`
          : sw.phase === 'synthesizing'
            ? `${sw.coordinatorName} 汇总中…`
            : sw.phase === 'done'
              ? '已完成'
              : sw.phase === 'stopped'
                ? '已中止'
                : '执行失败';
      return <div className={`room-swarm-bar phase-${sw.phase}`} role="status" aria-label="Swarm 并行状态">
        <div className="room-swarm-head">
          <span className="room-swarm-title">🐝 Swarm</span>
          <span className={`room-swarm-phase ${liveSwarm ? 'live' : ''}`}>{liveSwarm && <LoaderCircle size={11} className="spin" />}{phaseLabel}</span>
          <span className="room-swarm-goal" title={sw.goal}>{sw.goal}</span>
          {liveSwarm
            ? <button type="button" className="button small quiet room-swarm-stop" onClick={() => void invoke('room.swarm.stop').catch(() => {})}><StopCircle size={12} />中止</button>
            : <button type="button" className="icon-button room-swarm-close" aria-label="关闭蜂群状态条" onClick={() => setDismissedSwarmId(sw.id)}>×</button>}
        </div>
        {sw.workers.length > 0 && <div className="room-swarm-workers">
          {sw.workers.map(w => {
            const m = team.get(w.memberId);
            return <span key={w.memberId} className={`room-swarm-worker status-${w.status}`} style={m?.color ? ({ '--worker-color': m.color } as Record<string, string>) : undefined} title={`${w.memberName}（${w.role}）：${w.task}`}>
              <i className="room-swarm-dot" aria-hidden="true" />
              <strong>{w.memberName}</strong>
              <em>{w.role}</em>
            </span>;
          })}
        </div>}
      </div>;
    })()}
    {!archived && !personal && !surface?.readOnly && meetingSuggestion && <section className="room-meeting-suggestion" aria-label="待审核的开会建议" aria-busy={reviewingMeeting}>
      <div className="room-meeting-suggestion-head"><strong>{meetingSuggestion.method === 'sdd' ? '建议走 SDD' : '建议开会'}</strong><span>{team.get(meetingSuggestion.memberId)?.name} · 等你审核</span></div>
      <div className="room-meeting-suggestion-body">
        <p className="room-meeting-suggestion-topic">{meetingSuggestion.topic}</p>
        {meetingSuggestion.reason && <p>{meetingSuggestion.reason}</p>}
      </div>
      <div className="round-actions">
        <button type="button" className="button small primary" disabled={reviewingMeeting || state.active} onClick={() => void reviewMeeting(true)}>{reviewingMeeting ? '正在处理…' : meetingSuggestion.method === 'sdd' ? '同意，设置 SDD' : '同意，开会'}</button>
        <button type="button" className="button small secondary" disabled={reviewingMeeting || state.active} onClick={() => void reviewMeeting(false)}>先不转</button>
      </div>
    </section>}
    </div>
    <div className="room-stage-layout">
    <div className="room-stage-main">
    <div className="room-messages-wrap">
    <div className="room-messages" role="log" aria-label={surface?'圆桌消息':personal?personal.kind==='desk'?'个人工位消息':'个人汇报消息':project?'项目会议室消息':'茶歇室消息'} ref={list} onScroll={event => { const node = event.currentTarget; pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 140; if (pinned.current && !archived) { if (unseen) setUnseen(0); markSeen();acknowledge(); } if (node.scrollTop < 40 && hasMore && !loadingRef.current) void loadHistory(true); }}>
      {hasMore && <button type="button" className="button small quiet room-load-more" disabled={loading} onClick={() => void loadHistory(true)}>{loading ? '正在加载…' : '加载更早的消息'}</button>}
      {loading && !messages.length && <div className="room-system">正在加载历史…</div>}
      {!messages.length && !archived && project?.empty}
      {!messages.length && !archived && personal?.empty}
      {!messages.length && !archived && !project && !personal && <div className="room-empty">
        <div className="room-empty-team">{team.members.map(member => <button key={member.id} type="button" className="room-avatar-mention" title={`点击 @${member.name}`} aria-label={`@${member.name}`} onClick={() => quickMention(member.name)}><Avatar member={member} size={56} /></button>)}</div>
        <h2>大家都在，聊点什么？</h2>
        <div className="room-suggestions">{SUGGESTIONS.map(text => <button type="button" key={text} disabled={busy || state.active} onClick={() => { if (text.startsWith('开个会')) { setMode('meeting'); setDraft(text.replace(/^开个会：/, '')); textarea.current?.focus(); } else void send(text); }}>{text}</button>)}</div>
      </div>}
      {(() => {
        const renderSingleMessage = (message: RoomMessage, index: number, isParallelMember = false) => <Fragment key={message.id}>{index === dividerIndex && <div className="room-new-divider" role="separator"><span>以下是新消息</span></div>}{(() => {
        if (message.contextOnly) return null;
        if (message.system || message.author === 'system') {
          if (message.link) return <RoomNote key={message.id} message={message} snapshot={snapshot} invoke={invoke} archived={archived} onOpen={(projectId, sessionId) => onOpenSession?.(projectId, sessionId)} />;
          const compMatch = message.text.match(/上下文管理员（由\s*([^）]+?)\s*执笔）.*压缩/);
          if (compMatch) {
            return <div key={message.id} className="room-system-divider" data-message-id={message.id} title={message.text}>
              <i aria-hidden="true" />
              <span><Sparkles size={11} />已压缩上下文 · {compMatch[1]}</span>
              <i aria-hidden="true" />
            </div>;
          }
          return <div key={message.id} className="room-system" data-message-id={message.id}>{message.text}</div>;
        }
        if (message.discussionControl) return null;
        const streamed = live.get(message.id) ?? '';
        const activity = message.status === 'speaking' ? liveActivity.get(message.id) : undefined;
        const text = message.status === 'speaking' ? message.discussionId ? streamed : isRoomPass(streamed) || roomMarkerPending(streamed) || roomReaction(streamed) ? '' : streamed || message.text : message.author==='user'?message.text:readableContent(message.text);
        const card = surface?.renderMessage?.(message,text)??personal?.renderMessage?.(message)??(project?.renderFlow && (message.flowPlan || message.flowDecision || message.flowReport || message.jointReview || message.roundtable) ? project.renderFlow(message) : undefined);
        if (card) { const flowMember = team.get(message.author); return <div key={message.id} className={`room-line flow-line member-${message.author}${enter(message)}`} style={flowMember?.color ? ({ '--member-accent': flowMember.color } as Record<string, string>) : undefined} data-message-id={message.id}>{message.author === 'user' ? <UserAvatar name={name(message)} avatar={profile.avatar} size={30} /> : (!archived && !personal ? <button type="button" className="room-avatar-mention" title={`点击 @${name(message)}`} aria-label={`@${name(message)}`} onClick={() => quickMention(name(message))}><Avatar member={flowMember} id={message.author} size={30} /></button> : <Avatar member={flowMember} id={message.author} size={30} />)}<div className="flow-line-body"><span className="room-meta"><strong>{name(message)}</strong><time>{time(message.at)}</time></span><ErrorBoundary area="汇报消息" compact>{card}</ErrorBoundary></div></div>; }
        // A reaction-only turn shows on the message it answered, not as a line of its own.
        if (message.status === 'passed' && message.reaction) return null;
        if (message.status === 'passed') return <details key={message.id} className="room-passed" data-message-id={message.id}><summary>{name(message)} 选择不发言 <time>{time(message.at)}</time></summary><p>这次没有需要补充的内容。判断是否发言仍会使用额度。</p></details>;
        if (message.author === 'user') {
          const quoteId = message.replyTo ?? message.inReplyTo;
          const quoted = quoteId ? messages.find(m => m.id === quoteId) : undefined;
          return <div key={message.id} className={`room-line mine${enter(message)}`} data-message-id={message.id}>
            <div className="room-bubble-wrap">
              <span className="room-meta"><time>{time(message.at)}</time><strong>{name(message)}</strong></span>
              {message.ownerInterruption && <small className="room-interruption-target">打断提问 · @{message.ownerInterruption.memberName || '全体'}</small>}
              {quoteId && <div className="room-user-quote">{message.ownerInterruption?'引用':'回复'} {quoted ? (() => {
                const clean = plainText(quoted.text);
                return `${name(quoted)}：${clean.slice(0, 72)}${clean.length > 72 ? '…' : ''}`;
              })() : '较早消息'}</div>}
              <div className="room-bubble" onContextMenu={event => openMessageMenu(event, messageMenu(message, false))}>{/\$\$[\s\S]+?\$\$|(?<!\\)\$[^$\n]+?\$|\\\[[\s\S]+?\\\]|\\\([^\n]+?\\\)/.test(message.text) ? <Markdown text={message.text} onDocument={onDocument} /> : highlightMentions(message.text, `u-${message.id}`)}</div>
              <AttachmentList items={message.attachments} invoke={invoke} align="end" />
              {!archived && (() => {
                void sideThreadTick;
                const branches = listMessageSideThreads(roomId.startsWith('project:') ? roomId.slice(8) : undefined, message.id);
                if (!branches.length) return null;
                return <div className="room-branch-list">
                  {branches.map(b => {
                    const label = b.excerpt
                      ? `${plainText(b.excerpt).slice(0, 18)}${plainText(b.excerpt).length > 18 ? '…' : ''}`
                      : '分支追问';
                    return <button key={b.key} type="button" className="room-branch-pill" title={b.excerpt ? `继续追问：${b.excerpt}` : '打开已保存的分支追问'} onClick={() => openSideThread({ message, excerpt: b.excerpt })}>
                      <GitBranch size={11} />
                      <span>{label}</span>
                      
                    </button>;
                  })}
                </div>;
              })()}
              <div className="room-message-actions">
                <Reactions message={message} name={authorName} userAvatar={profile.avatar} />
                <span className="room-tools">{!historyOnly && !archived && !personal && snapshot.backendReady && <button type="button" className="icon-button room-action-ico" aria-label="撤回并重新编辑" title="撤回并重新编辑" onClick={() => void recallMessage(message, true)}><RotateCcw size={13} /></button>}{moreButton(message, false)}</span>
              </div>
              {personal?.messageActions?.(message,messages)}
            </div>
            <UserAvatar name={name(message)} avatar={profile.avatar} size={36} />
          </div>;
        }
        const member = team.get(message.author);
        const inlineImageIds = new Set<string>();
        const imageCaptions: Record<string, string> = {};
        const matchGeneratedImage = (target: string) => {
          const raw = target.replace(/^<|>$/g, '').replace(/[?#].*$/, '');
          let cleanTarget = raw;
          try { cleanTarget = decodeURIComponent(raw); } catch { /* keep raw */ }
          const base = (cleanTarget.split(/[\\/]/).pop() ?? '').toLowerCase();
          if (!base) return undefined;
          return message.generatedImages?.find(img => img.name.toLowerCase() === base || cleanTarget.toLowerCase().endsWith('/' + img.name.toLowerCase()));
        };
        if (text && message.generatedImages?.length) {
          const imgRe = /!?\[([^\]]*)\]\(([^)\s]+)\)/g;
          let im: RegExpExecArray | null;
          while ((im = imgRe.exec(text))) {
            const found = matchGeneratedImage(im[2]);
            if (found) {
              inlineImageIds.add(found.id);
              const cap = im[1].trim();
              if (cap && !imageCaptions[found.id]) imageCaptions[found.id] = cap;
            }
          }
        }
        const editGeneratedImage = !archived && !state.active && canGenerateImage
          ? (image: NonNullable<RoomMessage['generatedImages']>[number]) => setImageDialog({ text: draft, draftVersion: composer.version, attachments: [image] })
          : undefined;
        const askGeneratedImage = !archived
          ? (image: NonNullable<RoomMessage['generatedImages']>[number]) => openSideThread({ message, excerpt: `图片：${image.name}`, image })
          : undefined;
        const renderInlineImageGroup = message.generatedImages?.length
          ? (targets: string[], key: string) => {
              const seenIds = new Set<string>();
              const matched = targets
                .map(matchGeneratedImage)
                .filter((img): img is NonNullable<RoomMessage['generatedImages']>[number] => {
                  if (!img || seenIds.has(img.id)) return false;
                  seenIds.add(img.id);
                  return true;
                });
              if (!matched.length) return null;
              return <GeneratedImages key={key} images={matched} allImages={message.generatedImages} captions={imageCaptions} invoke={invoke} onEdit={editGeneratedImage} onAsk={askGeneratedImage} />;
            }
          : undefined;
        const renderInlineImage = (target: string, label: string, key: string) => {
              const found = matchGeneratedImage(target);
              if (!found) return chatImage(gitProjectId, rawInvoke, onDocument, target, label, key);
              const mergedCaptions = label.trim() && !imageCaptions[found.id] ? { ...imageCaptions, [found.id]: label.trim() } : imageCaptions;
              return <GeneratedImages key={key} images={[found]} allImages={message.generatedImages} captions={mergedCaptions} invoke={invoke} onEdit={editGeneratedImage} onAsk={askGeneratedImage} />;
            };
        const reactable = !archived && snapshot.backendReady && ['done', 'failed', 'stopped'].includes(message.status ?? 'done');
        const long = message.status !== 'speaking' && isLong(text), folded = long && expanded.has(message.id);
        const canReply = !archived && message.status === 'done';
        const run = message.runId ? snapshot.runs.find(item => item.id === message.runId) : undefined;
        const unknown = run?.status === 'unknown' && message.status !== 'speaking';
        const modelLabel = run?.effectiveConfig?.modelStatus === 'reported' ? run.effectiveConfig.model : run?.requestedConfig?.model;
        const effortLabel = run?.effectiveConfig?.effortStatus === 'reported' ? run.effectiveConfig.effort : run?.requestedConfig?.effort;
        const actual = [modelLabel, effortLabel, run?.effectiveConfig?.channel].filter(Boolean).join(' · ');
        const silent = message.error ?? (unknown ? '成员程序结束了这一轮，但没有返回内容，结果待核对。可能是登录失效或连接中断，可在“设置与连接”检查这位成员。工作台不会自动重发。' : run?.error ?? '（没有说话）');
        const attachedQuestions = !archived && !personal && !surface?.readOnly
          ? pendingOwnerQuestions(discussion).filter(q => q.messageId === message.id)
          : [];
        return <Fragment key={message.id}><div className={`room-line member-${member?.id ?? 'claude'}${enter(message)}`} style={member?.color ? ({ '--member-accent': member.color } as Record<string, string>) : undefined} data-message-id={message.id}>
          {member ? (!archived && !personal ? <button type="button" className="room-avatar-mention" title={`点击 @${member.name}`} aria-label={`@${member.name}`} onClick={() => quickMention(member.name)}><Avatar member={member} size={36} mood={message.status === 'speaking' ? 'working' : undefined} /></button> : <Avatar member={member} size={36} mood={message.status === 'speaking' ? 'working' : undefined} />) : <span className="room-retired-avatar" aria-hidden="true">{[...name(message)][0]}</span>}
          <div className="room-bubble-wrap"><span className="room-meta"><strong>{name(message)}</strong><time title={run ? effectiveConfigText(run.requestedConfig, run.effectiveConfig) : undefined}>{time(message.at)}</time>{actual && <span className="room-model" title={run ? effectiveConfigText(run.requestedConfig, run.effectiveConfig) : '这一轮使用的模型与思考程度'}>{actual}</span>}{message.inReplyTo && <span className="room-reply-to">回复 {messages.find(m => m.id === message.inReplyTo)?.authorName ?? '较早的消息'}</span>}{message.kind === 'summary' && <em>会议总结</em>}{message.status === 'failed' && <em className="room-failed">{unknown ? '结果待核对' : run?.delivery==='prepared' ? '未发送' : '回复失败'}</em>}{message.status === 'stopped' && <em>已停止</em>}</span>
            {(() => {
              const trace = runTraces.get(message.id);
              if (!trace || trace.length === 0) return null;
              const lastStep = trace[trace.length - 1];
              const speakingNowFlag = message.status === 'speaking';
              return (
                <details
                  className="ag-trace"
                  open={speakingNowFlag}
                  style={{ '--member-accent': member?.color || 'var(--accent)' } as Record<string, string>}
                >
                  <summary className="ag-trace-summary">
                    {speakingNowFlag && <span className="room-thinking-dot tone-active" aria-hidden="true" />}
                    <span className="ag-trace-headline">
                      {speakingNowFlag
                        ? `${lastStep.label} ${lastStep.target}`
                        : `执行过程 · ${trace.length} 步操作`}
                    </span>
                    {speakingNowFlag && <em className="ag-trace-time">{formatSeconds(elapsedSec(run?.createdAt ?? message.at))}</em>}
                    <span className="ag-trace-chev" aria-hidden="true"><ChevronDown size={13} /></span>
                  </summary>
                  <div className="ag-trace-list">
                    {trace.map((s, i) => {
                      const expandable = Boolean(s.detail || s.oldPreview || s.newPreview);
                      if (!expandable) {
                        return (
                          <div key={i} className={`ag-trace-row kind-${s.kind}`}>
                            <span className="ag-trace-verb">{s.label}</span>
                            <span className="ag-trace-target">{s.target}</span>
                            {s.kind === 'edit' && (s.added !== undefined || s.deleted !== undefined) && (
                              <span className="ag-trace-diff">
                                {s.added !== undefined && <em className="add">+{s.added}</em>}
                                {s.deleted !== undefined && <em className="del">-{s.deleted}</em>}
                              </span>
                            )}
                          </div>
                        );
                      }
                      return (
                        <details key={i} className={`ag-trace-item kind-${s.kind}`}>
                          <summary className="ag-trace-row">
                            <span className="ag-trace-verb">{s.label}</span>
                            <span className="ag-trace-target">{s.target}</span>
                            {s.kind === 'edit' && (s.added !== undefined || s.deleted !== undefined) && (
                              <span className="ag-trace-diff">
                                {s.added !== undefined && <em className="add">+{s.added}</em>}
                                {s.deleted !== undefined && <em className="del">-{s.deleted}</em>}
                              </span>
                            )}
                            <span className="ag-trace-arrow" aria-hidden="true">›</span>
                          </summary>
                          <div className="ag-trace-detail">
                            {s.detail && <div className="ag-trace-cmd">{s.detail}</div>}
                            {s.oldPreview && <pre className="ag-trace-del">- {s.oldPreview}</pre>}
                            {s.newPreview && <pre className="ag-trace-add">+ {s.newPreview}</pre>}
                          </div>
                        </details>
                      );
                    })}
                    {speakingNowFlag && <div className="ag-trace-working">Working…</div>}
                  </div>
                </details>
              );
            })()}
            {(text || message.status !== 'speaking' || !(runTraces.get(message.id)?.length)) && (() => {
              const split = text ? splitSearchReceipts(text) : { body: '', receipts: [] };
              return <div className={`room-bubble ${message.status === 'speaking' && !text ? 'thinking' : ''} ${folded ? 'folded' : ''}`} onContextMenu={message.status === 'speaking' ? undefined : event => openMessageMenu(event, messageMenu(message, canReply))}>{text ? <>
                {split.body && <Markdown text={split.body} onDocument={onDocument} renderImage={renderInlineImage} renderImageGroup={renderInlineImageGroup} />}
                {split.receipts.map((rec, ri) => (
                  <details key={ri} className="ag-search-receipt">
                    <summary>
                      <span>资料检索 · {rec.files.length} 个文件{rec.hasMore ? '+' : ''}</span>
                      <span className="ag-search-chev" aria-hidden="true"><ChevronDown size={13} /></span>
                    </summary>
                    <ul>
                      {rec.files.map((f, fi) => <li key={fi}><code>{f}</code></li>)}
                    </ul>
                  </details>
                ))}
              </> : message.status === 'speaking' ? (() => {
              const totalSec = elapsedSec(run?.createdAt ?? message.at);
              const idleSec = activity?.lastEventAt ? elapsedSec(activity.lastEventAt) : totalSec;
              const tone = activity?.waitingApproval ? 'warn' : idleSec >= 90 ? 'stale' : activity?.lastEventAt && idleSec < 15 ? 'active' : 'wait';
              const heartbeat = activity?.waitingApproval ? '请查看「待你处理」' : activity?.lastEventAt ? (idleSec < 5 ? '刚刚有动态' : `${formatSeconds(idleSec)} 前有动态`) : (idleSec >= 90 ? `已静默 ${formatSeconds(idleSec)}，可能较慢或卡住` : '');
              const donePlan = activity?.plan.filter(s => s.status === 'completed').length ?? 0;
              return <div className={`room-thinking tone-${tone}`} aria-live="polite">
                <div className="room-thinking-head">
                  <span className={`room-thinking-dot tone-${tone}`} aria-hidden="true" />
                  <span className="room-thinking-phase">{activity?.phaseLabel ?? '思考中'}</span>
                  <span className="room-thinking-elapsed">{formatSeconds(totalSec)}</span>
                  {activity?.plan.length ? <span className="room-plan-count">{donePlan}/{activity.plan.length}</span> : null}
                  {heartbeat ? <span className="room-thinking-heartbeat">{heartbeat}</span> : null}
                </div>
                {activity?.plan.length ? <ul className="room-plan-list">{activity.plan.map((step, i) => <li key={i} className={`room-plan-item is-${step.status}`}><span className="room-plan-mark" aria-hidden="true">{step.status === 'completed' ? '✓' : step.status === 'in_progress' ? '●' : '○'}</span><span>{step.text}</span></li>)}</ul> : null}
                {!activity?.plan.length && activity?.steps.length ? <ul className="room-plan-list room-step-timeline">{activity.steps.map((step, i) => {
                  const isCurrent = i === activity.steps.length - 1;
                  return <li key={i} className={`room-plan-item ${isCurrent ? 'is-in_progress' : 'is-completed'}`}><span className="room-plan-mark" aria-hidden="true">{isCurrent ? '●' : '✓'}</span><span>{step}</span></li>;
                })}</ul> : null}
                {activity?.reasoning ? <div className="room-thinking-body">{activity.reasoning}</div> : null}
              </div>;
            })() : <span className="room-silent">{silent}</span>}</div>;
            })()}
            {folded && <button type="button" className="link-button room-fold-button" aria-expanded={!folded} onClick={() => setExpanded(previous => { const next = new Set(previous); if (next.has(message.id)) next.delete(message.id); else next.add(message.id); return next; })}>展开全文</button>}
            {message.imageGeneration&&message.status==='speaking'&&!message.generatedImages?.length&&<small className="room-reply-note">正在生成图片，可以随时停止。</small>}
            <GeneratedImages images={message.generatedImages?.filter(img => !inlineImageIds.has(img.id))} allImages={message.generatedImages} captions={imageCaptions} invoke={invoke} onEdit={editGeneratedImage} onAsk={askGeneratedImage}/>
            {message.status === 'failed' && message.error && text && <small className="room-error">{message.error}</small>}
            {message.status !== 'speaking' && (() => {
              const observed = run?.observedFileChanges?.map(change=>({
                target:change.path.split('/').pop() || change.path, detail:change.path,
                added:msgGitChanges.get(message.id)?.find(file=>file.detail===change.path)?.added ?? 0,
                deleted:msgGitChanges.get(message.id)?.find(file=>file.detail===change.path)?.deleted ?? 0, created:change.kind==='added',
              }));
              const gitFiles = observed?.length ? observed : msgGitChanges.get(message.id);
              let files: { target: string; detail?: string; added: number; deleted: number; created?: boolean }[] = [];
              if (gitFiles && gitFiles.length > 0) {
                if (isParallelMember) {
                  const traceEdits = new Set((runTraces.get(message.id) ?? []).filter(s => s.kind === 'edit').map(s => (s.detail || s.target).replace(/\\/g, '/').split('/').pop()?.toLowerCase()).filter(Boolean));
                  const bodyLower = (text || '').toLowerCase();
                  files = gitFiles.filter(f => {
                    const base = f.target.toLowerCase();
                    return traceEdits.has(base) || (base.length >= 4 && bodyLower.includes(base));
                  });
                } else {
                  files = gitFiles;
                }
              } else {
                const edits = (runTraces.get(message.id) ?? []).filter(s => s.kind === 'edit');
                const byFile = new Map<string, { target: string; detail?: string; added: number; deleted: number }>();
                for (const e of edits) {
                  const prev = byFile.get(e.target);
                  if (prev) {
                    prev.added += e.added ?? 0;
                    prev.deleted += e.deleted ?? 0;
                  } else {
                    byFile.set(e.target, { target: e.target, detail: e.detail, added: e.added ?? 0, deleted: e.deleted ?? 0 });
                  }
                }
                files = [...byFile.values()];
              }
              if (files.length === 0) return null;
              const totalAdd = files.reduce((s, f) => s + f.added, 0);
              const totalDel = files.reduce((s, f) => s + f.deleted, 0);
              const hasLineCounts = totalAdd > 0 || totalDel > 0;
              return (
                <details className="ag-msg-changes">
                  <summary className="ag-msg-changes-bar">
                    <span className="ag-msg-changes-left">
                      <span>{(() => {
                        const createdCount = files.filter(f => f.created).length;
                        const changedCount = files.length - createdCount;
                        if (createdCount === files.length) return `${createdCount} ${createdCount === 1 ? 'file' : 'files'} created`;
                        if (createdCount === 0) return `${changedCount} ${changedCount === 1 ? 'file' : 'files'} changed`;
                        return `${createdCount} created, ${changedCount} changed`;
                      })()}</span>
                      {hasLineCounts && <em className="add">+{totalAdd}</em>}
                      {hasLineCounts && <em className="del">-{totalDel}</em>}
                      <span className="ag-msg-changes-chev" aria-hidden="true">›</span>
                    </span>
                    <button
                      type="button"
                      className="ag-msg-review-btn"
                      onClick={(ev) => {
                        ev.preventDefault();
                        ev.stopPropagation();
                        window.dispatchEvent(new CustomEvent('fountain:cmd', { detail: 'open-code' }));
                      }}
                    >
                      Review
                    </button>
                  </summary>
                  <div className="ag-msg-changes-list">
                    {files.map(f => {
                      const pathTarget = f.detail || f.target;
                      const inner = <>
                        <span className="ag-msg-changes-file" title={pathTarget}>{f.target}</span>
                        {(f.added > 0 || f.deleted > 0) && (
                          <span className="ag-trace-diff">
                            <em className="add">+{f.added}</em>
                            <em className="del">-{f.deleted}</em>
                          </span>
                        )}
                      </>;
                      return onDocument ? (
                        <button key={pathTarget} type="button" className="ag-msg-changes-row is-clickable" title={`查看 ${pathTarget}`} onClick={() => onDocument(pathTarget)}>
                          {inner}
                        </button>
                      ) : (
                        <div key={pathTarget} className="ag-msg-changes-row">{inner}</div>
                      );
                    })}
                  </div>
                </details>
              );
            })()}
            {!archived && (() => {
              void sideThreadTick;
              const branches = listMessageSideThreads(roomId.startsWith('project:') ? roomId.slice(8) : undefined, message.id);
              if (!branches.length) return null;
              return <div className="room-branch-list">
                {branches.map(b => {
                  const label = b.excerpt
                    ? `${plainText(b.excerpt).slice(0, 18)}${plainText(b.excerpt).length > 18 ? '…' : ''}`
                    : '分支追问';
                  return <button key={b.key} type="button" className="room-branch-pill" title={b.excerpt ? `继续追问：${b.excerpt}` : '打开已保存的分支追问'} onClick={() => openSideThread({ message, excerpt: b.excerpt })}>
                    <GitBranch size={11} />
                    <span>{label}</span>
                    
                  </button>;
                })}
              </div>;
            })()}
            <div className="room-message-actions">
              <Reactions message={message} name={authorName} userAvatar={profile.avatar} onToggle={reactable ? emoji => void react(message, emoji) : undefined} />
              {message.status !== 'speaking' && <span className="room-tools">{(message.status === 'failed' || message.status === 'stopped') && !archived && !historyOnly && member && <button type="button" className="button small secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', fontSize: 12 }} disabled={sending || busy || !snapshot.backendReady} title={`在原位重试 ${member.name} 的这条回复`} onClick={() => void invoke('room.retryMessage', { messageId: message.id }).catch(() => {})}><RotateCcw size={12} />重试</button>}{text && <button type="button" className="icon-button room-action-ico" aria-label="复制文字" title="复制文字" onClick={() => void copyText(text)}><Copy size={13} /></button>}{!archived && <button type="button" className="icon-button room-action-ico" aria-label="分支追问" title="分支追问" onClick={() => openSideThread({ message })}><GitBranch size={13} /></button>}{canReply && <button type="button" className="room-reply-btn" aria-label={`回复 ${name(message)} 的消息`} title="回复这条" onClick={() => replyToMessage(message)}><Reply size={14} /></button>}</span>}
            </div>
            {personal?.messageActions?.(message,messages)}
          </div>
        </div>
        {attachedQuestions.map(q => {
          const qm = team.get(q.from);
          return <div key={`q-${q.id}`} className={`room-line room-question-bubble-line member-${qm?.id ?? q.from}`}>
            <span className="room-question-spacer" aria-hidden="true" />
            <div className="room-bubble-wrap">
              <div className="room-bubble room-question-bubble">
                <div className="room-question-bubble-head">
                  <span className="t3-dot t3-dot-needs" aria-hidden="true" />
                  <strong>{qm?.name ?? q.from} 问你</strong>
                </div>
                <div className="room-question-bubble-text"><Markdown text={q.text} /></div>
                <div className="room-question-bubble-actions">
                  <button type="button" className="button small primary" onClick={() => openAnswer(q.id)}>回答</button>
                </div>
              </div>
            </div>
          </div>;
        })}
        </Fragment>;
      })()}</Fragment>;
        const rendered: ReactNode[] = [];
        for (let i = 0; i < messages.length; i++) {
          const pgid = messages[i].parallelGroupId;
          if (pgid) {
            const group: { msg: RoomMessage; idx: number }[] = [{ msg: messages[i], idx: i }];
            while (i + 1 < messages.length && messages[i + 1].parallelGroupId === pgid) {
              i++;
              group.push({ msg: messages[i], idx: i });
            }
            if (group.length >= 2) {
              const selectedId = expandedParallel[pgid] ?? null;
              const selectedItem = selectedId ? group.find(g => g.msg.id === selectedId) : undefined;
              rendered.push(
                <div key={`pg-${pgid}`} className="room-parallel-group">
                  <div className="room-parallel-pills" role="tablist" aria-label="并行成员结果">
                    {group.map(g => {
                      const pm = team.get(g.msg.author);
                      const isSpeaking = g.msg.status === 'speaking';
                      const isFailed = g.msg.status === 'failed' || g.msg.status === 'stopped';
                      const statusText = isSpeaking ? '执行中…' : isFailed ? '未完成' : '已完成';
                      const isActive = selectedId === g.msg.id;
                      return (
                        <button
                          key={g.msg.id}
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          className={`room-parallel-pill${isActive ? ' is-active' : ''}${isSpeaking ? ' is-speaking' : ''}${isFailed ? ' is-failed' : ''}`}
                          style={pm?.color ? ({ '--member-accent': pm.color } as Record<string, string>) : undefined}
                          onClick={() => setExpandedParallel(prev => ({ ...prev, [pgid]: prev[pgid] === g.msg.id ? null : g.msg.id }))}
                        >
                          <Avatar member={pm} id={g.msg.author} size={22} />
                          <span className="room-parallel-pill-name">{name(g.msg)}</span>
                          <span className="room-parallel-pill-dot" aria-hidden="true" />
                          <span className="room-parallel-pill-status">{statusText}</span>
                        </button>
                      );
                    })}
                  </div>
                  {(() => {
                    if (!group.some(g => g.msg.status !== 'speaking')) return null;
                    const merged = new Map<string, { target: string; detail?: string; added: number; deleted: number; created?: boolean }>();
                    for (const g of group) {
                      const list = msgGitChanges.get(g.msg.id) ?? [];
                      for (const f of list) {
                        const key = (f.detail || f.target).replace(/\\/g, '/');
                        const prev = merged.get(key);
                        if (prev) {
                          prev.added = Math.max(prev.added, f.added);
                          prev.deleted = Math.max(prev.deleted, f.deleted);
                          prev.created = Boolean(prev.created || f.created);
                        } else {
                          merged.set(key, { ...f });
                        }
                      }
                    }
                    const groupFiles = [...merged.values()];
                    if (!groupFiles.length) return null;
                    const totalAdd = groupFiles.reduce((s, f) => s + f.added, 0);
                    const totalDel = groupFiles.reduce((s, f) => s + f.deleted, 0);
                    const hasLineCounts = totalAdd > 0 || totalDel > 0;
                    const createdCount = groupFiles.filter(f => f.created).length;
                    const changedCount = groupFiles.length - createdCount;
                    const label = createdCount === groupFiles.length
                      ? `${createdCount} ${createdCount === 1 ? 'file' : 'files'} created`
                      : createdCount === 0
                        ? `${changedCount} ${changedCount === 1 ? 'file' : 'files'} changed`
                        : `${createdCount} created, ${changedCount} changed`;
                    return (
                      <details className="ag-msg-changes room-parallel-changes">
                        <summary className="ag-msg-changes-bar">
                          <span className="ag-msg-changes-left">
                            <span>Shared · {label}</span>
                            {hasLineCounts && <em className="add">+{totalAdd}</em>}
                            {hasLineCounts && <em className="del">-{totalDel}</em>}
                            <span className="ag-msg-changes-chev" aria-hidden="true">›</span>
                          </span>
                          <button type="button" className="ag-msg-review-btn" onClick={(ev) => { ev.preventDefault(); ev.stopPropagation(); window.dispatchEvent(new CustomEvent('fountain:cmd', { detail: 'open-code' })); }}>Review</button>
                        </summary>
                        <div className="ag-msg-changes-list">
                          {groupFiles.map(f => {
                            const pathTarget = f.detail || f.target;
                            const inner = <>
                              <span className="ag-msg-changes-file" title={pathTarget}>{f.target}</span>
                              {(f.added > 0 || f.deleted > 0) && (<span className="ag-trace-diff"><em className="add">+{f.added}</em><em className="del">-{f.deleted}</em></span>)}
                            </>;
                            return onDocument ? (
                              <button key={pathTarget} type="button" className="ag-msg-changes-row is-clickable" title={`查看 ${pathTarget}`} onClick={() => onDocument(pathTarget)}>{inner}</button>
                            ) : (
                              <div key={pathTarget} className="ag-msg-changes-row">{inner}</div>
                            );
                          })}
                        </div>
                      </details>
                    );
                  })()}
                  {selectedItem && (
                    <div className="room-parallel-detail">
                      {renderSingleMessage(selectedItem.msg, selectedItem.idx, true)}
                    </div>
                  )}
                </div>
              );
              continue;
            }
          }
          rendered.push(renderSingleMessage(messages[i], i));
        }
        return rendered;
      })()}
      {!archived && !personal && !surface?.readOnly && pendingOwnerQuestions(discussion)
        .filter(q => !messages.some(m => m.id === q.messageId))
        .map(q => {
          const qm = team.get(q.from);
          return <div key={`q-tail-${q.id}`} className={`room-line room-question-bubble-line member-${qm?.id ?? q.from}`}>
            {qm ? <Avatar member={qm} size={36} /> : <span className="room-question-spacer" aria-hidden="true" />}
            <div className="room-bubble-wrap">
              <div className="room-bubble room-question-bubble">
                <div className="room-question-bubble-head">
                  <span className="t3-dot t3-dot-needs" aria-hidden="true" />
                  <strong>{qm?.name ?? q.from} 问你</strong>
                </div>
                <div className="room-question-bubble-text"><Markdown text={q.text} /></div>
                <div className="room-question-bubble-actions">
                  <button type="button" className="button small primary" onClick={() => openAnswer(q.id)}>回答</button>
                </div>
              </div>
            </div>
          </div>;
        })}
      {compressing && <div className="room-system room-compressing-pill" role="status"><span className="room-thinking-dot tone-active" aria-hidden="true" /><span>正在压缩上下文 · {compressing.name}</span></div>}
      {personal?.dock}{archived && surface?.dock}
    </div>
    <MessageScrollRail listRef={list} messages={messages} team={team} name={name} />
    </div>
    {unseen > 0 && <button type="button" className="room-jump" onClick={jumpToLatest}><ArrowDown size={14} />有 {unseen} 条新消息</button>}
    {!archived && (() => { const roomHint = personal ? '' : compressing && !state.active ? (state.compressingAuto ? `管理员（${compressing.name}）正在自动压缩上下文…` : `管理员（${compressing.name}）正在压缩上下文…`) : discussion?.phase==='awaiting-host' ? '等你点名' : state.active ? typingInChat ? '你正在输入，AI 已等你发完再接话…' : speaking ? `${speaking.name} 正在说话…` : paceMs > 0 && mode === 'chat' ? `阅读缓冲中（${paceMs / 1000}s），随时可插话…` : '正在安排发言…' : candidates.length ? '选择要点名的成员' : named.unknown.length ? `未识别点名：${named.unknown.join('、')}` : named.ids.length ? mode==='meeting'?'只请被 @ 的成员回答，之后等你继续':`优先请 ${participants.map(member => member.name).join('、')} 接话，其他在场成员仍可参与` : usable.length ? mode === 'chat' ? '大家自由接话；输入时 AI 会自动让行，不怕插不上嘴' : handRaise ? '每轮轮流发言后先举手，想补充的再发言' : '每人回答一次后等你，点击整理会议纪要结束' : '先邀请至少一位已准备好的成员'; return <div className="room-composer">
      {(project?.dock ?? surface?.dock) && <div className="room-dock-anchor">{project?.dock ?? surface?.dock}</div>}
      {replyTo && (() => { const target = messages.find(m => m.id === replyTo); return <div className="room-reply-note"><span className="room-reply-preview">回复 {target ? `${name(target)}：${cleanReplySnippet(target.text, 80)}` : '较早消息'}</span><button type="button" className="link-button room-reply-cancel" onClick={() => setReplyTo(undefined)}>取消回复</button></div>; })()}
      {pendingFollowUps.length > 0 && <div className="room-midturn-queue" role="region" aria-label="待发送队列">
        {pendingFollowUps.map(item => {
          const target = team.get(item.memberId);
          return <div className="room-midturn-item" key={item.id}>
            <span className="room-midturn-badge">排队发给 {target?.name ?? '成员'}</span>
            <span className="room-midturn-text" title={item.text}>{item.text.replace(/\s+/g, ' ')}</span>
            <button type="button" className="button small secondary room-midturn-btn" disabled={sending || busy || !snapshot.backendReady} onClick={() => void promoteFollowUp(item.id)} title="不等 TA 说完，立刻插队发给 TA 处理">立即发送</button>
            <button type="button" className="button small quiet room-midturn-cancel" disabled={sending || busy || !snapshot.backendReady} onClick={() => void cancelFollowUp(item.id)} aria-label="取消排队">×</button>
          </div>;
        })}
      </div>}
      <div className={`composer room-input ${attach.dragging ? 'dragging' : ''}`}>

        <AttachmentTray items={attach.items} onRemove={attach.remove} />
        {composer.error&&<p role="status" className="composer-draft-error">{composer.error} <button type="button" className="link-button" onClick={composer.retry}>重试保存草稿</button></p>}
        {discussion?.handRound&&(discussion.phase==='awaiting-host'||discussion.phase==='raising'&&discussion.hostPick&&discussion.handRound.status==='collecting')&&<section className="room-host-choice" aria-label="举手点名">
          <p>{discussion.phase==='raising'?`正在收集举手（${Object.values(discussion.handRound.ballots).filter(b=>!['pending','running'].includes(b.status)).length}/${Object.keys(discussion.handRound.ballots).length} 已完成）。已举手的成员可先点名，未完成的举手会撤回。`:'举手已收集，请选谁接着说。'}</p>
          {Object.entries(discussion.handRound.ballots).some(([,b])=>b.status==='failed'||b.status==='invalid')&&<p className="panel-muted">{Object.entries(discussion.handRound.ballots).filter(([,b])=>b.status==='failed'||b.status==='invalid').map(([id])=>team.get(id)?.name??'成员').join('、')} 的举手未完成，可查看活动记录。</p>}
          <div className="room-host-actions">{discussion.members.filter(id=>discussion.handRound!.ballots[id]?.status==='done'&&(discussion.handRound!.ballots[id].want??0)>0).map(id=><button type="button" className="button small secondary" key={id} disabled={busy||!snapshot.backendReady||!ready(team.get(id)?.executor??'')} onClick={()=>void chooseHand('member',id)}>请 {team.get(id)?.name??'成员'} 发言 · {discussion.handRound!.ballots[id].want}/3</button>)}<button type="button" className="button small quiet" disabled={busy||!snapshot.backendReady||!Object.values(discussion.handRound.ballots).some(b=>b.status==='done'&&(b.want??0)>0)} onClick={()=>void chooseHand('auto')}>按举手自动选</button><button type="button" className="button small quiet" disabled={busy||!snapshot.backendReady} onClick={()=>void chooseHand('skip')}>都不用补充，下一轮</button></div>
        </section>}
        {workRequestBlock && <p role="status" className="panel-muted">{workRequestBlock}</p>}
        {!personal && !swarmMode && /^\/[a-z]*$/i.test(draft) && 'swarm'.startsWith(draft.slice(1).toLowerCase()) && <div className="room-slash-menu" role="listbox" aria-label="插件命令">
          <div className="room-slash-group">Plugins</div>
          <button type="button" role="option" aria-selected className="room-slash-item selected" onMouseDown={e => e.preventDefault()} onClick={() => { setSwarmMode(true); setDraft(''); requestAnimationFrame(() => textarea.current?.focus()); }}>
            <span className="room-slash-icon" aria-hidden="true">🐝</span>
            <strong>Swarm</strong>
            <span>Unlock the power of agent swarms.</span>
          </button>
        </div>}
        {candidates.length > 0 && <div className="room-mentions" role="listbox" id="room-mentions" aria-label="点名成员">{candidates.map((member, index) => <button type="button" role="option" id={`room-mention-${index}`} key={member.id} aria-selected={index === mentionIndex % candidates.length} className={index === mentionIndex % candidates.length ? 'selected' : ''} onMouseDown={event => event.preventDefault()} onClick={() => chooseMention(member)}><Avatar member={member} size={24} ring={false} /><span>@{member.name}</span></button>)}</div>}
        {swarmMode && !personal && <div className="composer-swarm-row"><span className="composer-swarm-badge">🐝 Swarm<button type="button" aria-label="退出 Swarm 模式" onClick={() => setSwarmMode(false)}>×</button></span></div>}
        <textarea ref={textarea} value={draft} onPaste={attach.onPaste} aria-label={personal?personal.kind==='desk'?'在工位里说话':'在汇报里说话':project ? '在会议室里说话' : '在聊天室里说话'} aria-autocomplete="list" aria-controls={candidates.length ? 'room-mentions' : undefined} aria-activedescendant={candidates.length ? `room-mention-${mentionIndex % candidates.length}` : undefined} onChange={event => { const next = event.target.value; if (replyTo && draft.length > 0 && next.length === 0) setReplyTo(undefined); setDraft(next); if(!personal)updateMention(next, event.target.selectionStart); }} onClick={event => {if(!personal)updateMention(event.currentTarget.value, event.currentTarget.selectionStart);}} onKeyDown={event => {
          if ((event.ctrlKey || event.metaKey) && !event.altKey) {
            const k = event.key.toLowerCase();
            if (k === 'a') { event.preventDefault(); event.currentTarget.select(); return; }
            if (k === 'u') { event.preventDefault(); setDraft(''); if (replyTo) setReplyTo(undefined); return; }
          }
          const slashOpen = !personal && !swarmMode && /^\/[a-z]*$/i.test(draft) && 'swarm'.startsWith(draft.slice(1).toLowerCase());
          if (slashOpen && (event.key === 'Enter' || event.key === 'Tab') && !event.nativeEvent.isComposing) { event.preventDefault(); setSwarmMode(true); setDraft(''); return; }
          if (candidates.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setMentionIndex(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + candidates.length) % candidates.length); }
          else if (candidates.length && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); chooseMention(candidates[mentionIndex % candidates.length]); }
          else if (!workRequestMode && midTurnMode && event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void sendMidTurn('immediate'); }
          else if (isSendKey(event)) { event.preventDefault(); void send(); }
          else if (event.key === 'Backspace' && !draft && swarmMode) { setSwarmMode(false); }
          else if (event.key === 'Backspace' && replyTo && !draft) { setReplyTo(undefined); }
          else if (event.key === 'Escape') { if (candidates.length) setMention(null); else if (swarmMode) setSwarmMode(false); else if (replyTo) setReplyTo(undefined); }
        }} disabled={!snapshot.backendReady || busy || historyOnly || personalLoading || noTopic || !composer.ready} />
        {historyOnly&&<p className="panel-muted" role="status">{surface?.readOnly?surface.hint:personal?.kind==='report'?'原成员已删除，汇报事实保留。':'这份话题只供阅读；继续工作请新开话题。'}</p>}
        <div className="composer-bottom">
          <AttachButton onPick={() => void attach.pick()} busy={attach.busy} disabled={!snapshot.backendReady||!composer.ready||historyOnly} />
          <VoiceInputButton
            invoke={invoke}
            disabled={!snapshot.backendReady||!composer.ready||historyOnly||personalLoading||noTopic}
            onStart={() => { voiceBaseDraft.current = draft.trim() ? `${draft.replace(/\s+$/, '')} ` : ''; textarea.current?.focus(); }}
            onPartial={text => { setDraft(voiceBaseDraft.current + text); }}
            onText={text => { setDraft(voiceBaseDraft.current + text); textarea.current?.focus(); }}
          />
          {!personal && <button type="button" className={`composer-tool composer-swarm-btn ${swarmMode ? 'active' : ''}`} aria-label="Swarm 多 Agent 蜂群并行" aria-pressed={swarmMode} disabled={state.active||busy||sending||Boolean(compressing)||!snapshot.backendReady||historyOnly} title="Swarm：多 Agent 蜂群并行协作（也可输入 /swarm）" onClick={() => { setSwarmMode(v => !v); requestAnimationFrame(() => textarea.current?.focus()); }}>🐝</button>}
          {!project && !personal && <button type="button" className="composer-tool" aria-label="生成图片" disabled={!canGenerateImage||state.active||busy||sending||Boolean(compressing)||!snapshot.backendReady} title={state.active?'生成图片：先暂停讨论并等待当前发言结束':canGenerateImage?'生成图片：让 ChatGPT 生成或修改一张图片':'生成图片：需要连接支持绘图的 ChatGPT，并允许联网'} onClick={()=>setImageDialog({text:draft,draftVersion:composer.version,attachments:attach.items})}><ImagePlus size={16}/></button>}
          {personal?.composerControls?.(room)}
          {!personal&&<div className="composer-mode">
            <AnimatedTabs
              layoutId={`room-mode-${roomId}`}
              role="radiogroup"
              ariaLabel="聊天方式"
              value={mode}
              onChange={setMode}
              items={[
                { id: 'chat', label: <Coffee size={14} />, disabled: state.active, title: global || project ? '闲聊：自由聊想法（工作优先级低，不主动乱改文件）' : '闲聊：大家自由接话' },
                { id: 'meeting', label: <Users size={14} />, disabled: state.active, title: '开会：工作执行最高优先级，优先改代码、跑实验、出结果' },
              ]}
            />
            {mode === 'chat' && <button type="button" className="composer-pace-pill" aria-label={paceMs === 0 ? '闲聊节奏：快' : `闲聊节奏：${paceMs / 1000}s`} onClick={() => choosePace(paceMs === 0 ? 6000 : paceMs === 6000 ? 12000 : 0)} title={`闲聊阅读缓冲：${paceMs === 0 ? '快（无缓冲）' : `${paceMs / 1000}s`}，点击切换（快 → 6s → 12s）`}>{paceMs === 0 ? <Zap size={14} /> : <Timer size={14} />}</button>}
            {mode === 'meeting' && <button type="button" className={`composer-pace-pill${handRaise ? ' is-active' : ''}`} aria-label={handRaise ? '举手模式（已开启）' : '举手模式'} aria-pressed={handRaise} disabled={state.active} onClick={() => setHandRaise(v => !v)} title={handRaise ? '已开启举手：每轮发言后先举手，由你点名补充' : '点击开启举手模式（每轮发言后先举手再点名补充）'}><Hand size={14} /></button>}
          </div>}
          <span className="composer-hint" title={relayEnabled ? '跨项目：@项目/成员 问题；@成员 切到 项目；/back 返回' : personal ? undefined : roomHint}>{personal ? '' : (state.active ? (typingInChat ? '输入中，AI 让行' : '') : named.unknown.length ? `未识别：${named.unknown.join('、')}` : '')}</span>
          {!personal&&(discussion&&discussion.phase!=='idle'?discussion.style!=='chat':mode==='meeting')&&<button type="button" className={`button small ${discussion?.phase==='waiting_user'&&!discussion.questions.some(q=>q.to==='user'&&pendingDiscussionQuestion(q))?'primary':'secondary'} composer-minutes`} aria-label="整理会议纪要" title="整理会议纪要并结束本轮会议" disabled={!snapshot.backendReady||stopping||minutesBusy||historyOnly||Boolean(ownerQuestions.length||discussion?.interruption)||!hasMeetingRemarks(discussion,messages)||discussion?.phase==='summarizing'||!minutesMembers.length} onClick={()=>void openMinutes()}><FileStack size={14}/></button>}
          {(stopping||surface?.active||state.active||compressing||state.generatingImage||discussion&&['talking','raising','awaiting-host','closing','summarizing'].includes(discussion.phase))&&<button type="button" className="button small stop-button" aria-label="中止当前对话" disabled={!snapshot.backendReady||stopping} onClick={()=>{setStopping(true);void invoke('room.stop').catch(()=>{}).finally(()=>setStopping(false));}}><StopCircle size={14}/></button>}
          {!workRequestMode && midTurnMode && activeSpeaker && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {activeSpeakers.length > 1 && (
                <select
                  aria-label="选择插话对象"
                  value={activeSpeaker.id}
                  onChange={e => setMidTurnTargetId(e.target.value)}
                  style={{
                    height: 30, padding: '0 8px', borderRadius: 8, fontSize: 12,
                    background: 'var(--surface-2)', color: 'var(--ink)',
                    border: '1px solid var(--line-strong)', cursor: 'pointer',
                  }}
                >
                  {activeSpeakers.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              )}
              <button type="button" className="button small secondary room-midturn-immediate" aria-label={`Steer ${activeSpeaker.name}`} disabled={(!draft.trim() && !attach.items.length) || sending || busy || !snapshot.backendReady || !composer.ready} onClick={() => void sendMidTurn('immediate')} title={`Steer ${activeSpeaker.name}：不等待输出结束，立刻插队发给 ${activeSpeaker.name}（Ctrl+Enter）`}><CornerDownRight size={14} /></button>
            </span>
          )}
          <RippleButton type="button" className="send-button room-send" aria-label={workRequestMode ? '发送任务要求' : midTurnMode && activeSpeaker ? `排队等 ${activeSpeaker.name} 说完再发` : personal?personal.kind==='desk'?'发送到工位':'发送到汇报':mode === 'meeting' && !(discussion && discussion.phase !== 'idle') ? '开始会议' : '发送到聊天室'} title={midTurnMode && activeSpeaker ? `等 ${activeSpeaker.name} 说完后自动一对一发送（Enter）` : undefined} disabled={Boolean(workRequestBlock) || (!draft.trim() && !attach.items.length) || sending || busy || Boolean(ownerQuestions.length||discussion?.interruption) || (!midTurnMode && state.active && state.mode !== 'discuss') || Boolean(compressing) || (!midTurnMode && !usable.length && !discussion && !relayDraft)  || !snapshot.backendReady || historyOnly || personalLoading || noTopic || !composer.ready} onClick={() => void send()}>{sending ? <LoaderCircle size={15} className="spin" /> : <Send size={15} />}</RippleButton>
        </div>
      </div>
    </div>; })()}
    </div>
    {showStage && spotlight && <aside className={`room-portrait-stage member-${spotlight.id} ${speaking?.id === spotlight.id ? 'speaking' : ''}`} aria-label="角色立绘">
      <div className="room-stage-card">
        <div className="room-stage-art-wrap">
          <Portrait member={spotlight} className="room-stage-portrait" />
        </div>
        <div className="room-stage-meta">
          <div className="room-stage-title">
            <strong>{spotlight.name}</strong>
            <span className={`room-stage-badge ${speaking?.id === spotlight.id ? 'live' : ''}`}>{speaking?.id === spotlight.id ? '正在发言' : ready(spotlight.executor) ? '在场待命' : '离线'}</span>
          </div>
          <small>{spotlight.product}</small>
          {spotlight.motto && <p className="room-stage-motto">「{spotlight.motto}」</p>}
        </div>
      </div>
      {stageCast.length > 1 && <div className="room-stage-cast" role="tablist" aria-label="切换查看立绘">
        {stageCast.map(member => {
          const active = member.id === spotlight.id;
          const talking = speaking?.id === member.id;
          return <button type="button" role="tab" aria-selected={active} key={member.id} className={`room-cast-chip member-${member.id} ${active ? 'active' : ''} ${talking ? 'speaking' : ''}`} onClick={() => setFocusedMemberId(member.id)} title={`查看 ${member.name} 立绘`}>
            <Avatar member={member} size={22} ring={false} mood={talking ? 'working' : undefined} />
            <span>{member.name}</span>
          </button>;
        })}
      </div>}
    </aside>}
    </div>
    {panel && <TopicPanel onChanged={() => setReloads(n => n + 1)} snapshot={personal?{...snapshot,room}:snapshot} personal={Boolean(personal)} historyOnly={historyOnly} selectedId={selectedId} usable={writers} invoke={invoke} busy={busy}
      onSelect={id => { void selectTopic(id); setPanel(false); }} onContinue={item => void selectTopic(item.id)}
      onExport={id => void exportTopic(id)} onClear={() => void manage('clear')} onClose={() => setPanel(false)} />}
    {questionDialog&&questionDialog.discussionId===discussion?.id&&!archived&&(() => {
      const activeQuestion = questionDialog.questionId ? ownerQuestions.find(item => item.id === questionDialog.questionId) : undefined;
      const asker = activeQuestion ? team.get(activeQuestion.from) : undefined;
      const sourceMessage = activeQuestion ? messages.find(m => m.id === activeQuestion.messageId) : undefined;
      const quickChoices = activeQuestion ? extractQuestionChoices(activeQuestion.text) : [];
      const activeIndex = activeQuestion ? ownerQuestions.findIndex(item => item.id === activeQuestion.id) : -1;
      const hasMoreQuestions = Boolean(activeQuestion && ownerQuestions.length > 1);
      const showContextToggle = Boolean(sourceMessage?.text && sourceMessage.text.trim() !== activeQuestion?.text.trim());
      return <Modal
        title={asker ? `回答 ${asker.name}` : questionDialog.questionId ? '回答成员' : '打断提问'}
        subtitle={hasMoreQuestions ? `当前有 ${ownerQuestions.length} 条待你确认的问题` : undefined}
        onClose={()=>{if(!questionBusy&&!questionAttach.busy)setQuestionDialog(undefined);}}>
        <div className={`modal-body oq-modal ${asker ? `member-${asker.id}` : ''}`}>
          {questionDialog.questionId ? <>
            {hasMoreQuestions && <div className="oq-tabs" role="tablist" aria-label="切换待回答问题">
              {ownerQuestions.map((item, idx) => {
                const m = team.get(item.from);
                const selected = item.id === activeQuestion?.id;
                return <button type="button" role="tab" aria-selected={selected} key={item.id} className={`oq-tab ${m ? `member-${m.id}` : ''} ${selected ? 'active' : ''}`} disabled={questionBusy||questionAttach.busy} onClick={() => { setQuestionContextOpen(false); setQuestionError(''); setQuestionDialog({ ...questionDialog, questionId: item.id, text: '' }); requestAnimationFrame(() => questionTextarea.current?.focus()); }}>
                  {m && <Avatar member={m} size={18} ring={false} />}
                  <span>{m?.name ?? '成员'}</span>
                  <span className="oq-tab-num">{idx + 1}/{ownerQuestions.length}</span>
                </button>;
              })}
            </div>}
            <div className={`oq-card ${asker ? `member-${asker.id}` : ''}`}>
              <div className="oq-card-head">
                {asker && <Avatar member={asker} size={30} ring={false} />}
                <div className="oq-card-meta">
                  <strong>{asker?.name ?? '成员提问'}</strong>
                  {asker?.product && <small>{asker.product}</small>}
                </div>
                {hasMoreQuestions && activeIndex >= 0 && <span className="oq-progress">{activeIndex + 1} / {ownerQuestions.length}</span>}
                {showContextToggle && <button type="button" className="link-button oq-ctx-toggle" onClick={() => setQuestionContextOpen(v => !v)}>{questionContextOpen ? '收起原发言' : '查看原发言'}</button>}
              </div>
              <Markdown className="oq-question-text" text={activeQuestion?.text ?? '这条问题已处理。'} onDocument={onDocument}/>
              {questionContextOpen && sourceMessage && <div className="oq-context">
                <span className="oq-context-label">原发言上下文</span>
                <Markdown className="oq-context-content" text={sourceMessage.text} onDocument={onDocument}/>
              </div>}
            </div>
            {quickChoices.length > 0 && <div className="oq-choices" role="group" aria-label="快捷选项">
              <span className="oq-choices-label">快捷选择（点击填入，可再补充）</span>
              <div className="oq-choices-list">
                {quickChoices.map(choice => {
                  const chosen = questionDialog.text.trim() === choice.text;
                  return <button type="button" key={choice.text} className={`oq-choice ${chosen ? 'selected' : ''} ${choice.recommended ? 'recommended' : ''}`} disabled={questionBusy||questionAttach.busy} onClick={() => { setQuestionDialog({ ...questionDialog, text: choice.text }); requestAnimationFrame(() => { const el = questionTextarea.current; if (el) { el.focus(); el.setSelectionRange(choice.text.length, choice.text.length); } }); }}>{choice.recommended && <span className="oq-rec-tag">推荐</span>}{choice.text}</button>;
                })}
              </div>
            </div>}
          </> : <>
            <label className="field">谁先回答<MemberSelect value={questionDialog.memberId} disabled={questionBusy||questionAttach.busy} onChange={e=>setQuestionDialog({...questionDialog,memberId:e.target.value})}><option value="">所有可用参会成员</option>{questionMembers.map(member=><option key={member.id} value={member.id}>{member.name}</option>)}</MemberSelect></label>
            <label className="field">引用发言<select value={questionDialog.quote?.id??''} disabled={questionBusy||questionAttach.busy} onChange={event=>setQuestionDialog({...questionDialog,quote:quoteOptions.find(item=>item.id===event.target.value)})}>
              <option value="">不引用</option>
              {quoteOptions.map(item=><option value={item.id} key={item.id}>{name(item)}：{item.text.replace(/\s+/g,' ').slice(0,65)}</option>)}
            </select></label>
            {questionDialog.quote&&<div className="oq-context"><span className="oq-context-label">{name(questionDialog.quote)} · 引用原发言</span><Markdown className="oq-context-content" text={questionDialog.quote.text} onDocument={onDocument}/></div>}
          </>}
          <form id="owner-question-form" onSubmit={event=>{event.preventDefault();void submitQuestion();}}
            onDragEnter={event=>{event.stopPropagation();questionAttach.dropTarget.onDragEnter(event);}}
            onDragLeave={event=>{event.stopPropagation();questionAttach.dropTarget.onDragLeave(event);}}
            onDragOver={event=>{event.stopPropagation();questionAttach.dropTarget.onDragOver(event);}}
            onDrop={event=>{if(questionBusy||questionAttach.busy){event.preventDefault();event.stopPropagation();return;}questionAttach.dropTarget.onDrop(event);}}>

            <label className="field oq-field">
              <span>{questionDialog.questionId ? '你的回答' : '你的问题'}</span>
              <textarea ref={questionTextarea} onPaste={questionAttach.onPaste} className="oq-textarea" rows={4} autoFocus maxLength={12000} disabled={questionBusy||questionAttach.busy} placeholder={questionDialog.questionId ? '写下你的决定或补充… Enter 提交，Shift + Enter 换行' : '写下你要打断提出的问题… Enter 发送，Shift + Enter 换行'} value={questionDialog.text} onChange={e=>setQuestionDialog({...questionDialog,text:e.target.value})} onKeyDown={event => { if (isSendKey(event)) { event.preventDefault(); void submitQuestion(); } }} />
            </label>
            <AttachmentTray items={questionAttach.items} onRemove={questionAttach.remove}/>
            <AttachButton onPick={()=>void questionAttach.pick()} busy={questionAttach.busy} disabled={questionBusy||questionAttach.busy} title="给这条回答添加图片或文件（支持拖拽和粘贴）"/>
          </form>
          {questionError&&<p className="inline-notice error" role="alert">{questionError}</p>}
        </div>
        <div className={`modal-footer oq-footer ${asker ? `member-${asker.id}` : ''}`}>
          <span className="oq-shortcut-hint">Enter 提交 · Shift + Enter 换行</span>
          <div className="oq-footer-actions">
            <button type="button" className="button quiet" disabled={questionBusy||questionAttach.busy} onClick={()=>setQuestionDialog(undefined)}>关闭</button>
            <button type="submit" form="owner-question-form" className="button primary oq-submit" disabled={questionBusy||questionAttach.busy||(!questionDialog.text.trim()&&!questionAttach.items.length)}>{questionBusy ? '正在提交…' : questionDialog.questionId ? (hasMoreQuestions ? '提交并下一条' : '提交回答') : '发送并优先回答'}</button>
          </div>
        </div>
      </Modal>;
    })()}
    {autoCompressDialog&&<Modal title="自动压缩设置" onClose={()=>{if(!savingAutoCompress)setAutoCompressDialog(undefined);}}>
      <div className="modal-body">
        <label><input type="checkbox" checked={autoCompressDialog.enabled} disabled={savingAutoCompress} onChange={event=>setAutoCompressDialog({...autoCompressDialog,enabled:event.target.checked})}/>自动压缩上下文</label>
        <label className="field">执笔成员
          <MemberSelect value={autoCompressDialog.memberId} disabled={savingAutoCompress} onChange={event=>setAutoCompressDialog({...autoCompressDialog,memberId:event.target.value})}>
            <option value="">自动选择</option>
            {autoCompressDialog.memberId&&!team.get(autoCompressDialog.memberId)&&<option value={autoCompressDialog.memberId}>原管理员已移除</option>}
            {team.members.map(member=><option key={member.id} value={member.id}>{member.name}{ready(member.executor)?'':'（暂不可用）'}</option>)}
          </MemberSelect>
        </label>
        {autoCompressError&&<p role="alert">{autoCompressError}</p>}
      </div>
      <div className="modal-footer"><button type="button" className="button quiet" disabled={savingAutoCompress} onClick={()=>setAutoCompressDialog(undefined)}>取消</button><button type="button" className="button primary" disabled={savingAutoCompress||Boolean(autoCompressDialog.memberId&&!team.get(autoCompressDialog.memberId))} onClick={()=>void saveAutoCompress()}>保存</button></div>
    </Modal>}
    {minutesDialog&&<Modal title="整理会议纪要" onClose={()=>{if(!minutesBusy)setMinutesDialog(undefined);}}><div className="modal-body"><label className="field">执笔成员<MemberSelect aria-label="纪要成员" value={minutesDialog.memberId} disabled={minutesBusy} onChange={e=>setMinutesDialog({...minutesDialog,memberId:e.target.value})}>{minutesMembers.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</MemberSelect></label>{minutesError&&<p role="alert">{minutesError}</p>}</div><div className="modal-footer"><button className="button quiet" disabled={minutesBusy} onClick={()=>setMinutesDialog(undefined)}>取消</button><button className="button primary" disabled={minutesBusy||!minutesDialog.memberId} onClick={()=>void confirmMinutes()}>{minutesBusy?'正在处理…':'确认整理'}</button></div></Modal>}
    <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    {imageDialog&&<ImageGenerationDialog snapshot={snapshot} invoke={invoke} text={imageDialog.text} attachments={imageDialog.attachments} onClose={()=>setImageDialog(null)} onSent={()=>{setImageDialog(null);composer.clear(imageDialog.draftVersion);pinned.current=true;}}/>}
    {proposing && thread?.summary?.proposals?.length ? <MemoryProposalDialog snapshot={snapshot} thread={thread} invoke={invoke} onClose={() => setProposing(false)} /> : null}
    {handoff && <HandoffDialog snapshot={snapshot} invoke={invoke} source={handoff} onClose={() => setHandoff(null)} onDone={() => setHandoff(null)} />}
    {newTopic && <NewTopicDialog snapshot={personal?{...snapshot,room}:snapshot} personal={Boolean(personal)} current={current} from={newTopic.from} usable={writers} invoke={invoke} onClose={() => setNewTopic(null)} onDone={() => { setNewTopic(null); setPanel(false); afterTopicChange(); }} />}
    {selectionAsk && (
      <button
        type="button"
        className="side-thread-sel-pill"
        aria-label="分支追问选中内容"
        title="分支追问选中内容"
        style={{ left: selectionAsk.x, top: selectionAsk.y, padding: '6px', width: 28, height: 28, display: 'grid', placeItems: 'center' }}
        onMouseDown={e => e.preventDefault()}
        onClick={() => {
          openSideThread({ message: selectionAsk.message, excerpt: selectionAsk.excerpt });
          setSelectionAsk(null);
          window.getSelection()?.removeAllRanges();
        }}
      >
        <GitBranch size={14} />
      </button>
    )}
    {sideThreads.map((st, idx) => (
      <SideThreadDrawer
        key={st._id}
        target={st}
        stackIndex={idx}
        zIndex={120 + idx}
        onFocus={() => focusSideThread(st._id)}
        projectId={gitProjectId}
        members={writers}
        recentMessages={messages}
        snapshot={snapshot}
        invoke={rawInvoke}
        onDocument={onDocument}
        onClose={() => closeSideThread(st._id)}
        onBringBack={(summary) => composer.update(prev => ({ ...prev, text: prev.text ? `${prev.text}\n\n${summary}` : summary }))}
      />
    ))}
  </Root>;
}
