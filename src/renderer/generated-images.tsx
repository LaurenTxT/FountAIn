import { MemberSelect } from './member-select';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { ImageCarousel } from './ui-studio/ImageCarousel';
import { Check, ChevronLeft, ChevronRight, Copy, Download, FolderOpen, GitBranch, ImagePlus, LoaderCircle } from 'lucide-react';
import type { Attachment, GeneratedImage, Snapshot } from '../shared/types';
import { IMAGE_SEND_MAX } from '../shared/attachments';
import { AttachButton, AttachmentTray, attachmentUrl, useAttachments } from './attachments';
import { ContextMenu, type MenuState } from './interactions';
import { Modal } from './modals';
import { renderUnicodeSubSup } from './Markdown';
import { useTeam } from './members';
import type { Invoke } from './ui';

async function copyImageToClipboard(url: string): Promise<boolean> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('load failed'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

function imageBadgeLabel(image: GeneratedImage, captions?: Record<string, string>): string | undefined {
  const cap = captions?.[image.id]?.trim();
  if (cap) return cap;
  const stem = image.name.replace(/\.[^.]+$/, '').trim();
  if (!stem) return undefined;
  if (/^(?:image|img|screenshot|media|generated)[-_]?\d*$/i.test(stem)) return undefined;
  if (/^[0-9a-f-]{16,}$/i.test(stem)) return undefined;
  return stem.replace(/[_-]+/g, ' ');
}

export function GeneratedImages({ images, allImages, captions, invoke, onEdit, onAsk }: { images?: GeneratedImage[]; allImages?: GeneratedImage[]; captions?: Record<string, string>; invoke: Invoke; onEdit?: (image:GeneratedImage)=>void; onAsk?: (image:GeneratedImage)=>void }) {
  const gallery = allImages?.length ? allImages : (images ?? []);
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [saved, setSaved] = useState<string>();
  const [copiedId, setCopiedId] = useState<string>();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const preview = previewIdx !== null ? gallery[previewIdx] : undefined;
  const hasMultiple = gallery.length > 1;
  const lastWheelAt = useRef(0);
  useEffect(() => {
    if (previewIdx === null || !hasMultiple) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); setPreviewIdx(i => i === null ? null : (i - 1 + gallery.length) % gallery.length); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); setPreviewIdx(i => i === null ? null : (i + 1) % gallery.length); }
    };
    const onWheel = (e: WheelEvent) => {
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(delta) < 4) return;
      e.preventDefault();
      const now = Date.now();
      if (now - lastWheelAt.current < 180) return;
      lastWheelAt.current = now;
      setPreviewIdx(i => i === null ? null : (delta > 0 ? (i + 1) % gallery.length : (i - 1 + gallery.length) % gallery.length));
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onWheel);
    };
  }, [previewIdx, hasMultiple, gallery.length]);
  if(!images?.length)return null;
  const openPreview = (image: GeneratedImage) => {
    const idx = gallery.findIndex(g => g.id === image.id);
    setPreviewIdx(idx >= 0 ? idx : 0);
  };
  const save=(image:GeneratedImage)=>void invoke<{saved:boolean}>('attachment.save',{id:image.id,name:image.name}).then(result=>{if(result.saved)setSaved(image.id);}).catch(()=>{});
  const copyImg = (image: GeneratedImage) => {
    void copyImageToClipboard(attachmentUrl(image)).then(ok => {
      if (ok) {
        setCopiedId(image.id);
        window.setTimeout(() => setCopiedId(cur => cur === image.id ? undefined : cur), 1500);
      }
    });
  };
  const openImageMenu = (e: MouseEvent, image: GeneratedImage) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        ...(onAsk ? [{ label: '分支追问这张图', icon: <GitBranch size={14} />, onSelect: () => { setPreviewIdx(null); onAsk(image); } }] : []),
        ...(onEdit ? [{ label: '修改这张图', icon: <ImagePlus size={14} />, onSelect: () => { setPreviewIdx(null); onEdit(image); } }] : []),
        { label: '复制图片', icon: <Copy size={14} />, onSelect: () => copyImg(image) },
        { label: '保存图片', icon: <Download size={14} />, onSelect: () => save(image) },
        { label: '查看位置', icon: <FolderOpen size={14} />, onSelect: () => void invoke('attachment.reveal', { id: image.id, name: image.name }).catch(() => {}) },
      ],
    });
  };
  const cards = images.map(image => {
    const label = imageBadgeLabel(image, captions);
    return (
      <div className="generated-image" key={image.id}>
        <button type="button" className="generated-image-preview" aria-label={label ? `查看 ${label}` : '查看生成图片大图'} onClick={()=>openPreview(image)} onContextMenu={e => openImageMenu(e, image)}>
          <img src={attachmentUrl(image)} alt={label ?? '生成的图片'} loading="lazy" />
        </button>
        {label && <span className="generated-image-badge" title={label}>{renderUnicodeSubSup(label, `cap-${image.id}`)}</span>}
      </div>
    );
  });
  const previewLabel = preview ? imageBadgeLabel(preview, captions) : undefined;
  const modalTitle = previewLabel
    ? `${(previewIdx ?? 0) + 1} / ${gallery.length} · ${previewLabel}`
    : `${(previewIdx ?? 0) + 1} / ${gallery.length}`;
  return <div className="generated-images" aria-label="生成的图片">
    {cards.length >= 3 ? <ImageCarousel slides={cards} /> : cards}
    {preview && previewIdx !== null && (
      <Modal
        title={modalTitle}
        onClose={() => setPreviewIdx(null)}
        className="generated-image-modal"
      >
        <div className="generated-image-full" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          {hasMultiple && (
            <button
              type="button"
              aria-label="上一张"
              title="上一张 (←)"
              onClick={() => setPreviewIdx((previewIdx - 1 + gallery.length) % gallery.length)}
              style={{
                flexShrink: 0, width: 36, height: 36, borderRadius: '50%', display: 'grid', placeItems: 'center',
                background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.12)',
                color: '#f3f4f6', cursor: 'pointer',
              }}
            >
              <ChevronLeft size={20} />
            </button>
          )}
          <img src={attachmentUrl(preview)} alt="生成的图片大图" onContextMenu={e => openImageMenu(e, preview)} style={hasMultiple ? { maxWidth: 'calc(100% - 96px)' } : undefined} />
          {hasMultiple && (
            <button
              type="button"
              aria-label="下一张"
              title="下一张 (→)"
              onClick={() => setPreviewIdx((previewIdx + 1) % gallery.length)}
              style={{
                flexShrink: 0, width: 36, height: 36, borderRadius: '50%', display: 'grid', placeItems: 'center',
                background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.12)',
                color: '#f3f4f6', cursor: 'pointer',
              }}
            >
              <ChevronRight size={20} />
            </button>
          )}
        </div>
        <footer className="modal-footer" style={{ gap: 14, flexWrap: 'wrap' }}>
          {onAsk && (
            <button type="button" className="secondary-button" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => { setPreviewIdx(null); onAsk(preview); }}>
              <GitBranch size={14} />分支追问
            </button>
          )}
          {onEdit && (
            <button type="button" className="secondary-button" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => { setPreviewIdx(null); onEdit(preview); }}>
              <ImagePlus size={14} />修改这张图
            </button>
          )}
          <button type="button" className="secondary-button" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => void invoke('attachment.reveal', { id: preview.id, name: preview.name }).catch(() => {})}>
            <FolderOpen size={14} />查看位置
          </button>
          <button type="button" className="secondary-button" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => copyImg(preview)}>
            {copiedId === preview.id ? <Check size={14} /> : <Copy size={14} />}{copiedId === preview.id ? '已复制' : '复制图片'}
          </button>
          <button type="button" className="primary-button" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => save(preview)}>
            <Download size={14} />{saved === preview.id ? '已保存' : '保存图片'}
          </button>
        </footer>
      </Modal>
    )}
    <ContextMenu menu={menu} onClose={() => setMenu(null)} />
  </div>;
}

/** The explicit button is the permission to generate; ordinary/automatic room speech stays text-only. */
export function ImageGenerationDialog({snapshot,invoke,text,attachments,onClose,onSent}:{snapshot:Snapshot;invoke:Invoke;text:string;attachments:Attachment[];onClose:()=>void;onSent:()=>void}){
  const team=useTeam(),members=team.members.filter(member=>member.executor==='codex');
  const [description,setDescription]=useState(text),[memberId,setMemberId]=useState(members[0]?.id??''),[sending,setSending]=useState(false);
  const attach=useAttachments(invoke,attachments);
  const provider=snapshot.providers.find(info=>info.id==='codex');
  const invalid=attach.items.some(file=>file.kind!=='image'||file.size>IMAGE_SEND_MAX);
  const available=snapshot.backendReady&&provider?.available&&provider.auth==='subscription'&&provider.capabilities.imageGeneration===true;
  async function generate(){
    if(!description.trim()||sending||invalid||!available)return;
    const sessionIds=new Set(snapshot.sessions.filter(session=>session.purpose==='room-image'&&(session.memberId??session.provider)===memberId).map(session=>session.id));
    const uncertain=snapshot.runs.some(run=>sessionIds.has(run.sessionId)&&(run.status==='unknown'||run.delivery==='unknown')&&!run.imageGenerationAcknowledgedAt);
    if(uncertain&&!window.confirm('上次图片请求的结果未知。请先核对聊天内容和活动记录。确认后将发送这次新请求，不会重发上次请求。'))return;
    setSending(true);
    try{await invoke('room.generateImage',{text:description.trim(),memberId,attachments:attach.items,acknowledgeUnknown:uncertain});onSent();}catch{}finally{setSending(false);}
  }
  return <Modal title="生成图片" onClose={()=>{if(!sending)onClose();}}>
    <div className="modal-body image-generation-form">
      <label>绘图成员<MemberSelect aria-label="绘图成员" value={memberId} onChange={event=>setMemberId(event.target.value)} disabled={sending}>{members.map(member=><option key={member.id} value={member.id}>{member.name}</option>)}</MemberSelect></label>
      <label>画面描述<textarea aria-label="画面描述" autoFocus rows={5} value={description} onChange={event=>setDescription(event.target.value)} disabled={sending}/></label>
      <div className={`image-generation-references ${attach.dragging?'dragging':''}`} {...attach.dropTarget}><AttachButton onPick={()=>void attach.pick()} busy={attach.busy} disabled={sending} title="添加参考图片"/><AttachmentTray items={attach.items} onRemove={attach.remove}/></div>
      {invalid&&<p className="room-error" role="alert">请移除非图片附件或超过 5 MB 的图片。</p>}
      {!available&&<p role="alert">请先连接支持绘图的新版 ChatGPT。</p>}
    </div>
    <footer className="modal-footer" style={{ gap: 16 }}><button type="button" className="secondary-button" onClick={onClose} disabled={sending}>取消</button><button type="button" className="primary-button" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={()=>void generate()} disabled={!available||!memberId||!description.trim()||invalid||attach.busy||sending||snapshot.room.state.active}>{sending?<LoaderCircle size={15} className="spin"/>:<ImagePlus size={15}/>}开始生成</button></footer>
  </Modal>;
}
