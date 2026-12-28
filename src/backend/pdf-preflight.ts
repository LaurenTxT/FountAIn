import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import type {FileChange} from '../shared/project-flow';

export interface PdfCheck {errors:string[]; notes:string[]}
const inspect = String.raw`
import sys, json, re, pathlib
import pymupdf as pdf
sys.stdout.reconfigure(encoding='utf-8')
root=pathlib.Path(sys.argv[1]).resolve()
errors,notes=[],[]
for name in json.loads(sys.argv[2]):
    file=(root/name).resolve()
    if not file.is_relative_to(root) or not file.is_file():
        notes.append(name+' 未核验路径')
        continue
    try:
        with pdf.open(file,filetype='pdf') as doc:
            if doc.needs_pass:
                notes.append(name+' 加密，未核验')
                continue
            if not len(doc): errors.append(name+' 无页面')
            for page in doc:
                tag=name+' p'+str(page.number+1)
                r=page.rect
                pix=page.get_pixmap(matrix=pdf.Matrix(min(1,960/max(r.width,r.height)),min(1,960/max(r.width,r.height))),colorspace=pdf.csGRAY)
                if pix.is_unicolor: notes.append(tag+' 疑似空白')
                del pix
                spans=[s for b in page.get_text('dict',flags=0)['blocks'] for line in b.get('lines',[]) for s in line['spans']]
                text=' '.join(s['text'] for s in spans if not s['flags']&8)
                if not text.strip(): notes.append(tag+' 无可核验正文')
                if text.count(chr(65533))>=2: notes.append(tag+' 文本提取异常，需目视核对')
                if sum(len(s['text']) for s in spans if s['size']<6)>100: notes.append(tag+' 小于6pt的文字较多')
                if any(g[1]==0 and g[0] not in (9,10,13,32) for t in page.get_texttrace() if t['type']!=3 for g in t['chars']):
                    errors.append(tag+' 存在缺失字形')
                raw=re.findall(r'\\(?:frac|sqrt|overline|begin)\{[^}]{1,28}\}|\b(?:A|E|EQ|HALT|REGULAR|INFINITE)_(?:TM|DFA|NFA|CFG)\b|[01abxy]\^[npik]|[A-Za-z]_\{[^}]{1,18}\}',text)
                if len(raw)>=3 and not re.search(r'LaTeX|TeX 源码|语法示例',text,re.I):
                    errors.append(tag+' 疑似公式未排版 '+', '.join(raw[:4]))
    except (pdf.FileDataError,pdf.EmptyFileError):
        errors.append(name+' 文件损坏或为空')
    except Exception:
        notes.append(name+' 未完成检查')
print(json.dumps(dict(errors=errors[:8],notes=notes[:6])))
`;

export async function inspectPdfs(root:string, changes:FileChange[]):Promise<PdfCheck> {
  const files=changes.filter(c=>c.kind!=='deleted' && /\.pdf$/i.test(c.path)).map(c=>c.path);
  if(!files.length) return {errors:[],notes:[]};
  try {
    const {stdout}=await promisify(execFile)(process.platform==='win32'?'python':'python3',
      ['-I','-X','utf8','-c',inspect,path.resolve(root),JSON.stringify(files)],
      {timeout:30000,windowsHide:true,cwd:path.dirname(process.execPath)});
    return JSON.parse(stdout);
  } catch {
    return {errors:[],notes:['PDF 自动检查未完成（检查 Python、PyMuPDF 或超时），请人工确认。']};
  }
}
