import { createElement, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { copyText } from './ui';
import { projectFileLink } from '../shared/round-results';

if (typeof document !== 'undefined' && !(window as unknown as Record<string, unknown>).__fountainKatexCopyHooked) {
  (window as unknown as Record<string, unknown>).__fountainKatexCopyHooked = true;
  document.addEventListener('copy', (ev) => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const commonEl = range.commonAncestorContainer instanceof HTMLElement
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
    if (!commonEl) return;
    const singleMath = commonEl.closest('[data-tex]') as HTMLElement | null;
    if (singleMath?.dataset.tex) {
      ev.clipboardData?.setData('text/plain', singleMath.dataset.tex);
      ev.preventDefault();
      return;
    }
    const frag = range.cloneContents();
    const mathNodes = frag.querySelectorAll('[data-tex]');
    if (!mathNodes.length) return;
    mathNodes.forEach(node => {
      const tex = (node as HTMLElement).dataset.tex;
      if (tex) node.replaceWith(document.createTextNode(tex));
    });
    const out = frag.textContent;
    if (out) {
      ev.clipboardData?.setData('text/plain', out);
      ev.preventDefault();
    }
  });
}

function renderKatex(tex: string, displayMode: boolean, key: string): ReactNode {
  try {
    const html = katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: 'html',
    });
    return (
      <span
        key={key}
        data-tex={displayMode ? `$$${tex}$$` : `$${tex}$`}
        className={displayMode ? 'md-math md-math-display md-katex-display' : 'md-math md-katex-inline'}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  } catch {
    return (
      <span key={key} className={displayMode ? 'md-math md-math-display' : 'md-math'}>
        {renderLatexNodes(tex, key)}
      </span>
    );
  }
}

// Member output is rendered as React nodes only. No HTML from a member is ever parsed or executed.

type ListItem = { text: string; children?: ListBlock[] };
type ListBlock = { type: 'list'; ordered: boolean; start?: number; items: ListItem[] };

type Block =
  | { type: 'code'; lang: string; text: string }
  | { type: 'heading'; level: number; text: string }
  | ListBlock
  | { type: 'quote'; text: string }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'rule' }
  | { type: 'paragraph'; text: string };

const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d{1,3}[.)])\s+/;
const ANY_LIST_ITEM = /^(\s*)(?:([-*+])|(\d{1,3})[.)])\s+(.*)$/;
function lineIndent(line: string): number {
  const m = line.match(/^(\s*)/);
  return m ? m[1].replace(/\t/g, '  ').length : 0;
}
function parseListBlock(lines: string[], startIndex: number): { block: ListBlock; nextIndex: number } {
  const firstMatch = lines[startIndex].match(ANY_LIST_ITEM)!;
  const baseIndent = firstMatch[1].replace(/\t/g, '  ').length;
  const ordered = Boolean(firstMatch[3]);
  const start = ordered ? Number(firstMatch[3]) : undefined;
  const items: ListItem[] = [];
  let index = startIndex;

  while (index < lines.length) {
    const raw = lines[index];
    if (!raw.trim()) {
      // Look ahead past blank lines to see if this list or a nested child continues
      let look = index;
      while (look < lines.length && !lines[look].trim()) look++;
      if (look >= lines.length) break;
      const nextMatch = lines[look].match(ANY_LIST_ITEM);
      const nextInd = lineIndent(lines[look]);
      if (nextMatch && nextInd === baseIndent && Boolean(nextMatch[3]) === ordered) {
        index = look;
        continue;
      }
      if (items.length && nextInd > baseIndent) {
        if (!nextMatch) items[items.length - 1].text += '\n';
        index = look;
        continue;
      }
      break;
    }

    const match = raw.match(ANY_LIST_ITEM);
    const ind = lineIndent(raw);
    if (match && ind === baseIndent && Boolean(match[3]) === ordered) {
      items.push({ text: match[4] });
      index++;
      continue;
    }
    if (items.length && match && ind > baseIndent) {
      const sub = parseListBlock(lines, index);
      const last = items[items.length - 1];
      (last.children ??= []).push(sub.block);
      index = sub.nextIndex;
      continue;
    }
    if (items.length && ind > baseIndent) {
      items[items.length - 1].text += '\n' + raw.trim();
      index++;
      continue;
    }
    break;
  }

  return { block: { type: 'list', ordered, ...(start && start !== 1 ? { start } : {}), items }, nextIndex: index };
}
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
function cells(line: string): string[] {
  const source = line.trim().replace(/^\||\|$/g, '');
  // Table separators must not split absolute values in math or pipes in code.
  const protectedToken = /(`+)([\s\S]+?)\1|\$\$([^$]+?)\$\$|\\\[([\s\S]+?)\\\]|(?<!\\)\$([^$\n]+?)\$(?!\d)|\\\(([^\n]+?)\\\)/g;
  let token = protectedToken.exec(source), cell = '';
  const result: string[] = [];
  for (let i = 0; i < source.length;) {
    if (token && i === token.index) { cell += token[0].replace(/\\\|/g, '|'); i += token[0].length; token = protectedToken.exec(source); continue; }
    if (source[i] === '\\' && i + 1 < source.length) {
      cell += source[i + 1] === '|' ? '|' : source.slice(i, i + 2); i += 2; continue;
    }
    if (source[i] === '|') { result.push(cell.trim()); cell = ''; } else cell += source[i];
    i++;
  }
  result.push(cell.trim());
  return result;
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const fence = line.match(/^\s*(`{3,}|~{3,})\s*([^\s`]*)/);
    if (fence) {
      const body: string[] = []; index++;
      while (index < lines.length && !lines[index].trim().startsWith(fence[1])) body.push(lines[index++]);
      index++; blocks.push({ type: 'code', lang: fence[2] ?? '', text: body.join('\n') }); continue;
    }
    if (!line.trim()) { index++; continue; }
    // Multi-line \[ ... \] or $$ ... $$ display math blocks (prevent internal `*` or blank lines from splitting the formula)
    const mathFence = line.match(/^\s*(\\\[|\$\$)\s*(.*)$/);
    if (mathFence) {
      const open = mathFence[1];
      const close = open === '\\[' ? '\\]' : '$$';
      const rest = mathFence[2] ?? '';
      if (rest.includes(close)) {
        const inner = rest.slice(0, rest.indexOf(close)).trim();
        const after = rest.slice(rest.indexOf(close) + close.length).trim();
        blocks.push({ type: 'paragraph', text: after ? `$$${inner}$$ ${after}` : `$$${inner}$$` });
        index++;
        continue;
      }
      const mathLines: string[] = rest ? [rest] : [];
      index++;
      while (index < lines.length) {
        const cur = lines[index];
        const closePos = cur.indexOf(close);
        if (closePos >= 0) {
          const beforeClose = cur.slice(0, closePos).trim();
          if (beforeClose) mathLines.push(beforeClose);
          index++;
          break;
        }
        mathLines.push(cur);
        index++;
      }
      blocks.push({ type: 'paragraph', text: `$$${mathLines.join(' ').trim()}$$` });
      continue;
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) { blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] }); index++; continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { blocks.push({ type: 'rule' }); index++; continue; }
    if (line.includes('|') && index + 1 < lines.length && TABLE_DIVIDER.test(lines[index + 1])) {
      const header = cells(line); const rows: string[][] = []; index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) rows.push(cells(lines[index++]));
      blocks.push({ type: 'table', header, rows }); continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      const body: string[] = [];
      while (index < lines.length && /^\s{0,3}>/.test(lines[index])) body.push(lines[index++].replace(/^\s{0,3}>\s?/, ''));
      blocks.push({ type: 'quote', text: body.join('\n') }); continue;
    }
    if (LIST_ITEM.test(line)) {
      const parsed = parseListBlock(lines, index);
      blocks.push(parsed.block);
      index = parsed.nextIndex;
      continue;
    }
    const body: string[] = [];
    while (index < lines.length && lines[index].trim() && !/^\s*(`{3,}|~{3,})/.test(lines[index]) && !/^\s{0,3}#{1,6}\s/.test(lines[index]) && !LIST_ITEM.test(lines[index]) && !/^\s{0,3}>/.test(lines[index])) body.push(lines[index++]);
    if (!body.length) body.push(lines[index++]);
    blocks.push({ type: 'paragraph', text: body.join('\n') });
  }
  return blocks;
}

const LATEX_SYMBOLS: Record<string, string> = {
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡', sim: '∼',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐', iff: '⇔', Leftrightarrow: '⇔', mapsto: '↦',
  longrightarrow: '⟶', longleftarrow: '⟵', longleftrightarrow: '⟷',
  Longrightarrow: '⟹', Longleftarrow: '⟸', Longleftrightarrow: '⟺', longmapsto: '⟼',
  gets: '←', impliedby: '⇐',
  in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', subsetneq: '⊊', subsetneqq: '⫋', nsubseteq: '⊈', supset: '⊃', supseteq: '⊇', supsetneq: '⊋', supsetneqq: '⫌', nsupseteq: '⊉', cup: '∪', cap: '∩', setminus: '∖',
  emptyset: '∅', varnothing: '∅', forall: '∀', exists: '∃', nexists: '∄', neg: '¬', lnot: '¬', not: '¬', land: '∧', lor: '∨',
  sqcup: '⊔', sqcap: '⊓', bigcup: '⋃', bigcap: '⋂', star: '⋆', circ: '∘', vdash: '⊢', dashv: '⊣',
  implies: '⇒', leftrightarrow: '↔', lvert: '|', rvert: '|',
  times: '×', cdot: '·', pm: '±', mp: '∓', div: '÷', infty: '∞', partial: '∂', nabla: '∇',
  sum: '∑', prod: '∏', int: '∫', sqrt: '√', langle: '⟨', rangle: '⟩', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋',
  dots: '…', ldots: '…', cdots: '⋯', vdots: '⋮', mid: '∣',
  quad: '\u2003', qquad: '\u2003\u2003', enspace: '\u2002', thinspace: '\u2009',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
  theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', varkappa: 'ϰ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  oplus: '⊕', otimes: '⊗', bot: '⊥', top: '⊤', perp: '⊥', parallel: '∥', models: '⊨', cong: '≅', simeq: '≃', asymp: '≍', doteq: '≐', triangleq: '≜', propto: '∝', therefore: '∴', because: '∵',
  ast: '∗', bullet: '•', dagger: '†', ddagger: '‡', angle: '∠', triangle: '△', ell: 'ℓ', hbar: 'ℏ', prime: '′', colon: ':',
  ll: '≪', gg: '≫', prec: '≺', succ: '≻', preceq: '≼', succeq: '≽',
  iint: '∬', iiint: '∭', oint: '∮', ddots: '⋱',
  lVert: '‖', rVert: '‖', Vert: '‖', vert: '|',
  uparrow: '↑', downarrow: '↓', updownarrow: '↕', Uparrow: '⇑', Downarrow: '⇓', nearrow: '↗', searrow: '↘', swarrow: '↙', nwarrow: '↖',
  sin: 'sin', cos: 'cos', tan: 'tan', cot: 'cot', sec: 'sec', csc: 'csc',
  arcsin: 'arcsin', arccos: 'arccos', arctan: 'arctan',
  sinh: 'sinh', cosh: 'cosh', tanh: 'tanh', coth: 'coth', sinc: 'sinc',
  exp: 'exp', log: 'log', ln: 'ln', lg: 'lg', arg: 'arg', deg: 'deg', det: 'det', dim: 'dim', ker: 'ker', hom: 'hom', Pr: 'Pr',
  Re: 'Re', Im: 'Im', sgn: 'sgn', rect: 'rect', tri: 'tri', rank: 'rank', tr: 'tr', diag: 'diag', span: 'span',
  min: 'min', max: 'max', lim: 'lim', liminf: 'lim inf', limsup: 'lim sup', sup: 'sup', inf: 'inf', argmax: 'arg max', argmin: 'arg min',
  gcd: 'gcd', lcm: 'lcm', mod: 'mod', bmod: 'mod', pmod: 'mod',
  left: '', right: '', big: '', Big: '', bigg: '', Bigg: '', bigl: '', bigr: '', Bigl: '', Bigr: '', biggl: '', biggr: '', Biggl: '', Biggr: '',
  mathbb: '', mathcal: '', mathfrak: '', mathscr: '', boldsymbol: '', bm: '', displaystyle: '', textstyle: '', scriptstyle: '', limits: '', nolimits: '',
};

const LATEX_LITERAL_ESCAPES: Record<string, string> = { '{': '\uE000', '}': '\uE001', '_': '\uE002', '^': '\uE003' };
const LATEX_LITERAL_VALUES = Object.fromEntries(Object.entries(LATEX_LITERAL_ESCAPES).map(([value, escaped]) => [escaped, value]));
// Members sometimes place a long-arrow command between separate inline formulas.
// Only text nodes are normalized, so literal code and Windows paths remain intact.
const PROSE_LONG_ARROW = /(?<![\w:\\/])\\(Longleftrightarrow|Longrightarrow|Longleftarrow|longleftrightarrow|longrightarrow|longleftarrow|longmapsto|Leftrightarrow|Rightarrow|Leftarrow|leftrightarrow|rightarrow|leftarrow|implies|iff|mapsto)\b/g;
const LATEX_ACCENTS: Record<string, string> = { tilde: '˜', widetilde: '˜', hat: 'ˆ', widehat: 'ˆ', vec: '→', ddot: '¨', breve: '˘', check: 'ˇ', acute: '´', grave: '`' };
const LATEX_TEXT_TAGS: Record<string, 'strong' | 'em' | 'code' | 'span'> = {
  textbf: 'strong', textit: 'em', emph: 'em', texttt: 'code',
  textrm: 'span', textsf: 'span', textnormal: 'span', textup: 'span', textsc: 'span',
};

function mathArgument(source: string, offset: number): { content: string; end: number } | undefined {
  let start = offset;
  while (/\s/.test(source[start] ?? '') && start < source.length) start++;
  if (start >= source.length) return undefined;
  if (source[start] !== '{') return { content: source[start], end: start + 1 };
  let depth = 1, end = start + 1;
  while (end < source.length) {
    if (source[end] === '{') depth++;
    else if (source[end] === '}' && --depth === 0) return { content: source.slice(start + 1, end), end: end + 1 };
    end++;
  }
  return undefined;
}

// Parse environments before simplifying braces or commands. In particular, an
// ampersand inside \text{...} is content rather than a column separator.
const ENV_NAMES = 'd?cases|bmatrix|pmatrix|vmatrix|Vmatrix|Bmatrix|smallmatrix|matrix|aligned|align\\*?|gathered|gather\\*?|array';
const ENV_TOKEN = new RegExp(`\\\\(begin|end)\\s*\\{(${ENV_NAMES})\\}|\\\\(begin|end)(${ENV_NAMES})\\b`, 'g');
function mathEnvironment(source: string) {
  const pattern = new RegExp(ENV_TOKEN.source, 'g');
  const opening = pattern.exec(source);
  if (!opening || (opening[1] ?? opening[3]) !== 'begin') return undefined;
  const envName = (opening[2] ?? opening[4])!;
  let depth = 1, closing: RegExpExecArray | null;
  while ((closing = pattern.exec(source))) {
    const kind = closing[1] ?? closing[3];
    const name = closing[2] ?? closing[4];
    if (name !== envName) continue;
    depth += kind === 'begin' ? 1 : -1;
    if (!depth) {
      let body = source.slice(opening.index + opening[0].length, closing.index);
      if (envName === 'array') body = body.replace(/^\s*\{[^{}]*\}/, '');
      return { start: opening.index, env: envName, body, end: pattern.lastIndex };
    }
  }
  return undefined;
}
function envRows(source: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '', braces = 0, environments = 0;
  const pushCell = () => { rows[rows.length - 1].push(cell.trim()); cell = ''; };
  const nestedToken = new RegExp(`^(?:\\\\(?:begin|end)\\s*\\{(?:${ENV_NAMES})\\}|\\\\(?:begin|end)(?:${ENV_NAMES})\\b)`);
  for (let i = 0; i < source.length;) {
    const rest = source.slice(i), token = rest.match(nestedToken);
    if (token) { environments += token[0].startsWith('\\begin') ? 1 : -1; cell += token[0]; i += token[0].length; continue; }
    if (rest.startsWith('\\\\') && braces === 0 && environments === 0) {
      pushCell(); rows.push([]); i += 2;
      const spacing = source.slice(i).match(/^\s*\[[^\]\n]*\]/);
      if (spacing) i += spacing[0].length;
      continue;
    }
    if (source[i] === '\\' && i + 1 < source.length) { cell += source.slice(i, i + 2); i += 2; continue; }
    if (source[i] === '{') braces++;
    if (source[i] === '}') braces--;
    if (source[i] === '&' && braces === 0 && environments === 0) { pushCell(); i++; continue; }
    cell += source[i++];
  }
  pushCell();
  return rows.filter(row => row.some(value => value.length));
}

function renderLatexNodes(expr: string, keyPrefix: string): ReactNode[] {
  const env = mathEnvironment(expr);
  if (env) {
    const rows = envRows(env.body);
    let node: ReactNode;
    if (env.env === 'cases' || env.env === 'dcases') {
      node = <span className="md-math-cases" key={`${keyPrefix}-cases`}>
        <svg className="md-math-cases-bracket" viewBox="0 0 16 100" preserveAspectRatio="none" aria-hidden="true"><path d="M15 1 C5 1 5 10 5 25 L5 40 Q5 50 1 50 Q5 50 5 60 L5 75 C5 90 5 99 15 99" fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke"/></svg>
        <span className="md-math-cases-rows">{rows.map((row, index) => <span className="md-math-cases-row" key={index}>{row.map((cell, column) => <span className="md-math-cases-cell" key={column}>{renderLatexNodes(cell, `${keyPrefix}-${index}-${column}`)}</span>)}</span>)}</span>
      </span>;
    } else if (/^(?:aligned|align\*?|gathered|gather\*?)$/.test(env.env)) {
      node = <span className="md-math-aligned" key={`${keyPrefix}-aligned`}>
        {rows.map((row, index) => <span className="md-math-aligned-row" key={index}>{row.map((cell, column) => <span className="md-math-aligned-cell" key={column}>{renderLatexNodes(cell, `${keyPrefix}-${index}-${column}`)}</span>)}</span>)}
      </span>;
    } else {
      const cols = Math.max(1, ...rows.map(r => r.length));
      const kind = env.env.replace(/\*$/, '');
      node = <span className={`md-math-matrix md-math-matrix-${kind}`} key={`${keyPrefix}-mat`}>
        <span className="md-math-matrix-grid" style={{ gridTemplateColumns: `repeat(${cols}, auto)` }}>
          {rows.flatMap((row, rIdx) => Array.from({ length: cols }, (_, cIdx) => (
            <span className="md-math-matrix-cell" key={`${rIdx}-${cIdx}`}>
              {row[cIdx] ? renderLatexNodes(row[cIdx], `${keyPrefix}-${rIdx}-${cIdx}`) : ''}
            </span>
          )))}
        </span>
      </span>;
    }
    return [
      ...renderLatexNodes(expr.slice(0, env.start), `${keyPrefix}-before`),
      node,
      ...renderLatexNodes(expr.slice(env.end), `${keyPrefix}-after`),
    ];
  }
  const s = expr
    .replace(/\*\*([^*\n]+?)\*\*/g, '\\textbf{$1}')
    .replace(/\\(overline|underline|tilde|widetilde|hat|widehat|bar|vec|dot|ddot|breve|check|acute|grave)(?![a-zA-Z])\s*(\\[a-zA-Z]+|[^\s{}\\])/g, '\\$1{$2}')
    .replace(/\\(?:mathbf|boldsymbol|bm)(?![a-zA-Z])\s*\{([^{}]*)\}/g, '\\textbf{$1}')
    .replace(/\\(?:mathbf|boldsymbol|bm)(?![a-zA-Z])\s+([A-Za-z0-9])/g, '\\textbf{$1}')
    .replace(/\\(?:text|mathrm|operatorname|mathit|mathsf|mathtt|mathcal|mathbb)\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:mathrm|mathit|mathsf|mathtt|mathcal|mathbb)(?![a-zA-Z])\s+([A-Za-z0-9])/g, '$1')
    .replace(/\\xrightarrow\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g, '—$1→')
    .replace(/\\xleftarrow\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g, '←$1—')
    .replace(/\\([a-zA-Z]+)/g, (full, cmd: string) => (cmd in LATEX_SYMBOLS ? LATEX_SYMBOLS[cmd] : full))
    .replace(/\\([{}_^%$&#])/g, (_, literal: string) => LATEX_LITERAL_ESCAPES[literal] ?? literal)
    .replace(/\\[,;:! ]/g, ' ');

  const out: ReactNode[] = [];
  let i = 0;
  let buf = '';
  let k = 0;
  const flush = () => { if (buf) { out.push(buf); buf = ''; } };

  while (i < s.length) {
    const ch = s[i];
    if (ch in LATEX_LITERAL_VALUES) { buf += LATEX_LITERAL_VALUES[ch]; i++; continue; }
    if ('∑∏∫∮⋃⋂'.includes(ch)) {
      let p = i + 1;
      let sub: string | undefined;
      let sup: string | undefined;
      for (let pass = 0; pass < 2; pass++) {
        while (/\s/.test(s[p] ?? '') && p < s.length) p++;
        if (s[p] === '_' && sub === undefined) {
          const arg = mathArgument(s, p + 1);
          if (arg) { sub = arg.content; p = arg.end; continue; }
        } else if (s[p] === '^' && sup === undefined) {
          const arg = mathArgument(s, p + 1);
          if (arg) { sup = arg.content; p = arg.end; continue; }
        }
        break;
      }
      if (sub !== undefined || sup !== undefined) {
        flush();
        const id = `${keyPrefix}-op-${k++}`;
        out.push(
          <span key={id} className="md-math-bigop">
            {sup !== undefined && <span className="md-math-bigop-top">{renderLatexNodes(sup, `${id}-t`)}</span>}
            <span className="md-math-bigop-sym">{ch}</span>
            {sub !== undefined && <span className="md-math-bigop-bot">{renderLatexNodes(sub, `${id}-b`)}</span>}
          </span>
        );
        i = p; continue;
      }
    }
    const textStyle = s.slice(i).match(/^\\(textbf|textit|emph|texttt|textrm|textsf|textnormal|textup|textsc)(?![a-zA-Z])\s*(?=\{)/);
    if (textStyle) {
      const argument = mathArgument(s, i + textStyle[0].length);
      if (argument) {
        flush();
        const id = `${keyPrefix}-text-${k++}`, command = textStyle[1];
        out.push(createElement(LATEX_TEXT_TAGS[command], { key: id, className: `md-math-${command}` }, ...renderLatexNodes(argument.content, id)));
        i = argument.end; continue;
      }
    }
    const brace = s.slice(i).match(/^\\(underbrace|overbrace)\s*(?=\{)/);
    if (brace) {
      const body = mathArgument(s, i + brace[0].length);
      if (body) {
        flush();
        const over = brace[1] === 'overbrace';
        let end = body.end;
        while (/\s/.test(s[end] ?? '') && end < s.length) end++;
        const label = s[end] === (over ? '^' : '_') ? mathArgument(s, end + 1) : undefined;
        const id = `${keyPrefix}-brace-${k++}`;
        const annotation = label ? <span className="md-math-brace-label">{renderLatexNodes(label.content, `${id}-label`)}</span> : undefined;
        const mark = <svg className="md-math-brace-mark" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true"><path d="M1 1 Q1 6 8 6 H43 Q50 6 50 11 Q50 6 57 6 H92 Q99 6 99 1" fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke"/></svg>;
        out.push(<span key={id} className={`md-math-brace md-math-${brace[1]}`}>
          {over && <>{annotation}{mark}</>}
          <span className="md-math-brace-body">{renderLatexNodes(body.content, `${id}-body`)}</span>
          {!over && <>{mark}{annotation}</>}
        </span>);
        i = label?.end ?? body.end; continue;
      }
    }
    const frac = s.slice(i).match(/^\\(?:d|t)?frac\s*(?=\{)/);
    if (frac) {
      const num = mathArgument(s, i + frac[0].length);
      if (num) {
        let denStart = num.end;
        while (/\s/.test(s[denStart] ?? '') && denStart < s.length) denStart++;
        const den = mathArgument(s, denStart);
        if (den) {
          flush();
          const id = `${keyPrefix}-frac-${k++}`;
          out.push(<span key={id} className="md-math-frac"><span className="md-math-frac-num">{renderLatexNodes(num.content, `${id}-n`)}</span><span className="md-math-frac-den">{renderLatexNodes(den.content, `${id}-d`)}</span></span>);
          i = den.end; continue;
        }
      }
    }
    const boxed = s.slice(i).match(/^\\(?:boxed|fbox)\s*(?=\{)/);
    if (boxed) {
      const argument = mathArgument(s, i + boxed[0].length);
      if (argument) {
        flush();
        const id = `${keyPrefix}-box-${k++}`;
        out.push(<span key={id} className="md-math-boxed">{renderLatexNodes(argument.content, id)}</span>);
        i = argument.end; continue;
      }
    }
    const decoration = s.slice(i).match(/^\\(overline|underline|dot|tilde|widetilde|hat|widehat|bar|vec|ddot|breve|check|acute|grave)\s*\{/);
    if (decoration) {
      flush();
      let depth = 1, j = i + decoration[0].length;
      const start = j;
      while (j < s.length && depth > 0) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; if (depth > 0) j++; }
      if (depth === 0) {
        out.push(<span key={`${keyPrefix}-d-${k++}`} className={`md-math-${decoration[1]}`} data-math-accent={LATEX_ACCENTS[decoration[1]]}>{renderLatexNodes(s.slice(start, j), `${keyPrefix}-d-${k}`)}</span>);
        i = j + 1; continue;
      }
    }
    if ((ch === '_' || ch === '^') && i + 1 < s.length) {
      flush();
      const tag = ch === '_' ? 'sub' : 'sup';
      let content = '';
      if (s[i + 1] === '{') {
        let depth = 1;
        let j = i + 2;
        while (j < s.length && depth > 0) {
          if (s[j] === '{') depth++;
          else if (s[j] === '}') depth--;
          if (depth > 0) content += s[j];
          j++;
        }
        i = j;
      } else {
        content = s[i + 1];
        i += 2;
      }
      out.push(createElement(tag, { key: `${keyPrefix}-${k++}` }, ...renderLatexNodes(content, `${keyPrefix}-${k}`)));
      continue;
    }
    if (ch === '{' || ch === '}') {
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

const FILE_PATH_CODE = /^(?:(?:[\w.\-\u4e00-\u9fff]+[/\\])+[\w.\- \u4e00-\u9fff]*|[\w.\-\u4e00-\u9fff][\w.\- \u4e00-\u9fff]*\.(?:md|txt|pdf|docx?|pptx?|xlsx?|csv|json|ya?ml|toml|ini|env|py|ts|tsx|js|jsx|mjs|cjs|css|scss|html|xml|svg|png|jpe?g|webp|gif|sh|ps1|bat|c|cpp|h|hpp|java|rs|go|sql|ipynb|tex|bib|log))$/i;

function isFilePathCode(code: string): boolean {
  const trimmed = code.trim();
  if (!trimmed || trimmed.length > 200 || /[\r\n$`=<>|*?"]/.test(trimmed)) return false;
  if (/^https?:\/\//i.test(trimmed) || /^[/\\]+$/.test(trimmed)) return false;
  if (/[/\\]$/.test(trimmed)) return /^[\w.\-/\\\u4e00-\u9fff]+[/\\]$/.test(trimmed);
  if (/[/\\]/.test(trimmed)) {
    // Multi-segment path must have a file extension or explicit relative/drive prefix,
    // so prose/math slashes like `m/n`, `DFA/NFA`, `part1/2/3`, `L3_P19/P20`, `Q\F` are never treated as file links.
    const hasExt = /\.[A-Za-z0-9]{1,8}$/.test(trimmed);
    const hasExplicitPrefix = /^(?:\.\.?[/\\]|[A-Za-z]:[/\\])/.test(trimmed);
    if (!hasExt && !hasExplicitPrefix) return false;
  }
  return FILE_PATH_CODE.test(trimmed);
}

const UNICODE_SUB: Record<string, string> = {
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
  '₊': '+', '₋': '-', '₌': '=', '₍': '(', '₎': ')', 'ₐ': 'a', 'ₑ': 'e', 'ₒ': 'o', 'ₓ': 'x', 'ᵢ': 'i', 'ⱼ': 'j', 'ₖ': 'k', 'ₘ': 'm', 'ₙ': 'n',
};
const UNICODE_SUP: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
  '⁺': '+', '⁻': '-', '⁼': '=', '⁽': '(', '⁾': ')', 'ⁿ': 'n', 'ⁱ': 'i', 'ʲ': 'j', 'ᵗ': 't', 'ᵏ': 'k', 'ᵐ': 'm',
  'ᵃ': 'a', 'ᵇ': 'b', 'ᶜ': 'c', 'ᵈ': 'd', 'ᵉ': 'e', 'ᶠ': 'f', 'ᵍ': 'g', 'ᵒ': 'o', 'ᵖ': 'p', 'ʳ': 'r', 'ˢ': 's', 'ᵘ': 'u', 'ᵛ': 'v', 'ʷ': 'w', 'ˣ': 'x', 'ʸ': 'y', 'ᶻ': 'z',
};
const UNICODE_SUBSUP_RE = /([₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓᵢⱼₖₘₙ]+)|([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱʲᵗᵏᵐᵃᵇᶜᵈᵉᶠᵍᵒᵖʳˢᵘᵛʷˣʸᶻ]+(?:[πωΩθφταβγ][⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱʲᵗᵏᵐᵃᵇᶜᵈᵉᶠᵍᵒᵖʳˢᵘᵛʷˣʸᶻ]+)*)|(?<=[A-Za-z0-9)\]}|ΣΩα-ωΑ-ΩĀĒĪŌŪāēīōū\u0304\u0305])\^(?:\{([^{}]+)\}|\(([^()]+)\)|([0-9]+|[A-Za-z*+]))|(?<![A-Za-z_])([A-Za-zΣΩΓΔα-ωΑ-ΩĀĒĪŌŪāēīōū≤≥≡≈→⇒⊢⊨][\u0304\u0305]?)_\{([^{}]+)\}|(?<![A-Za-z0-9_])((?:EQ|HALT|ALL|REGULAR|CFL|FINITE|INFINITE|EMPTY)[\u0304\u0305]?|[A-Za-z][0-9]|[A-Za-zΣΩΓΔα-ωΑ-ΩĀĒĪŌŪāēīōū≤≥≡≈→⇒⊢⊨][\u0304\u0305]?)_(?:(DFA|NFA|REX|CFG|PDA|TM|LBA|CFL|REG|[0-9]+|[ijkmnPTLε]|acc(?:ept)?|rej(?:ect)?|start|init|halt|loop|rip|min|max)|(?<=(?:[A-ZΣΩΓΔα-ωΑ-ΩĀĒĪŌŪ≤≥≡≈→⇒⊢⊨][\u0304\u0305]?|[a-z][0-9])_)(?:([A-Z])|([a-z][0-9]+(?:[a-z][0-9]+)*)|([a-z]{1,4})))(?![A-Za-z0-9_])/g;

export function renderUnicodeSubSup(text: string, keyPrefix: string): ReactNode {
  UNICODE_SUBSUP_RE.lastIndex = 0;
  if (!UNICODE_SUBSUP_RE.test(text)) return text;
  const re = new RegExp(UNICODE_SUBSUP_RE.source, 'g');
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) {
      const normal = [...m[1]].map(ch => UNICODE_SUB[ch] ?? ch).join('');
      out.push(<sub key={`${keyPrefix}-sub-${k++}`}>{normal}</sub>);
    } else if (m[2]) {
      const normal = [...m[2]].map(ch => UNICODE_SUP[ch] ?? ch).join('');
      out.push(<sup key={`${keyPrefix}-sup-${k++}`}>{normal}</sup>);
    } else if (m[3] || m[4] || m[5]) {
      const inner = m[3] ?? m[4] ?? m[5];
      const idx = k++;
      out.push(<sup key={`${keyPrefix}-sup-${idx}`}>{m[3] || m[4] ? renderUnicodeSubSup(inner, `${keyPrefix}-sup-${idx}`) : inner}</sup>);
    } else if (m[6]) {
      out.push(m[6]);
      const idx = k++;
      out.push(<sub key={`${keyPrefix}-sub-${idx}`}>{renderUnicodeSubSup(m[7], `${keyPrefix}-sub-${idx}`)}</sub>);
    } else if (m[8]) {
      out.push(m[8]);
      const inner = m[9] ?? m[10] ?? m[11] ?? m[12];
      const idx = k++;
      out.push(<sub key={`${keyPrefix}-sub-${idx}`}>{inner}</sub>);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function renderInlineCode(code: string, keyPrefix: string, onDocument?: DocumentLink): ReactNode {
  // Recover a complete piecewise formula accidentally wrapped in backticks.
  // Fenced code blocks continue to display the original source verbatim.
  if (!code.includes('$') && mathEnvironment(code)) return renderKatex(code, false, keyPrefix);
  if (isFilePathCode(code)) {
    const trimmed = code.trim();
    const local = projectFileLink(trimmed);
    return onDocument && local
      ? <button type="button" className="md-link md-document-link" key={keyPrefix} title={local} onClick={() => onDocument(trimmed)}>{trimmed}</button>
      : <span className="md-link md-document-link" key={keyPrefix} title={trimmed}>{trimmed}</span>;
  }
  // If an AI accidentally wrapped a LaTeX math phrase inside backticks (e.g. `$\le_m$ vs $\le_T$`),
  // render the embedded LaTeX segments cleanly without touching normal shell vars like $HOME or $1.
  if (!/\$[^$\n]*\\[a-zA-Z]+[^$\n]*\$/.test(code)) return <code key={keyPrefix}>{renderUnicodeSubSup(code, keyPrefix)}</code>;
  const parts: ReactNode[] = [];
  const re = /\$([^$\n]*\\[a-zA-Z]+[^$\n]*)\$/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(code))) {
    if (m.index > last) parts.push(code.slice(last, m.index));
    parts.push(renderKatex(m[1].trim(), false, `${keyPrefix}-m-${k++}`));
    last = re.lastIndex;
  }
  if (last < code.length) parts.push(code.slice(last));
  return <code key={keyPrefix}>{parts}</code>;
}

const MENTION_COLORS: Record<string, string> = {
  claude: '#d9692f', claudia: '#d9692f',
  chatgpt: '#7b6fd6', codex: '#7b6fd6', gpt: '#7b6fd6',
  deepseek: '#3c66d9', ds: '#3c66d9',
  gemini: '#a35bdb',
  qwen: '#4f6fd6',
  kimi: '#5f6bc0',
  glm: '#64748b',
  grok: '#b5563c',
  minimax: '#df6b62',
  全体: '#818cf8', all: '#818cf8',
};
const MENTION_RE = /(?<![A-Za-z0-9._%+-])[@＠](DeepSeek|ChatGPT|Claudia|Claude|Gemini|MiniMax|Codex|Qwen|Kimi|Grok|GLM|GPT|DS|全体|all)(?![A-Za-z0-9_])/gi;

export function highlightMentions(segment: string, keyPrefix: string): ReactNode[] {
  if (!segment.includes('@') && !segment.includes('＠')) return [segment];
  const re = new RegExp(MENTION_RE.source, 'gi');
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(segment))) {
    if (m.index > last) out.push(segment.slice(last, m.index));
    const color = MENTION_COLORS[m[1].toLowerCase()] ?? '#818cf8';
    out.push(<span key={`${keyPrefix}-at-${k++}`} className="md-mention" style={{ '--mention-color': color } as Record<string, string>}>{m[0]}</span>);
    last = re.lastIndex;
  }
  if (!out.length) return [segment];
  if (last < segment.length) out.push(segment.slice(last));
  return out;
}

const MATH_GLYPH = '[∈∉⊆⊂⊇⊃∪∩∅Ø∀∃¬∧∨≤≥≠≈≡⇒⇐⇔→←↔×÷±∞∂∇∑∏∫√∘∣∗α-ωΑ-Ω]';
const MATH_ATOM = `[A-Za-z0-9_{}()\\[\\]|*+^'′<>·=/\\-−,…⋯₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹₊₋₌₍₎⁺⁻⁼⁽⁾ⁿⁱʲᵗᵏᵐᵃ-ᵍᵒᵖʳˢᵘᵛʷˣʸᶻₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ]|\\.\\.\\.|${MATH_GLYPH}`;
const BARE_UNICODE_MATH = new RegExp(
  `(?:(?:${MATH_ATOM})+(?:\\s+(?:${MATH_ATOM})+)*\\s*)?${MATH_GLYPH}(?:(?:${MATH_ATOM})*(?:\\s+(?:${MATH_ATOM})+)*)?`,
  'g',
);
const ASCII_FACTOR = `(?:\\([A-Za-z0-9_*+'·\\-−]+\\)\\*?|[A-Za-z0-9](?:[0-9_*'′]|\\([A-Za-z0-9_,+\\-−]+\\)|\\[[A-Za-z0-9_,+\\-−]+\\])*)`;
const ASCII_TERM = `(?:${ASCII_FACTOR})+`;
const BARE_ASCII_EQ = new RegExp(
  `(?<![A-Za-z0-9_/:.?&\\-])(?:\\([A-Za-z0-9_*+'·]+\\)\\*?|[A-Za-z](?:[0-9_*'′]|\\([A-Za-z0-9_,+\\-−]+\\)|\\[[A-Za-z0-9_,+\\-−]+\\])*)\\s*=\\s*(?:\\{[A-Za-z0-9_,*+'\\-−]+\\}|${ASCII_TERM}(?:\\s*[+\\-−]\\s*(?:${ASCII_TERM}|\\.\\.\\.|…|⋯))*)(?![A-Za-z0-9_])`,
  'g',
);
const BARE_MATH = new RegExp(`(${BARE_UNICODE_MATH.source})|(${BARE_ASCII_EQ.source})`, 'g');

function highlightBareMath(segment: string, keyPrefix: string): ReactNode[] {
  BARE_MATH.lastIndex = 0;
  if (!BARE_MATH.test(segment)) return [renderUnicodeSubSup(segment, `${keyPrefix}-u`)];
  const re = new RegExp(BARE_MATH.source, 'g');
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(segment))) {
    let raw = m[0];
    let start = m.index;
    let end = re.lastIndex;
    // Trim leading/trailing stray punctuation, whitespace, trailing prose arrows, or unbalanced brackets
    while (raw.length > 1 && /^[\s.,;:()\-−]/.test(raw) && !/^\([A-Za-z0-9_*+'·]+\)/.test(raw) && !/^[\-−](?:∞|[0-9A-Za-z])/.test(raw)) {
      raw = raw.slice(1);
      start++;
    }
    const trimEnd = () => {
      let changed = true;
      while (changed && raw.length > 1) {
        changed = false;
        const trailArrow = raw.match(/\s+[→←↔⇒⇐⇔]$/);
        if (trailArrow) { raw = raw.slice(0, -trailArrow[0].length); end -= trailArrow[0].length; changed = true; continue; }
        if (/[\s,;:(+\-−]$/.test(raw) || (raw.endsWith('.') && !raw.endsWith('...'))) { raw = raw.slice(0, -1); end--; changed = true; continue; }
        if (raw.endsWith(')') && (raw.match(/\(/g)?.length ?? 0) < (raw.match(/\)/g)?.length ?? 0)) { raw = raw.slice(0, -1); end--; changed = true; continue; }
        if (raw.endsWith('}') && (raw.match(/\{/g)?.length ?? 0) < (raw.match(/\}/g)?.length ?? 0)) { raw = raw.slice(0, -1); end--; changed = true; continue; }
        if (raw.endsWith(']') && (raw.match(/\[/g)?.length ?? 0) < (raw.match(/\]/g)?.length ?? 0)) { raw = raw.slice(0, -1); end--; changed = true; continue; }
      }
    };
    trimEnd();
    while (raw.length > 1 && raw.startsWith('{') && (raw.match(/\{/g)?.length ?? 0) > (raw.match(/\}/g)?.length ?? 0)) {
      raw = raw.slice(1);
      start++;
    }
    while (raw.length > 1 && raw.startsWith('[') && (raw.match(/\[/g)?.length ?? 0) > (raw.match(/\]/g)?.length ?? 0)) {
      raw = raw.slice(1);
      start++;
    }
    while (raw.length > 1 && /^\s/.test(raw)) {
      raw = raw.slice(1);
      start++;
    }
    if (!raw.trim() || /^[→←↔⇒⇐⇔]$/.test(raw.trim())) continue;
    if (start > last) out.push(renderUnicodeSubSup(segment.slice(last, start), `${keyPrefix}-p-${k}`));
    out.push(<span key={`${keyPrefix}-bm-${k++}`} className="md-math">{renderUnicodeSubSup(raw, `${keyPrefix}-m-${k}`)}</span>);
    last = end;
  }
  if (last < segment.length) out.push(renderUnicodeSubSup(segment.slice(last), `${keyPrefix}-tail`));
  return out.length ? out : [renderUnicodeSubSup(segment, `${keyPrefix}-raw`)];
}

const INLINE = /(`+)([\s\S]+?)\1|\$\$([^$]+?)\$\$|(?<!\\)\$([^$\n]+?)\$(?!\d)|\*\*([\s\S]+?)\*\*|(?<!_)__(?![_\s])([\s\S]+?)(?<![_\s])__(?!_)|~~([^~]+?)~~|(?<![A-Za-z0-9ΣΩΓΔε∅Ø)\]}])\*((?:`[^`]+`|\$[^$\n]+\$|\*\*[^*\n]+\*\*|[^*\s])(?:`[^`]+`|\$[^$\n]+\$|\*\*[^*\n]+\*\*|[^*])*?)\*(?!\*)|!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\((<[^<>\r\n]+>|[^)\s]+)\)|\\\[([\s\S]+?)\\\]|\\\(([^\n]+?)\\\)/g;
type DocumentLink = (target: string) => void;
type ImageRenderer = (target: string, label: string, key: string) => ReactNode | null | undefined;
type ImageGroupRenderer = (targets: string[], key: string) => ReactNode | null | undefined;
const IMAGE_ONLY_LINE = /^(?:!\[[^\]]*\]\([^)\s]+\)\s*)+$/;
function extractImageTargets(text: string): string[] | null {
  const trimmed = text.trim();
  if (!trimmed || !IMAGE_ONLY_LINE.test(trimmed)) return null;
  const targets: string[] = [];
  const re = /!\[[^\]]*\]\(([^)\s]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(trimmed))) targets.push(m[1]);
  return targets.length ? targets : null;
}
export function inline(text: string, key = 'i', onDocument?: DocumentLink, renderImage?: ImageRenderer): ReactNode[] {
  // A fresh pattern per call: nested emphasis recurses, and a shared global regex would lose its place.
  const pattern = new RegExp(INLINE.source, 'g');
  const nodes: ReactNode[] = []; let last = 0; let match: RegExpExecArray | null; let count = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const id = `${key}-${count++}`;
    if (match[2] !== undefined) nodes.push(renderInlineCode(match[2], id, onDocument));
    else if (match[3] !== undefined || match[13] !== undefined) nodes.push(renderKatex((match[3] ?? match[13]).trim(), true, id));
    else if (match[4] !== undefined || match[14] !== undefined) {
      nodes.push(renderKatex((match[4] ?? match[14]).trim(), false, id));
    }
    else if (match[5] !== undefined || match[6] !== undefined) nodes.push(<strong key={id}>{inline(match[5] ?? match[6], id, onDocument, renderImage)}</strong>);
    else if (match[7] !== undefined) nodes.push(<del key={id}>{inline(match[7], id, onDocument, renderImage)}</del>);
    else if (match[8] !== undefined) nodes.push(<em key={id}>{inline(match[8], id, onDocument, renderImage)}</em>);
    else if (match[10] !== undefined) {
      const target = match[10];
      const local = projectFileLink(target);
      const label = match[9]?.trim() || target.split(/[\\/]/).pop() || '图片';
      const custom = renderImage?.(target, label, id);
      if (custom) nodes.push(custom);
      else nodes.push(onDocument && local
        ? <button type="button" className="md-image-chip md-document-link" key={id} title={local} onClick={() => onDocument(target)}>🖼️ {renderUnicodeSubSup(label, `${id}-lbl`)}</button>
        : <span className="md-image-chip" key={id} title={target}>🖼️ {renderUnicodeSubSup(label, `${id}-lbl`)}</span>);
    }
    else if (match[11] !== undefined) {
      const target = match[12];
      const local = projectFileLink(target);
      const label = inline(match[11], id);
      nodes.push(onDocument && local
        ? <button type="button" className="md-link md-document-link" key={id} title={local} onClick={() => onDocument(target)}>{label}</button>
        : <span className="md-link" key={id} title={target}>{label}</span>);
    }
    last = pattern.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes.flatMap<ReactNode>((node, index) => typeof node === 'string' ? node
    .replace(/\\xrightarrow\s*(?:\[[^\]]*\])?\s*\{(?:\\text\{([^{}]*)\}|([^{}]*))\}/g, (_, t, raw) => `—${t ?? raw ?? ''}→`)
    .replace(/\\xleftarrow\s*(?:\[[^\]]*\])?\s*\{(?:\\text\{([^{}]*)\}|([^{}]*))\}/g, (_, t, raw) => `←${t ?? raw ?? ''}—`)
    .replace(PROSE_LONG_ARROW, (_, command: string) => LATEX_SYMBOLS[command]).replace(/<br\s*\/?>/gi, '\n').split('\n').flatMap((part, line) => {
    const highlighted = highlightMentions(part, `${key}-m-${index}-${line}`).flatMap((piece, pi) =>
      typeof piece === 'string' ? highlightBareMath(piece, `${key}-t-${index}-${line}-${pi}`) : [piece],
    );
    return line ? [<br key={`${key}-br-${index}-${line}`} />, ...highlighted] : highlighted;
  }) : [node]);
}

const PLAIN_SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', 'n': 'ⁿ', 'i': 'ⁱ' };
const PLAIN_SUB: Record<string, string> = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎', 'a': 'ₐ', 'e': 'ₑ', 'i': 'ᵢ', 'j': 'ⱼ', 'k': 'ₖ', 'm': 'ₘ', 'n': 'ₙ', 'o': 'ₒ', 'x': 'ₓ' };
function toPlainScript(s: string, map: Record<string, string>, fallbackPrefix: string): string {
  const chars = [...s];
  if (chars.length > 0 && chars.every(c => c in map)) return chars.map(c => map[c]).join('');
  return `${fallbackPrefix}${s}`;
}

/** Plain one-line text for previews: markdown punctuation removed and LaTeX symbols normalized. */
export function plainText(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g, (_, a: string, b: string) => `${/[+\-]/.test(a) ? `(${a})` : a}/${/[+\-]/.test(b) ? `(${b})` : b}`)
    .replace(/\\(?:text|mathrm|mathbf|textbf|textit|emph|operatorname|boxed|fbox|overline|bar|hat|tilde|vec|dot|ddot|mathbb|mathcal|mathsf|mathtt|underline)\{([^{}]+)\}/g, '$1')
    .replace(/\\xrightarrow\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g, '—$1→')
    .replace(/\\xleftarrow\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g, '←$1—')
    .replace(/\\\[|\\\]|\\\(|\\\)/g, '')
    .replace(/\\[,;:! ]/g, ' ')
    .replace(/\\([{}])/g, '$1')
    .replace(/(?<![\w:\\/])\\([A-Za-z]+)\b/g, (full, cmd: string) => (cmd in LATEX_SYMBOLS ? LATEX_SYMBOLS[cmd] : full))
    .replace(/\^\{([^{}]+)\}/g, (_, s: string) => toPlainScript(s, PLAIN_SUP, '^'))
    .replace(/_\{([^{}]+)\}/g, (_, s: string) => toPlainScript(s, PLAIN_SUB, '_'))
    .replace(/\^([0-9ni+-])/g, (_, s: string) => PLAIN_SUP[s] ?? `^${s}`)
    .replace(/(?<=[A-Za-z0-9)\]}α-ωΑ-Ω])_([0-9aeijkmnx])/g, (_, s: string) => PLAIN_SUB[s] ?? `_${s}`)
    .replace(/(?:^|\n)\s*>\s?/g, ' ')
    .replace(/[*_`~#$]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const BOX_TO_ASCII: Record<string, string> = {
  '─': '-', '━': '-', '│': '|', '┃': '|',
  '┼': '+', '┴': '+', '┬': '+', '├': '+', '┤': '+', '┌': '+', '┐': '+', '└': '+', '┘': '+',
  '●': 'o', '○': 'o', '•': 'o', '→': '>', '←': '<', '↑': '^', '↓': 'v',
};

function normalizeDiagramText(lang: string, text: string): string {
  if (lang && !/^(?:text|txt|ascii|plain|diagram)$/i.test(lang)) return text;
  if (!/[─━│┃┼┴┬├┤┌┐└┘●]/.test(text)) return text;
  return text.replace(/[─━│┃┼┴┬├┤┌┐└┘●○•→←↑↓]/g, (ch) => BOX_TO_ASCII[ch] ?? ch);
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const display = normalizeDiagramText(lang, text);
  const isDiagram = /^(?:text|txt|ascii|plain|diagram)$/i.test(lang.trim());
  return <div className={isDiagram ? 'md-code md-code-diagram' : 'md-code'}>
    <div className="md-code-bar"><span>{lang || '代码'}</span><button type="button" aria-label="复制代码" onClick={() => { void copyText(text).then(ok => { if (ok) { setCopied(true); window.setTimeout(() => setCopied(false), 1400); } }); }}>{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? '已复制' : '复制'}</button></div>
    <pre><code>{display}</code></pre>
  </div>;
}

export function Markdown({ text, className = '', onDocument, renderImage, renderImageGroup }: { text: string; className?: string; onDocument?: DocumentLink; renderImage?: ImageRenderer; renderImageGroup?: ImageGroupRenderer }) {
  const renderInline = (value: string, key: string) => inline(value, key, onDocument, renderImage);
  const blocks = parseBlocks(text);
  const rendered: ReactNode[] = [];
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    const key = `b${index}`;
    if (block.type === 'paragraph' && renderImageGroup) {
      const firstTargets = extractImageTargets(block.text);
      if (firstTargets) {
        const grouped = [...firstTargets];
        let j = index + 1;
        while (j < blocks.length && blocks[j].type === 'paragraph') {
          const nextTargets = extractImageTargets((blocks[j] as { type: 'paragraph'; text: string }).text);
          if (!nextTargets) break;
          grouped.push(...nextTargets);
          j++;
        }
        const groupNode = renderImageGroup(grouped, key);
        if (groupNode) {
          rendered.push(groupNode);
          index = j - 1;
          continue;
        }
      }
    }
    switch (block.type) {
      case 'code': rendered.push(<CodeBlock key={key} lang={block.lang} text={block.text} />); break;
      case 'heading': rendered.push(createElement(`h${Math.min(6, block.level + 2)}`, { key }, ...renderInline(block.text, key))); break;
      case 'list': {
        const listImageTargets: string[] = [];
        const collectListImages = (listBlock: ListBlock) => {
          for (const item of listBlock.items) {
            const re = /!?\[[^\]]*\]\(([^)\s]+\.(?:png|jpe?g|webp|gif)(?:[?#][^)\s]*)?)\)/gi;
            let m: RegExpExecArray | null;
            while ((m = re.exec(item.text))) listImageTargets.push(m[1]);
            if (item.children) for (const child of item.children) collectListImages(child);
          }
        };
        if (renderImageGroup) collectListImages(block);
        const renderList = (listBlock: ListBlock, listKey: string): ReactNode =>
          createElement(
            listBlock.ordered ? 'ol' : 'ul',
            { key: listKey, ...(listBlock.ordered && listBlock.start ? { start: listBlock.start } : {}) },
            listBlock.items.map((item, itemIndex) => (
              <li key={itemIndex}>
                {renderInline(item.text.replace(/^\[( |x|X)\]\s+/, (_all, mark) => mark.trim() ? '✅ ' : '⬜ '), `${listKey}-${itemIndex}`)}
                {item.children?.map((child, childIdx) => renderList(child, `${listKey}-${itemIndex}-c${childIdx}`))}
              </li>
            )),
          );
        rendered.push(renderList(block, key));
        if (renderImageGroup && listImageTargets.length) {
          const groupNode = renderImageGroup(listImageTargets, `${key}-imgs`);
          if (groupNode) rendered.push(groupNode);
        }
        break;
      }
      case 'quote': rendered.push(<blockquote key={key}>{renderInline(block.text, key)}</blockquote>); break;
      case 'table': rendered.push(<div className="md-table" key={key}><table><thead><tr>{block.header.map((cell, cellIndex) => <th key={cellIndex}>{renderInline(cell, `${key}-h${cellIndex}`)}</th>)}</tr></thead><tbody>{block.rows.map((row, rowIndex) => <tr key={rowIndex}>{block.header.map((_cell, cellIndex) => <td key={cellIndex}>{renderInline(row[cellIndex] ?? '', `${key}-${rowIndex}-${cellIndex}`)}</td>)}</tr>)}</tbody></table></div>); break;
      case 'rule': rendered.push(<hr key={key} />); break;
      default: rendered.push(<p key={key}>{renderInline(block.text, key)}</p>); break;
    }
  }
  return <div className={`markdown ${className}`}>{rendered}</div>;
}
