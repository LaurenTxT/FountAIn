import { useLayoutEffect, useMemo, useRef, type CSSProperties, type KeyboardEventHandler } from 'react';

/** A single text gutter stays aligned with unwrapped source lines in either mode. */
export function LineNumberedCode({ value, label, onChange, onKeyDown }: {
  value: string; label: string; onChange?: (value: string) => void;
  onKeyDown?: KeyboardEventHandler<HTMLTextAreaElement>;
}) {
  const count = value.split('\n').length;
  const numbers = useMemo(() => Array.from({ length: count }, (_, index) => String(index + 1)).join('\n'), [count]);
  const gutter = useRef<HTMLPreElement>(null), editor = useRef<HTMLTextAreaElement>(null);
  function syncScroll() {
    if (gutter.current && editor.current) gutter.current.style.transform = `translateY(${-editor.current.scrollTop}px)`;
  }
  useLayoutEffect(syncScroll, [value]);
  const style = { '--gutter-width': `${Math.max(3, String(count).length + 1)}ch` } as CSSProperties;
  if (!onChange) return <div className="doc-numbered-code" style={style} data-line-count={count} aria-label={label}>
    <pre className="doc-line-numbers" aria-hidden="true">{numbers}</pre><pre className="doc-source-text">{value || ' '}</pre>
  </div>;
  return <div className="doc-numbered-editor" style={style} data-line-count={count}>
    <div className="doc-gutter-viewport" aria-hidden="true"><pre ref={gutter} className="doc-line-numbers">{numbers}</pre></div>
    <textarea ref={editor} className="doc-editor-textarea" aria-label={label} value={value} spellCheck={false} wrap="off"
      onChange={event => onChange(event.target.value)} onScroll={syncScroll} onKeyDown={onKeyDown} />
  </div>;
}
