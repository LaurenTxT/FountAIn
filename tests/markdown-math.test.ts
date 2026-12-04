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
  assert.ok(render('$100$').includes('$100$'));
  assert.ok(render('**bold *italic* text**').includes('<strong>bold <em>italic</em> text</strong>'));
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
