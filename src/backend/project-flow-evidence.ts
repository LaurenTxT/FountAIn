import type {Evidence} from '../shared/project-flow';
import type {TimelineEvent} from '../shared/types';
import { observeTool } from '../shared/work-log';

export const eventCommand=(event:TimelineEvent)=>observeTool(event)?.command;
const exitCode=(event:TimelineEvent)=>observeTool(event)?.exitCode;
const failed=(event:TimelineEvent)=>observeTool(event)?.phase==='failed';
function completes(start:TimelineEvent,end:TimelineEvent){
  if(start.runId!==end.runId)return false;
  const s=observeTool(start),d=observeTool(end);
  if(!s||!d||!['completed','failed'].includes(d.phase))return false;
  if(s.nativeTurnId&&d.nativeTurnId&&s.nativeTurnId!==d.nativeTurnId)return false;
  return start.id===end.id||Boolean(s.toolCallId&&s.toolCallId===d.toolCallId);
}

/** Decode one serialized argv value, including adjacent quoted segments. Never evaluate shell syntax. */
function quotedArgument(input:string):string|undefined {
  let body='',quote='',index=0;
  for(;index<input.length;index++){
    const char=input[index];
    if(quote==="'"){if(char==="'")quote='';else body+=char;continue;}
    if(quote==='"'){
      if(char==='"'){quote='';continue;}
      if(char==='\\'&&index+1<input.length&&['"','\\','$','\x60','\n'].includes(input[index+1])){
        const escaped=input[++index];if(escaped!=='\n')body+=escaped;
      }else body+=char;
      continue;
    }
    if(/\s/.test(char))break;
    if([';', '&', '|', '<', '>', '(', ')'].includes(char))return;
    if(char==="'"||char==='"'){quote=char;continue;}
    if(char==='\\'){
      if(index+1===input.length)return;
      const escaped=input[++index];if(escaped!=='\n')body+=escaped;
    }else body+=char;
  }
  if(quote||input.slice(index).trim())return;
  return body;
}

/** Remove only recognized launch wrappers; inner command bytes remain exact. */
function unwrapCommand(command:string):string|undefined {
  const executable=command.match(/^\s*(?:"([^"]+)"|'([^']+)'|([^\s'"]+))\s+([\s\S]+)$/);
  if(!executable)return;
  const shell=(executable[1]??executable[2]??executable[3]).split(/[\\/]/).at(-1)?.toLowerCase();
  let rest=executable[4],flag:RegExpExecArray|null;
  if(['powershell','powershell.exe','pwsh','pwsh.exe'].includes(shell??'')){
    while((flag=/^-(?:NoProfile|NoLogo|NonInteractive)\s+/i.exec(rest)))rest=rest.slice(flag[0].length);
    flag=/^-Command\s+/i.exec(rest);
  }else if(['cmd','cmd.exe'].includes(shell??'')){
    while((flag=/^\/(?:d|s)\s+/i.exec(rest)))rest=rest.slice(flag[0].length);
    flag=/^\/c\s+/i.exec(rest);
  }else if(['bash','bash.exe','sh','sh.exe'].includes(shell??'')){
    flag=/^(?:--login\s+)?-(?:lc|c)\s+/.exec(rest);
  }else return;
  if(!flag)return;
  const body=rest.slice(flag[0].length);
  return body.startsWith("'")||body.startsWith('"')?quotedArgument(body):body;
}
function commandForMatching(command:string):string {
  for(let depth=0;depth<8;depth++){
    const body=unwrapCommand(command);if(body===undefined||body===command)break;
    command=body;
  }
  return command;
}
function normalizedCommandBody(command:string):string {
  return commandForMatching(command)
    .trim()
    .replace(/^(?:cd|set-location)\s+(?:\/d\s+)?(?:"[^"]*"|'[^']*'|[^\s;&]+)\s*(?:&&|;)\s*/i, '')
    .replace(/\\/g, '/')
    .replace(/\s+/g, ' ');
}

/** Match a summarized heredoc only when an event reference or a unique output name identifies its invocation. */
function summarizedHeredocStart(evidence: Evidence, events: TimelineEvent[]) {
  const reported = evidence.command && commandForMatching(evidence.command).trim();
  const header = reported && /^([^\r\n]+?<<-?\s*(['"]?)[A-Za-z_][\w-]*\2)(?:\s+[（(]([^\r\n]*)[）)])?$/.exec(reported);
  if (!header) return [];
  const outputNames = [...new Set(header[3]?.match(/[A-Za-z0-9_.-]+\.(?:txt|json|csv|md|log)\b/gi) ?? [])];
  const candidates = events.filter(event => {
    const native = eventCommand(event);
    if (!native) return false;
    const body = commandForMatching(native);
    return body.includes('\n') && normalizedCommandBody(body.split(/\r?\n/, 1)[0]) === normalizedCommandBody(header[1]);
  });
  const referenced = candidates.filter(start => events.some(end =>
    completes(start, end) && (evidence.eventIds.includes(start.id) || evidence.eventIds.includes(end.id)),
  ));
  if (referenced.length) return referenced.length === 1 ? referenced : [];
  if (!outputNames.length) return [];
  const identified = candidates.filter(start => {
    const literals = new Set((eventCommand(start) ?? '').match(/[A-Za-z0-9_.-]+\.(?:txt|json|csv|md|log)\b/gi) ?? []);
    return outputNames.every(name => literals.has(name));
  });
  return identified.length === 1 ? identified : [];
}

/** A completed shell tool call may generate a script and run it on its last line. */
function summarizedPythonStart(evidence: Evidence, events: TimelineEvent[]) {
  const reported = evidence.command && commandForMatching(evidence.command).trim();
  const match = reported && /^(python(?:3|\.exe)?\s+(?:-I\s+)?[\w./\\-]+\.py)(?:\s*[（(](?:脚本|说明|校验|输出|script|note)\s*[：:][^\r\n]*[）)])?$/i.exec(reported);
  if (!match) return [];
  const expected = normalizedCommandBody(match[1]);
  const matches = events.filter(event => {
    const native = eventCommand(event);
    if (!native) return false;
    if (normalizedCommandBody(native) === expected) return true;
    const lines = commandForMatching(native).trimEnd().split(/\r?\n/);
    const shellHeader = lines[0]?.match(/(?:^|&&\s*)cat\s+>\s*([\w./\\-]+\.py)\s+<<\s*(['"]?)([A-Za-z_]\w*)\2\s*$/);
    return lines.length >= 4 && shellHeader && lines.at(-2) === shellHeader[3] &&
      expected.endsWith(' ' + shellHeader[1].replace(/\\/g, '/')) &&
      normalizedCommandBody(lines.at(-1)!) === expected;
  });
  const referenced = matches.filter(start => events.some(end =>
    completes(start, end) && (evidence.eventIds.includes(start.id) || evidence.eventIds.includes(end.id)),
  ));
  if (referenced.length) return referenced.length === 1 ? referenced : [];
  return matches.length === 1 ? matches : [];
}

/** Match a multi-line command abbreviated with "..." or "…" when all literal fragments appear in order. */
function summarizedEllipsisStart(evidence: Evidence, events: TimelineEvent[]) {
  const reported = evidence.command && normalizedCommandBody(evidence.command);
  if (!reported || !/(?:\.\.\.|…)/.test(reported)) return [];
  const parts = reported.split(/\s*(?:\.\.\.|…)\s*/).map(p => p.trim()).filter(Boolean);
  if (parts.length < 2) return [];
  const totalChars = parts.reduce((sum, p) => sum + p.replace(/\s+/g, '').length, 0);
  if (totalChars < 12) return [];
  const matches = events.filter(event => {
    const native = eventCommand(event);
    if (!native) return false;
    const body = normalizedCommandBody(native);
    let cursor = 0;
    for (const part of parts) {
      const idx = body.indexOf(part, cursor);
      if (idx === -1) return false;
      cursor = idx + part.length;
    }
    return true;
  });
  const referenced = matches.filter(start => events.some(end =>
    completes(start, end) && (evidence.eventIds.includes(start.id) || evidence.eventIds.includes(end.id)),
  ));
  if (referenced.length) return referenced;
  return matches.length === 1 ? matches : [];
}

/** A prose description may cite a completed invocation directly. */
function proseCommandFallback(evidence: Evidence, events: TimelineEvent[]) {
  const reported = typeof evidence.command === 'string' ? evidence.command.trim() : '';
  if (!reported || !evidence.eventIds.length || !/[\u4e00-\u9fff]{4,}/.test(reported) ||
    /<<|^\s*(?:[\w./\\-]+\s+-|[\w./\\-]+\.(?:py|exe)\b)/i.test(reported)) return [];
  const commandStarts = events.filter(event => {
    const native = eventCommand(event);
    return typeof native === 'string' && events.some(end => completes(event, end));
  });
  return commandStarts.filter(start =>
    events.some(end => completes(start, end) && (evidence.eventIds.includes(start.id) || evidence.eventIds.includes(end.id))),
  );
}

/** Match a uniquely identifiable truncated command prefix, never a wholly different referenced command. */
function prefixCommandStart(evidence: Evidence, events: TimelineEvent[]) {
  const norm = typeof evidence.command === 'string' ? normalizedCommandBody(evidence.command) : '';
  if (!norm) return [];
  const commandStarts = events.filter(event => {
    const native = eventCommand(event);
    return typeof native === 'string' && events.some(end => completes(event, end));
  });
  if (!commandStarts.length) return [];
  if (norm.length >= 24 && !/<<|\b[\w./\\-]+\.py\b/i.test(norm)) {
    const prefixMatches = commandStarts.filter(start => {
      const body = normalizedCommandBody(eventCommand(start) ?? '');
      return body.startsWith(norm) || norm.startsWith(body) && body.length >= 24;
    });
    if (prefixMatches.length === 1) return prefixMatches;
  }
  return [];
}

/** Match a sub-command extracted from a completed compound command (chained with &&, ||, ; or newlines). */
function compoundSubcommandStart(evidence: Evidence, events: TimelineEvent[]) {
  const norm = typeof evidence.command === 'string' ? normalizedCommandBody(evidence.command) : '';
  if (!norm || norm.length < 12 || norm.includes('<<')) return [];
  const commandStarts = events.filter(event => {
    const native = eventCommand(event);
    return typeof native === 'string' && events.some(end => completes(event, end));
  });
  if (!commandStarts.length) return [];
  const reportedParts = (evidence.command ?? '').split(/\r?\n|\s*(?:&&|\|\||;)\s*/).map(s => normalizedCommandBody(s)).filter(Boolean);
  const matches = commandStarts.filter(start => {
    const raw = commandForMatching(eventCommand(start) ?? '');
    const fullNorm = normalizedCommandBody(raw);
    if (fullNorm.includes(norm)) return true;
    const segments = raw.split(/\r?\n|\s*(?:&&|\|\||;)\s*/).map(s => normalizedCommandBody(s)).filter(Boolean);
    if (segments.some(seg => seg === norm)) return true;
    if (reportedParts.length >= 2) {
      let cursor = 0;
      for (const part of reportedParts) {
        const idx = fullNorm.indexOf(part, cursor);
        if (idx === -1) return false;
        cursor = idx + part.length;
      }
      return true;
    }
    return false;
  });
  const referenced = matches.filter(start =>
    events.some(end => completes(start, end) && (evidence.eventIds.includes(start.id) || evidence.eventIds.includes(end.id))),
  );
  if (referenced.length) return referenced;
  return matches.length === 1 ? matches : [];
}

/** Command completion and the member's exit-code claim are independent observations. */
export function bindFlowEvidence(evidence:Evidence[],allEvents:TimelineEvent[],runIds:string[]):Evidence[]{
  const events=allEvents.filter(e=>runIds.includes(e.runId)&&e.fidelity==='native'&&['tool','output'].includes(e.kind));
  const runHasCompletedCommands=events.some(start=>typeof eventCommand(start)==='string'&&events.some(end=>completes(start,end)&&!failed(end)));
  return evidence.map(e=>{
    if(e.kind!=='command'&&!e.commandKindInferred)return {...e,eventIds:e.eventIds.filter(id=>events.some(event=>event.id===id)),source:e.eventIds.some(id=>events.some(event=>event.id===id))?'observed':'reported'};
    const command=typeof e.command==='string'?commandForMatching(e.command):undefined;
    const norm=typeof e.command==='string'?normalizedCommandBody(e.command):undefined;
    const exactStarts=events.filter(event=>{const native=eventCommand(event);return typeof native==='string'&&command!==undefined&&commandForMatching(native)===command;});
    const normalizedStarts=exactStarts.length?exactStarts:events.filter(event=>{const native=eventCommand(event);return typeof native==='string'&&norm!==undefined&&norm.length>0&&normalizedCommandBody(native)===norm;});
    const heredocStarts = normalizedStarts.length ? [] : summarizedHeredocStart(e, events);
    const pythonStarts = normalizedStarts.length || heredocStarts.length ? [] : summarizedPythonStart(e, events);
    const ellipsisStarts = normalizedStarts.length || heredocStarts.length || pythonStarts.length ? [] : summarizedEllipsisStart(e, events);
    const proseStarts = normalizedStarts.length || heredocStarts.length || pythonStarts.length || ellipsisStarts.length ? [] : proseCommandFallback(e, events);
    const prefixStarts = normalizedStarts.length || heredocStarts.length || pythonStarts.length || ellipsisStarts.length || proseStarts.length ? [] : prefixCommandStart(e, events);
    const starts = normalizedStarts.length ? normalizedStarts
      : heredocStarts.length ? heredocStarts
      : pythonStarts.length ? pythonStarts
      : ellipsisStarts.length ? ellipsisStarts
      : proseStarts.length ? proseStarts
      : prefixStarts.length ? prefixStarts
      : compoundSubcommandStart(e, events);
    const completed=events.filter(end=>starts.some(start=>completes(start,end)));
    const referenced=completed.filter(end=>e.eventIds.includes(end.id)||starts.some(start=>e.eventIds.includes(start.id)&&completes(start,end)));
    const candidates=referenced.length?referenced:completed;
    // Prefer a recorded matching invocation; otherwise keep a completion whose code is unavailable.
    const matching=e.exitCode===undefined?candidates:candidates.filter(event=>exitCode(event)===e.exitCode&&!(e.exitCode===0&&failed(event)));
    const unknown=candidates.filter(event=>exitCode(event)===undefined&&!(e.exitCode===0&&failed(event)));
    const selected=matching.length?matching:unknown.length?unknown:candidates,end=selected.at(-1),observed=end?exitCode(end):undefined;
    return {...e,eventIds:selected.map(event=>event.id),source:completed.length?'observed':'reported',
      ...(runHasCompletedCommands && !completed.length ? { runHasCompletedCommands: true } : {}),
      executionStatus:end?(failed(end)?'failed':'completed'):undefined,
      observedExitCode:observed,
      exitCodeSource:e.exitCode===undefined?undefined:observed===e.exitCode?'observed':'reported'};
  });
}
