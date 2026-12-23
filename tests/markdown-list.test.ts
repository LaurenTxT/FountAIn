import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBlocks } from '../src/renderer/Markdown';

test('Markdown parseBlocks preserves ordered numbering across nested bullets and blank lines', () => {
  const sample = [
    '1. 字母表 Σ、字符串 w、语言 L：',
    '   - Σ：允许使用的字符集合',
    '   - 字符串 w：由 Σ 里字符拼成的有限序列',
    '   - 语言 L：Σ* 的子集',
    '',
    '2. DFA（确定有限自动机）：',
    '   - 一句话理解：有限状态的机器',
    '   - 形式化五元组：',
    '     - Q：有限状态集',
    '     - Σ：输入字母表',
    '',
    '3. 画 DFA 的起手心法：',
    '   - 不要先画图，先想状态',
  ].join('\n');

  const blocks = parseBlocks(sample);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'list');
  if (blocks[0].type !== 'list') return;
  assert.equal(blocks[0].ordered, true);
  assert.equal(blocks[0].items.length, 3);
  assert.match(blocks[0].items[0].text, /^字母表/);
  assert.equal(blocks[0].items[0].children?.[0].ordered, false);
  assert.equal(blocks[0].items[0].children?.[0].items.length, 3);
  assert.match(blocks[0].items[1].text, /^DFA/);
  assert.equal(blocks[0].items[1].children?.[0].items[1].children?.[0].items.length, 2);
  assert.match(blocks[0].items[2].text, /^画 DFA/);
});

test('Markdown parseBlocks preserves explicit start number when ordered list resumes after heading', () => {
  const sample = '### 续接\n\n4. 第四项\n5. 第五项';
  const blocks = parseBlocks(sample);
  const list = blocks.find((b) => b.type === 'list');
  assert.ok(list && list.type === 'list');
  assert.equal(list.start, 4);
  assert.equal(list.items.length, 2);
});
