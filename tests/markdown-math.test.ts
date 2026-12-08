import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from '../src/renderer/Markdown';

const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

test('bold table cells can contain Kleene stars and math subscripts', () => {
  const html = render('| Step | Description |\n| --- | --- |\n| 1 | **Scan $0^*1^*2^*$ first**, then state $q_{10}$ |');
  assert.match(html, /<strong>Scan <span class="md-math">0<sup[^>]*>\*<\/sup>1<sup[^>]*>\*<\/sup>2<sup[^>]*>\*<\/sup><\/span> first<\/strong>/);
  assert.match(html, /q<sub[^>]*>10<\/sub>/);
  assert.ok(!html.includes('$'));
  assert.ok(!html.includes('<em>'));
  assert.match(render('__State $q_{start}$__'), /<strong>State .*q<sub[^>]*>start<\/sub>.*<\/strong>/);
});

test('math keeps literal set braces and renders blank symbols and accents', () => {
  const html = render(String.raw`$L=\{0^n1^n2^n:n\ge0\}$; $\delta(q_1,\sqcup)=(q_2,\sqcup,L)$; $\overline{A_{\mathrm{TM}}}$; $\underline{x}$; $\dot{x}$`);
  assert.ok(html.includes('L={0'));
  assert.ok(html.includes('≥0}'));
  assert.ok(html.includes('⊔'));
  assert.match(html, /class="md-math-overline">A<sub[^>]*>TM<\/sub>/);
  assert.match(html, /class="md-math-underline">x/);
  assert.match(html, /class="md-math-dot">x/);
  assert.ok(!html.includes('\\sqcup'));
  assert.ok(!html.includes('\\overline'));
  assert.ok(!/[\uE000-\uE003]/.test(html));
});

test('source code, currency and ordinary nested emphasis retain their meaning', () => {
  assert.ok(render('`$HOME` and `$1`').includes('<code>$HOME</code>'));
  assert.ok(render('```python\nvalue = "$x^2$"\n```').includes('value = &quot;$x^2$&quot;'));
  assert.ok(render('Price: $100').includes('Price: $100'));
  assert.ok(render('Prices: $100 and $200').includes('Prices: $100 and $200'));
  assert.ok(render('**bold *italic* text**').includes('<strong>bold <em>italic</em> text</strong>'));
});

test('numeric math displays without dollar delimiters in prose and lists', () => {
  for (const value of ['0', '1', '1000', '3.14', '-1']) {
    const html = render(`- Position $${value}$, next step.`);
    assert.ok(html.includes(`class="md-math">${value}</span>`), value);
    assert.ok(!html.includes('$'), value);
  }
  const html = render('**头位置 $1$，第 $0$–$3$ 格 $1000$。**');
  assert.equal((html.match(/class="md-math"/g) ?? []).length, 4);
  assert.ok(!html.includes('$'));
});

test('long arrow commands render in formulas, bold lists and inline math code', () => {
  const commands: Record<string, string> = {
    longrightarrow: '⟶', longleftarrow: '⟵', longleftrightarrow: '⟷',
    Longrightarrow: '⟹', Longleftarrow: '⟸', Longleftrightarrow: '⟺', longmapsto: '⟼',
    gets: '←', impliedby: '⇐',
  };
  for (const [command, symbol] of Object.entries(commands)) {
    for (const text of [`$A \\${command} B$`, `- **Accept $\\${command}$ Halt**`, '`$A \\' + command + ' B$`']) {
      const html = render(text);
      assert.ok(html.includes(symbol), command);
      assert.ok(!html.includes('\\' + command), command);
    }
  }
  assert.ok(render('`\\Longleftrightarrow`').includes('<code>\\Longleftrightarrow</code>'));
  assert.ok(render(String.raw`- **Accept $w$ \Longleftrightarrow halt**`).includes('⟺'));
  assert.ok(render(String.raw`C:\Longleftrightarrow\example.txt`).includes('C:\\Longleftrightarrow\\example.txt'));
});

test('accented machine names and vectors render with braced or single-token arguments', () => {
  for (const command of ['tilde', 'widetilde', 'hat', 'widehat', 'bar', 'vec', 'ddot', 'breve', 'check', 'acute', 'grave']) {
    for (const expression of [`\\${command}{N}`, `\\${command} N`]) {
      const html = render(`- **New machine $${expression}$**`);
      assert.ok(html.includes(`class="md-math-${command}"`), expression);
      assert.ok(!html.includes('\\' + command), expression);
      assert.ok(html.includes('>N</span>'), expression);
    }
  }
  const nested = render(String.raw`$\tilde{N}_{q_0}$ and $\hat\Sigma$ and $\widetilde{N_{q_1}}$`);
  assert.ok(nested.includes('data-math-accent="˜"'));
  assert.match(nested, /q<sub[^>]*>0<\/sub>/);
  assert.ok(nested.includes('Σ'));
  assert.ok(!nested.includes('\\tilde'));
  assert.ok(render('`\\tilde{N}`').includes('<code>\\tilde{N}</code>'));
});

test('underbraces and overbraces preserve nested formulas and their annotation', () => {
  const under = render(String.raw`$\underbrace{res=D(x)}_{\text{new machine }\tilde{N}}$`);
  assert.ok(under.includes('md-math-underbrace'));
  assert.ok(under.includes('md-math-brace-body">res=D(x)'));
  assert.ok(under.includes('new machine'));
  assert.ok(under.includes('md-math-tilde'));
  assert.ok(!under.includes('\\underbrace'));
  const over = render(String.raw`$\overbrace{q_{0}+q_{1}}^{\text{states}}$`);
  assert.ok(over.includes('md-math-overbrace'));
  assert.ok(over.indexOf('states') < over.indexOf('md-math-brace-body'));
  assert.match(over, /q<sub[^>]*>0<\/sub>/);
  assert.match(over, /q<sub[^>]*>1<\/sub>/);
  assert.ok(render(String.raw`$\underbrace{a+b}$`).includes('md-math-underbrace'));
  assert.ok(render(String.raw`$\underbrace{a}_{i}$`).includes('md-math-brace-label">i'));
  assert.ok(render('`\\underbrace{x}_{note}`').includes('<code>\\underbrace{x}_{note}</code>'));
});

test('piecewise functions render a brace with aligned values and conditions', () => {
  const formula = String.raw`g(y)=\begin{cases}w & \text{若 } y=0w1\quad (w\in\Sigma^*)\\ u & \text{否则}\end{cases}`;
  for (const text of [`$${formula}$`, '`' + formula + '`', '`$' + formula + '$`', `- **Definition: $${formula}$**`]) {
    const html = render(text);
    assert.equal((html.match(/class="md-math-cases-row"/g) ?? []).length, 2);
    assert.equal((html.match(/class="md-math-cases-cell"/g) ?? []).length, 4);
    assert.ok(html.includes('md-math-cases-bracket'));
    assert.ok(html.includes('否则'));
    assert.ok(html.includes('∈Σ<sup'));
    assert.ok(!html.includes('\\begin'));
    assert.ok(!html.includes('\\end'));
    assert.ok(!html.includes('&amp;'));
  }
});

test('multiline cases, nested cases and literal alignment characters stay intact', () => {
  const html = render(String.raw`$$
f(x)=\begin{dcases}
\{a,b\} & \text{A & B}\\[4pt]
\begin{cases}1 & x>0\\0 & x=0\end{cases} & \text{otherwise}\&c\\
\end{dcases}
$$`);
  assert.equal((html.match(/class="md-math-cases"/g) ?? []).length, 2);
  assert.equal((html.match(/class="md-math-cases-row"/g) ?? []).length, 4);
  assert.ok(html.includes('{a,b}'));
  assert.ok(html.includes('A &amp; B'));
  assert.ok(html.includes('otherwise&amp;c'));
  assert.ok(!html.includes('[4pt]'));
  assert.ok(!html.includes('$'));
});

test('compact cases can recover while fenced source and incomplete environments remain literal', () => {
  const formula = String.raw`g(y)=\begincases w & y=0w1\\u & otherwise\endcases`;
  assert.ok(render('`' + formula + '`').includes('md-math-cases'));
  const fenced = render('```latex\n' + formula + '\n```');
  assert.ok(fenced.includes('\\begincases'));
  assert.ok(!fenced.includes('md-math-cases'));
  assert.ok(render(String.raw`$x=\begin{cases}a&b$`).includes('\\begin'));
});

test('table pipes inside math and code do not break formulas or shift columns', () => {
  const html = render(String.raw`| Formula | Explanation |
| --- | --- |
| Check $|y|\ge 2$, then $g(y)$ | Works |
| $g(y)=\begin{cases}w & y=0w1\\u & \text{otherwise}\end{cases}$ | Piecewise |
| \|literal\| and \$20 | Cost |
| ` + '`a | b` and ``x | `y` ``' + String.raw` | Code |`);
  assert.equal((html.match(/<td>/g) ?? []).length, 8);
  assert.ok(html.includes('class="md-math">|y|≥ 2</span>'));
  assert.ok(html.includes('md-math-cases'));
  assert.ok(html.includes('<code>a | b</code>'));
  assert.ok(html.includes('<code>x | `y` </code>'));
  assert.ok(html.includes('|literal|'));
  assert.ok(!html.includes('Check $'));
  assert.ok(html.includes('<td>Works</td>'));
});

test('overlines and underlines accept a single unbraced TeX token', () => {
  for (const command of ['overline', 'underline']) {
    for (const expression of [`\\${command} K`, `\\${command}K`, `\\${command}{K}`]) {
      // TeX commands ending in a letter require a separator before another
      // letter; an unknown command such as \overlineK must stay literal.
      const html = render(`$${expression}$`);
      if (expression.endsWith(command + 'K')) {
        assert.ok(html.includes('\\' + command + 'K'));
      } else {
        assert.ok(html.includes(`class="md-math-${command}">K</span>`));
        assert.ok(!html.includes('\\' + command));
      }
    }
    const html = render(`$\\${command} \\Sigma_{0}$`);
    assert.ok(html.includes(`class="md-math-${command}">Σ</span><sub`));
  }
  const token = render(String.raw`$\overline KL$`);
  assert.ok(token.includes('class="md-math-overline">K</span>L'));
  const inlineSource = render('`\\overline K`');
  assert.ok(inlineSource.includes('<code>\\overline K</code>'));
});

test('recognizer notation renders machine encodings and complements in prose, lists and tables', () => {
  const html = render(String.raw`Define $K=\{\langle M\rangle : M\text{ accepts }\langle M\rangle\}$.

1. Assume $\overline K$ is recognizable.
2. Reject if the recognizer for $\overline K$ accepts.

| Set | Symbol |
| --- | --- |
| Complement | $\overline K$ |`);
  assert.ok(html.includes('K={⟨ M⟩ : M accepts ⟨ M⟩}'));
  assert.equal((html.match(/class="md-math-overline"/g) ?? []).length, 3);
  assert.ok(!html.includes('\\overline'));
  assert.ok(!html.includes('\\langle'));
  assert.ok(!html.includes('\\rangle'));
  assert.ok(!html.includes('$'));
});

test('text formatting commands inside formulas render as styled text', () => {
  const commands: Record<string, string> = { textbf: 'strong', textit: 'em', emph: 'em', texttt: 'code', textrm: 'span', textsf: 'span', textnormal: 'span', textup: 'span', textsc: 'span' };
  for (const [command, tag] of Object.entries(commands)) {
    const formula = `x=\\${command}{accept w}`;
    for (const source of [`$${formula}$`, '`$' + formula + '$`', `- **Result:** $${formula}$`]) {
      const html = render(source);
      assert.ok(html.includes(`<${tag} class="md-math-${command}">accept w</${tag}>`), command);
      assert.ok(!html.includes('\\' + command), command);
    }
    assert.ok(render('`\\' + command + '{accept}`').includes('<code>\\' + command + '{accept}</code>'));
  }
  const nested = render(String.raw`$\textbf{accept \textit{only} if x_{0}=1}$`);
  assert.ok(nested.includes('<strong class="md-math-textbf">accept <em class="md-math-textit">only</em>'));
  assert.ok(nested.includes('x<sub'));
  assert.ok(!nested.includes('\\text'));
});

test('machine-set definitions keep text style, escaped braces and spacing', () => {
  const html = render(String.raw`Define $V=\{\langle M,w,k\rangle : M\text{ stays inside }0,\dots,k\text{ and }\textbf{accept}\;w\}$.`);
  assert.ok(html.includes('V={⟨ M,w,k⟩ : M stays inside 0,…,k and <strong class="md-math-textbf">accept</strong> w}'));
  assert.ok(!html.includes('\\'));
  assert.ok(!html.includes('$'));
  assert.ok(render(String.raw`$\textbf{incomplete$`).includes('\\textbf'));
});
