import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, LoaderCircle, Maximize2, Minus, Plus } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { EmbeddedDocument } from '../shared/round-results';
import { copyText } from './ui';
import './embedded-document.css';

function bytes(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
}
function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
function useViewportWidth(ref: React.RefObject<HTMLDivElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node); setWidth(node.clientWidth);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
type Zoom = 'fit' | number;
function ZoomButtons({ zoom, onZoom }: { zoom: Zoom; onZoom: (zoom: Zoom) => void }) {
  return <><button className="icon-button" title="缩小" aria-label="缩小文档" onClick={() => onZoom(Math.max(.25, (zoom === 'fit' ? 1 : zoom) - .25))}><Minus size={14}/></button>
    <span className="embedded-zoom">{zoom === 'fit' ? '适应宽度' : `${Math.round(zoom * 100)}%`}</span>
    <button className="icon-button" title="放大" aria-label="放大文档" onClick={() => onZoom(Math.min(3, (zoom === 'fit' ? 1 : zoom) + .25))}><Plus size={14}/></button>
    <button className="icon-button" title="适应宽度" aria-label="文档适应宽度" onClick={() => onZoom('fit')}><Maximize2 size={14}/></button></>;
}

function PdfDocument({ media }: { media: EmbeddedDocument }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>(), [page, setPage] = useState(1), [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState<Zoom>('fit'), [error, setError] = useState(''), [rendering, setRendering] = useState(false), [copied, setCopied] = useState(false);
  const [password, setPassword] = useState(''), [passwordDraft, setPasswordDraft] = useState(''), [passwordRequired, setPasswordRequired] = useState(false);
  const viewport = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const width = useViewportWidth(viewport);
  useEffect(() => {
    let active = true, dispose: (() => void) | undefined;
    setPdf(undefined); setError(''); setPasswordRequired(false); setPage(1); setPageInput('1');
    void (async () => {
      const engine = await import('pdfjs-dist');
      if (!active) return;
      engine.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      const resources = location.protocol === 'file:' ? 'fountain-asset://local/pdfjs/' : new URL('./pdfjs/', document.baseURI).href;
      const task = engine.getDocument({ data: bytes(media.base64), password: password || undefined,
        cMapUrl: resources + 'cmaps/', cMapPacked: true, standardFontDataUrl: resources + 'standard_fonts/', wasmUrl: resources + 'wasm/', useWorkerFetch: true });
      dispose = () => { void task.destroy(); };
      const result = await task.promise;
      if (active) setPdf(result);
    })().catch(reason => {
      if (!active) return;
      if ((reason as { name?: string }).name === 'PasswordException') { setPasswordRequired(true); setError(password ? '密码不正确，请重试。' : '此 PDF 需要密码。'); }
      else setError('PDF 预览失败：' + errorText(reason));
    });
    return () => { active = false; dispose?.(); };
  }, [media.base64, password]);
  useEffect(() => {
    if (!pdf || !canvas.current || !width) return;
    let active = true, cancel: (() => void) | undefined;
    setRendering(true); setError('');
    void (async () => {
      const sheet = await pdf.getPage(page);
      if (!active || !canvas.current) return;
      const original = sheet.getViewport({ scale: 1 });
      const scale = zoom === 'fit' ? Math.max(.1, Math.min(3, (width - 32) / original.width)) : zoom;
      const view = sheet.getViewport({ scale });
      const ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(16_000_000 / (view.width * view.height)));
      const node = canvas.current;
      node.width = Math.ceil(view.width * ratio); node.height = Math.ceil(view.height * ratio);
      node.style.width = `${view.width}px`; node.style.height = `${view.height}px`;
      const task = sheet.render({ canvas: node, viewport: view, transform: [ratio, 0, 0, ratio, 0, 0] });
      cancel = () => task.cancel();
      await task.promise;
    })().catch(reason => { if (active && (reason as { name?: string }).name !== 'RenderingCancelledException') setError('页面渲染失败：' + errorText(reason)); })
      .finally(() => { if (active) setRendering(false); });
    return () => { active = false; cancel?.(); };
  }, [pdf, page, zoom, width]);
  function go(value: number) {
    if (!pdf || !Number.isFinite(value)) return;
    const next = Math.max(1, Math.min(pdf.numPages, Math.floor(value)));
    setPage(next); setPageInput(String(next)); viewport.current?.scrollTo(0, 0);
  }
  async function copyPage() {
    if (!pdf) return;
    try {
      const text = await (await pdf.getPage(page)).getTextContent();
      const value = text.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('');
      if (!value.trim()) { setError('本页没有可复制的文字，可能是扫描图片。'); return; }
      setCopied(await copyText(value));
    } catch (reason) { setError('复制文字失败：' + errorText(reason)); }
  }
  return <section className="embedded-reader" aria-label="PDF 内置阅读器"><div className="embedded-toolbar">
    <button className="icon-button" aria-label="PDF 上一页" disabled={!pdf || page <= 1} onClick={() => go(page - 1)}><ChevronLeft size={15}/></button>
    <input className="embedded-page-input" aria-label="PDF 页码" type="number" min={1} max={pdf?.numPages ?? 1} value={pageInput} disabled={!pdf} onChange={event => setPageInput(event.target.value)} onBlur={() => go(Number(pageInput))} onKeyDown={event => { if (event.key === 'Enter') go(Number(pageInput)); }}/>
    <span>/ {pdf?.numPages ?? '…'}</span><button className="icon-button" aria-label="PDF 下一页" disabled={!pdf || page >= pdf.numPages} onClick={() => go(page + 1)}><ChevronRight size={15}/></button>
    <ZoomButtons zoom={zoom} onZoom={setZoom}/><button className="icon-button" title={copied ? '已复制本页文字' : '复制本页文字'} aria-label="复制 PDF 本页文字" disabled={!pdf} onClick={() => void copyPage()}><Copy size={14}/></button>
    {rendering && <LoaderCircle size={13} className="spin"/>}
  </div>{error && <p className="embedded-notice" role="alert">{error}</p>}
    {passwordRequired && <form className="embedded-password" onSubmit={event => { event.preventDefault(); setPassword(passwordDraft); }}><input aria-label="PDF 密码" type="password" value={passwordDraft} onChange={event => setPasswordDraft(event.target.value)}/><button className="button small secondary" type="submit">打开 PDF</button></form>}
    {!pdf && !error && <p className="embedded-notice" role="status">正在加载 PDF…</p>}
    <div className="embedded-pages" ref={viewport}><canvas ref={canvas} aria-label={`PDF 第 ${page} 页`} hidden={!pdf}/></div>
  </section>;
}

function WordDocument({ media }: { media: EmbeddedDocument }) {
  const viewport = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState<Zoom>('fit'), [ready, setReady] = useState(false), [error, setError] = useState('');
  const width = useViewportWidth(viewport);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let active = true;
    const shadow = node.shadowRoot ?? node.attachShadow({ mode: 'open' }); shadow.replaceChildren();
    const styles = document.createElement('div'), content = document.createElement('div');
    shadow.append(styles, content); body.current = content; setReady(false); setError('');
    void (async () => {
      const { renderAsync } = await import('docx-preview');
      if (!active) return;
      await renderAsync(bytes(media.base64), content, styles, { useBase64URL: true, renderAltChunks: false, ignoreLastRenderedPageBreak: false, renderComments: false });
      if (!active) return;
      const sheet = document.createElement('style');
      sheet.textContent = ':host{display:block;color-scheme:light;color:#111;font-family:Arial,sans-serif} .docx-wrapper{background:transparent!important;padding:12px!important} section.docx{box-shadow:0 2px 12px #0003;margin-bottom:16px!important} a{cursor:text}';
      shadow.append(sheet); setReady(true);
    })().catch(reason => { if (active) setError('Word 预览失败：' + errorText(reason)); });
    const preventNavigation = (event: Event) => { if ((event.target as Element)?.closest?.('a')) event.preventDefault(); };
    shadow.addEventListener('click', preventNavigation);
    return () => { active = false; shadow.removeEventListener('click', preventNavigation); shadow.replaceChildren(); body.current = null; };
  }, [media.base64]);
  useLayoutEffect(() => {
    if (!ready || !body.current) return;
    const page = body.current.querySelector<HTMLElement>('section.docx');
    const scale = zoom === 'fit' ? Math.min(1.5, Math.max(.1, (width - 24) / Math.max(1, (page?.offsetWidth ?? 794) + 24))) : zoom;
    body.current.style.zoom = String(scale);
  }, [ready, zoom, width]);
  return <section className="embedded-reader" aria-label="Word 内置阅读器"><div className="embedded-toolbar"><span>Word · .docx</span><ZoomButtons zoom={zoom} onZoom={setZoom}/><small>分页与字体可能因本机字体而不同</small></div>
    {error && <p className="embedded-notice" role="alert">{error}</p>}{!ready && !error && <p className="embedded-notice" role="status">正在加载 Word 文档…</p>}
    <div className="embedded-pages" ref={viewport}><div className="embedded-word-host" ref={host}/></div>
  </section>;
}

function ImageDocument({ media }: { media: EmbeddedDocument }) {
  const [zoom, setZoom] = useState<Zoom>('fit'), [error, setError] = useState(false);
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>();
  return <section className="embedded-reader" aria-label="图片内置阅读器"><div className="embedded-toolbar"><span>图片</span><ZoomButtons zoom={zoom} onZoom={setZoom}/>{dimensions && <small>{dimensions.width} × {dimensions.height}</small>}</div>
    {error && <p className="embedded-notice" role="alert">图片无法解码，请检查文件或使用“外部打开”。</p>}
    <div className="embedded-pages embedded-image"><img alt="当前项目图片" src={`data:${media.mime};base64,${media.base64}`} style={zoom === 'fit' ? { maxWidth: '100%' } : { width: dimensions ? dimensions.width * zoom : 'auto', maxWidth: 'none' }} onLoad={event => { setError(false); setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }); }} onError={() => setError(true)}/></div>
  </section>;
}

export default function EmbeddedDocumentViewer({ media }: { media: EmbeddedDocument }) {
  return media.kind === 'pdf' ? <PdfDocument media={media}/> : media.kind === 'docx' ? <WordDocument media={media}/> : <ImageDocument media={media}/>;
}
