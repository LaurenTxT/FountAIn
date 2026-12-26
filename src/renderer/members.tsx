import { createContext, useContext, useState, type CSSProperties, type SyntheticEvent } from 'react';
import type { AcpExecutor, MemberProfile, PermissionMember, PortraitTemplateId, ProviderInfo, RunSummary, Session } from '../shared/types';
import { BUILTIN_MEMBERS, PORTRAIT_SCALE, PORTRAIT_TEMPLATES, PROVIDER_NAMES } from '../shared/defaults';
import claudiaArt from './assets/members/claudia.webp';
import gptiaArt from './assets/members/gptia.webp';
import dsArt from './assets/members/ds.webp';
import geminiArt from './assets/members/gemini.webp';
import geminiChristmas from './assets/members/gemini-christmas.png';
import claudeChristmas from './assets/members/claude-christmas.png';
import codexChristmas from './assets/members/codex-christmas.png';
import dshChristmas from './assets/members/dsh-christmas.png';
import qwenArt from './assets/members/qwen.webp';
import kimiArt from './assets/members/kimi.webp';
import glmArt from './assets/members/glm.jpg';
import grokArt from './assets/members/grok.webp';
import minimaxArt from './assets/members/minimax.webp';

/** Built-in artwork and where the face sits in it (fractions of the artwork). */
const BUILTIN_ART: Record<PortraitTemplateId, { art: string; face: { x: number; y: number; zoom: number }; aspect: number }> = {
  claude: { art: claudiaArt, face: { x: 0.530, y: 0.098, zoom: 3.4 }, aspect: 1720 / 960 },
  codex: { art: gptiaArt, face: { x: 0.487, y: 0.113, zoom: 3.6 }, aspect: 1720 / 960 },
  dsh: { art: dsArt, face: { x: 0.498, y: 0.144, zoom: 3.2 }, aspect: 1344 / 750 },
  gemini: { art: geminiArt, face: { x: 0.50, y: 0.158, zoom: 3.4 }, aspect: 1720 / 960 },
  qwen: { art: qwenArt, face: { x: 0.51, y: 0.135, zoom: 3.5 }, aspect: 1433 / 800 },
  kimi: { art: kimiArt, face: { x: 0.51, y: 0.145, zoom: 3.5 }, aspect: 1433 / 800 },
  glm: { art: glmArt, face: { x: 0.51, y: 0.14, zoom: 3.5 }, aspect: 1024 / 576 },
  grok: { art: grokArt, face: { x: 0.56, y: 0.21, zoom: 3.6 }, aspect: 1433 / 800 },
  minimax: { art: minimaxArt, face: { x: 0.47, y: 0.135, zoom: 3.4 }, aspect: 1433 / 800 },
};
const CHRISTMAS_ART: Partial<typeof BUILTIN_ART> = {
  gemini: { art: geminiChristmas, aspect: 1.5, face: { x: .51, y: .169, zoom: 4.1 } },
  claude: { art: claudeChristmas, aspect: 1.5, face: { x: .49, y: .139, zoom: 4.6 } },
  codex: { art: codexChristmas, aspect: 1.5, face: { x: .55, y: .178, zoom: 4.6 } },
  dsh: { art: dshChristmas, aspect: 1.5, face: { x: .485, y: .159, zoom: 4.2 } },
};
export function hasChristmasSkin(card: MemberProfile) {
  const key = inferArtKey(card);
  return !!key && !!CHRISTMAS_ART[key];
}
const ART_MATCHERS: [PortraitTemplateId, RegExp][] = [
  ['claude', /claude|claudia|anthropic/i],
  ['codex', /\bcodex\b|chatgpt|gptia|\bgpt\b|openai/i],
  ['dsh', /\bdsh\b|deepseek|\bds\b/i],
  ['gemini', /gemini|google/i],
  ['qwen', /qwen|qoder|千问|通义/i],
  ['kimi', /kimi|moonshot|月之暗面/i],
  ['glm', /glm|zcode|z\.?ai|zhipu|智谱|bigmodel/i],
  ['grok', /grok|\bxai\b|x\.ai/i],
  ['minimax', /minimax|minmax|海螺|abab/i],
];
/** Resolve a member's shipped portrait template from explicit choice, built-in id, or executor/name match. */
export function inferArtKey(card: Pick<MemberProfile, 'id' | 'executor' | 'name' | 'model' | 'templateId'>): PortraitTemplateId | undefined {
  if (card.templateId && card.templateId in BUILTIN_ART) return card.templateId;
  if (card.id in BUILTIN_ART) return card.id as PortraitTemplateId;
  const haystacks = [card.executor, PROVIDER_NAMES[card.executor], card.name, card.model, card.id].filter(Boolean).join(' ');
  for (const [key, pattern] of ART_MATCHERS) if (pattern.test(haystacks)) return key;
  return undefined;
}
export const assetUrl = (file: string) => `fountain-asset://local/${encodeURIComponent(file)}`;

/** A teammate as the interface shows them: their card merged with built-in art and defaults. */
export interface TeamMember {
  id: string; executor: PermissionMember; name: string; product: string; motto: string; color: string;
  /** Full portrait (built-in art or an uploaded image); absent means an initial is shown. */
  art?: string; aspect?: number; seasonalArt?: boolean;
  /** A separate avatar image: fills the circle, or follows avatarFace when the user framed it. */
  avatarImage?: string; avatarFace?: { x: number; y: number; zoom: number };
  face: { x: number; y: number; zoom: number };
  userTitle?: string; persona?: string; memory?: string; model?: string; effort?: string;
  builtIn: boolean; card: MemberProfile; catalogId?: AcpExecutor['catalogId'];
}

export function buildTeam(profiles: MemberProfile[], executors: AcpExecutor[] = []): TeamMember[] {
  return profiles.map(card => {
    const artKey = inferArtKey(card);
    const builtIn = artKey ? BUILTIN_ART[artKey] : undefined;
    const templateMeta = artKey ? PORTRAIT_TEMPLATES.find(item => item.id === artKey) : undefined;
    const seasonal = card.portraitSkin === 'christmas' && artKey ? CHRISTMAS_ART[artKey] : undefined;
    const art = seasonal?.art ?? (card.portrait ? assetUrl(card.portrait) : builtIn?.art);
    const displayName = /^codex$/i.test(card.name.trim()) ? 'ChatGPT' : card.name;
    return {
      id: card.id, executor: card.executor, name: displayName, product: PROVIDER_NAMES[card.executor], motto: card.motto ?? templateMeta?.motto ?? '',
      color: card.color ?? BUILTIN_MEMBERS.find(member => member.id === card.id)?.color ?? templateMeta?.color ?? '#8a6a52',
      art, seasonalArt: !!seasonal, aspect: seasonal?.aspect ?? (card.portrait ? undefined : builtIn?.aspect), avatarImage: card.avatar ? assetUrl(card.avatar) : undefined, avatarFace: card.avatar ? card.avatarFace : undefined,
      face: (seasonal ? card.christmasFraming?.face ?? seasonal.face : card.face) ?? (card.portrait ? { x: 0.5, y: 0.15, zoom: 3 } : builtIn?.face ?? { x: 0.5, y: 0.15, zoom: 3 }),
      userTitle: card.userTitle, persona: card.persona, memory: card.memory, model: card.model, effort: card.effort,
      builtIn: Boolean(card.builtIn), card, catalogId: executors.find(executor => executor.id === card.executor)?.catalogId,
    };
  });
}

/** The seat kept for teammates who are not connected yet. */
export const GEMINI_SEAT: TeamMember = {
  id: 'gemini', executor: 'claude', name: 'Gemini', product: '尚未接入', motto: '星星还在路上，很快见。', color: '#a35bdb',
  art: geminiArt, aspect: BUILTIN_ART.gemini.aspect, face: BUILTIN_ART.gemini.face, builtIn: true,
  card: { id: 'gemini', executor: 'claude', name: 'Gemini' },
};

export interface Team {
  members: TeamMember[];
  get(id: string | undefined): TeamMember | undefined;
  /** The original identity of a session, including retained history of deleted cards. */
  ofSession(session: Pick<Session, 'provider' | 'memberId'> | undefined): TeamMember;
  /** The member who ran a turn (through its session). */
  ofRun(run: Pick<RunSummary, 'provider' | 'sessionId'>, sessions: Session[]): TeamMember;
}
const defaultArtwork = buildTeam(BUILTIN_MEMBERS);
function displayFallback(id?:string):TeamMember {
  return defaultArtwork.find(member=>member.id===id)??buildTeam([{id:id??'unknown',executor:'claude',name:id??'成员'}])[0];
}
export function makeTeam(profiles: MemberProfile[], removedProfiles: MemberProfile[] = [], executors: AcpExecutor[] = []): Team {
  const members = buildTeam(profiles, executors);
  const historical = buildTeam(removedProfiles, executors);
  const get = (id: string | undefined) => members.find(member => member.id === id) ?? historical.find(member => member.id === id) ?? (id === 'gemini' ? GEMINI_SEAT : undefined);
  const ofSession: Team['ofSession'] = session => {
    if(!session)return members[0]??displayFallback();
    const member=get(session.memberId??session.provider)??displayFallback(session.memberId??session.provider);
    return member.executor===session.provider?member:{...member,executor:session.provider as PermissionMember,product:PROVIDER_NAMES[session.provider],card:{...member.card,executor:session.provider as PermissionMember}};
  };
  return { members, get, ofSession, ofRun: (run, sessions) => ofSession(sessions.find(session => session.id === run.sessionId) ?? { provider: run.provider }) };
}
const TeamContext = createContext<Team>(makeTeam(BUILTIN_MEMBERS));
export const TeamProvider = TeamContext.Provider;
export const useTeam = () => useContext(TeamContext);
export const memberIdOf = (session: Pick<Session, 'provider' | 'memberId'>) => session.memberId ?? session.provider;

/** Per-member colour classes, generated so uploaded members get the same treatment as the built-ins. */
export function TeamColors({ team }: { team: Team }) {
  const css = [...team.members, GEMINI_SEAT].map(member => `.member-${CSS.escape(member.id)}{--m:${member.color}}`).join('\n');
  return <style>{css}</style>;
}

export type Mood = 'working' | 'waiting' | 'resting' | 'offline' | 'away';

/** The member's state in the room, derived only from real runs, approvals and probe results. */
export function moodOf(info: ProviderInfo | undefined, runs: RunSummary[], waitingOnUser: boolean, ready: boolean): Mood {
  if (waitingOnUser) return 'waiting';
  if (runs.some(run => ['running', 'stopping', 'queued'].includes(run.status) && !run.completedAt)) return 'working';
  if (!info) return 'away';
  return ready ? 'resting' : 'offline';
}
export const MOOD_TEXT: Record<Mood, string> = { working: '正在工作', waiting: '在等你回应', resting: '空闲中', offline: '还没准备好', away: '尚未检查' };

function Initial({ member }: { member: TeamMember }) {
  return <span className="avatar-initial">{[...member.name.trim()][0] ?? '?'}</span>;
}

/** Uploaded images can change shape; never reuse a previous image's measured aspect (height / width). */
function useImageAspect(src: string | undefined, known?: number, fallback = 1.6) {
  const [loaded, setLoaded] = useState<{ src?: string; aspect: number }>();
  const aspect = known ?? (loaded?.src === src ? loaded?.aspect : undefined) ?? fallback;
  function onLoad(event: SyntheticEvent<HTMLImageElement>) {
    const image = event.currentTarget;
    if (!known && image.naturalWidth) setLoaded({ src, aspect: image.naturalHeight / image.naturalWidth });
  }
  return { aspect, onLoad };
}

/** Face avatar: an uploaded avatar as-is, else a crop of the portrait, else the member's initial. */
export function Avatar({ id, member: given, size = 36, mood, ring = true, className = '' }: { id?: string; member?: TeamMember; size?: number; mood?: Mood; ring?: boolean; className?: string }) {
  const team = useTeam();
  const member = given ?? team.get(id) ?? displayFallback(id);
  const framed = member.avatarImage ? member.avatarFace : member.face;
  const { aspect, onLoad } = useImageAspect(member.avatarImage ?? member.art, member.avatarImage ? undefined : member.aspect, member.avatarImage ? 1 : 1.6);
  const style = { '--size': `${size}px`, ...(framed ? { '--fx': framed.x, '--fy': framed.y, '--zoom': framed.zoom } : {}), '--aspect': aspect } as CSSProperties;
  return <span className={`avatar member-${member.id} ${ring ? 'ringed' : ''} ${mood ? `mood-${mood}` : ''} ${className}`} style={style} aria-hidden="true">
    <span className="avatar-face">
      {member.avatarImage ? <img className={framed ? 'uploaded' : 'avatar-cover'} src={member.avatarImage} alt="" draggable={false} onLoad={onLoad} />
        : member.art ? <img className={member.seasonalArt ? 'seasonal-avatar' : member.card.portrait ? 'uploaded' : undefined} src={member.art} alt="" draggable={false} onLoad={onLoad} />
        : <Initial member={member} />}
    </span>
    {mood && <span className="avatar-status" />}
  </span>;
}

/** Full-body artwork on a paper card; the white background multiplies into the card tint. */
export function Portrait({ id, member: given, className = '' }: { id?: string; member?: TeamMember; className?: string }) {
  const team = useTeam();
  const member = given ?? team.get(id) ?? displayFallback(id);
  const { aspect, onLoad } = useImageAspect(member.art, member.aspect);
  const offset = member.seasonalArt ? member.card.christmasFraming?.offset : member.card.portraitOffset;
  const scale = member.seasonalArt ? member.card.christmasFraming?.scale : member.card.portraitScale;
  const adjusted = scale !== undefined || offset !== undefined;
  const style = { '--portrait-scale': scale ?? PORTRAIT_SCALE.default, '--portrait-aspect': aspect, '--px': offset?.x ?? 0, '--py': offset?.y ?? 0 } as CSSProperties;
  return <span className={`portrait member-${member.id} ${member.art ? '' : 'empty'} ${member.card.portrait ? 'uploaded' : ''} ${adjusted ? 'adjusted' : ''} ${member.seasonalArt ? 'seasonal-portrait' : ''} ${className}`} style={style} aria-hidden="true">
    {member.art ? <img src={member.art} alt="" draggable={false} onLoad={onLoad} /> : <span className="portrait-initial">{[...member.name.trim()][0] ?? '?'}</span>}
  </span>;
}

/** The user's own avatar: an uploaded picture, else the first character of their name. */
export function UserAvatar({ name, avatar, size = 30 }: { name: string; avatar?: string; size?: number }) {
  return <span className="avatar user-avatar" style={{ '--size': `${size}px` } as CSSProperties} aria-hidden="true">
    <span className="avatar-face">{avatar ? <img className="avatar-cover" src={assetUrl(avatar)} alt="" draggable={false} /> : <span className="avatar-initial">{[...name.trim()][0] ?? '我'}</span>}</span>
  </span>;
}
