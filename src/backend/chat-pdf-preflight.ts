import {readdir,stat} from 'node:fs/promises';
import path from 'node:path';
import {inspectPdfs,type PdfCheck} from './pdf-preflight';

const excluded = new Set(['.git','node_modules','.fountain','.venv','venv','__pycache__','教材','复习资料']);
export async function chatPdfSnapshot(root:string):Promise<Map<string,string>|undefined> {
  const files = new Map<string,string>();
  let visited=0;
  async function walk(relative:string):Promise<void> {
    for(const entry of await readdir(path.join(root,relative),{withFileTypes:true})) {
      if(++visited>30000) throw Error('scan limit');
      if(entry.isSymbolicLink() || excluded.has(entry.name) || entry.name.startsWith('.')) continue;
      const name=path.posix.join(relative,entry.name);
      if(entry.isDirectory()) await walk(name);
      else if(entry.isFile() && /\.pdf$/i.test(name)) {
        const info=await stat(path.join(root,name));
        files.set(name,JSON.stringify([info.size,info.mtimeMs,info.ctimeMs]));
      }
    }
  }
  try {await walk('');return files;} catch {return undefined;}
}
export async function inspectChatPdfs(root:string,before:Map<string,string>):Promise<PdfCheck> {
  const after=await chatPdfSnapshot(root);
  if(!after)return {errors:[],notes:['PDF 文件扫描未完成，请人工确认。']};
  return inspectPdfs(root,[...after].filter(([name,stamp])=>before.get(name)!==stamp).map(([name])=>({path:name,kind:before.has(name)?'modified':'added'})));
}
