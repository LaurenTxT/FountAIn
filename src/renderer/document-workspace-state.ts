import { projectFileLink } from '../shared/round-results';
import type { EmbeddedDocument } from '../shared/round-results';

export type DocumentSelection = { projectId: string; target: string; edit?: boolean };
export type DocumentPreview = {
  relativePath: string; openable: boolean; directory: boolean;
  document?: { content: string; language: string; truncated: boolean };
  media?: EmbeddedDocument;
  previewError?: string;
};
export interface OpenDocument {
  id: string;
  target: string;
  aliases?: string[];
  preview?: DocumentPreview;
  error?: string;
  draft: string;
  editing: boolean;
  saving: boolean;
}
export interface EditorGroup { id: number; tabs: string[]; active?: string }
export interface DocumentWorkspaceState {
  documents: Record<string, OpenDocument>;
  groups: EditorGroup[];
  activeGroup: number;
  nextGroup: number;
  direction: 'columns' | 'rows';
}
export type DocumentAction =
  | { type: 'open'; targets: string[]; group?: number; edit?: boolean }
  | { type: 'loaded'; id: string; preview: DocumentPreview }
  | { type: 'error'; id: string; error: string }
  | { type: 'draft'; id: string; draft: string }
  | { type: 'edit'; id: string; editing: boolean }
  | { type: 'saving'; id: string; saving: boolean }
  | { type: 'saved'; id: string; content: string }
  | { type: 'reload'; id: string }
  | { type: 'focus'; group: number; id?: string }
  | { type: 'close'; group: number; id: string }
  | { type: 'split'; group: number; direction: 'columns' | 'rows' }
  | { type: 'merge' }
  | { type: 'move'; id: string; source: number; group: number; before?: string };

export const documentKey = (target: string) => (projectFileLink(target) ?? target).replaceAll('\\', '/').replace(/^\.\//, '');
const matchesDocument = (doc: OpenDocument, target: string) => [doc.target, ...doc.aliases ?? [], ...(doc.preview ? [doc.preview.relativePath] : [])].some(name => documentKey(name) === documentKey(target));
export const documentDirty = (doc: OpenDocument) => Boolean(doc.preview?.document && doc.draft !== doc.preview.document.content);
export function initialDocumentWorkspace(): DocumentWorkspaceState {
  return { documents: {}, groups: [{ id: 1, tabs: [] }], activeGroup: 1, nextGroup: 2, direction: 'columns' };
}
/** Shared buffers survive tab switches, moves and duplicate views in editor groups. */
export function documentWorkspaceReducer(state: DocumentWorkspaceState, action: DocumentAction): DocumentWorkspaceState {
  if (action.type === 'open') {
    const documents = { ...state.documents };
    const groupId = action.group ?? state.activeGroup;
    const group = state.groups.find(item => item.id === groupId) ?? state.groups[0];
    const tabs = [...group.tabs];
    for (const target of action.targets) {
      const key = documentKey(target);
      const existing = Object.values(documents).find(doc => matchesDocument(doc, key));
      const id = existing?.id ?? key;
      if (!existing) documents[id] = { id, target, draft: '', editing: Boolean(action.edit), saving: false };
      else if (action.edit) documents[id] = { ...existing, editing: true };
      if (!tabs.includes(id)) tabs.push(id);
    }
    const last = action.targets.at(-1);
    const active = last === undefined ? group.active : Object.values(documents).find(doc => matchesDocument(doc, last))?.id;
    return { ...state, documents, activeGroup: group.id, groups: state.groups.map(item => item.id === group.id ? { ...item, tabs, active } : item) };
  }
  if (['loaded', 'error', 'draft', 'edit', 'saving', 'saved', 'reload'].includes(action.type)) {
    const change = action as Extract<DocumentAction, { id: string }>;
    const doc = state.documents[change.id];
    if (!doc) return state;
    if (action.type === 'loaded') {
      const existing = Object.values(state.documents).find(other => other.id !== doc.id && other.preview?.relativePath === action.preview.relativePath);
      if (existing) {
        const documents = { ...state.documents, [existing.id]: { ...existing, aliases: [...existing.aliases ?? [], doc.target], editing: existing.editing || doc.editing } };
        delete documents[doc.id];
        return { ...state, documents, groups: state.groups.map(group => ({ ...group, tabs: [...new Set(group.tabs.map(id => id === doc.id ? existing.id : id))], active: group.active === doc.id ? existing.id : group.active })) };
      }
    }
    let next = doc;
    if (action.type === 'loaded') next = { ...doc, preview: action.preview, draft: action.preview.document?.content ?? '', error: undefined };
    if (action.type === 'error') next = { ...doc, saving: false, error: action.error };
    if (action.type === 'draft') next = { ...doc, draft: action.draft };
    if (action.type === 'edit') next = { ...doc, editing: action.editing };
    if (action.type === 'saving') next = { ...doc, saving: action.saving, error: undefined };
    if (action.type === 'reload') next = { ...doc, preview: undefined, error: undefined, draft: '' };
    if (action.type === 'saved' && doc.preview?.document) next = { ...doc, saving: false, preview: { ...doc.preview, document: { ...doc.preview.document, content: action.content } } };
    return { ...state, documents: { ...state.documents, [doc.id]: next } };
  }
  if (action.type === 'focus') return { ...state, activeGroup: action.group, groups: state.groups.map(group => group.id === action.group && action.id && group.tabs.includes(action.id) ? { ...group, active: action.id } : group) };
  if (action.type === 'split') {
    const group = state.groups.find(item => item.id === action.group);
    if (!group) return state;
    const copy = { id: state.nextGroup, tabs: group.active ? [group.active] : [], active: group.active };
    const groups = [...state.groups];
    groups.splice(groups.indexOf(group) + 1, 0, copy);
    return { ...state, groups, nextGroup: state.nextGroup + 1, activeGroup: copy.id, direction: action.direction };
  }
  if (action.type === 'merge') {
    const tabs = [...new Set(state.groups.flatMap(group => group.tabs))];
    const active = state.groups.find(group => group.id === state.activeGroup)?.active ?? tabs[0];
    return { ...state, groups: [{ id: 1, tabs, active }], activeGroup: 1 };
  }
  let groups = state.groups;
  if (action.type === 'close') groups = groups.map(group => {
    if (group.id !== action.group) return group;
    const index = group.tabs.indexOf(action.id);
    const tabs = group.tabs.filter(id => id !== action.id);
    return { ...group, tabs, active: group.active === action.id ? tabs[Math.min(index, tabs.length - 1)] : group.active };
  });
  if (action.type === 'move') {
    if (action.source === action.group && action.before === action.id) return state;
    if (!groups.some(group => group.id === action.group) || !groups.find(group => group.id === action.source)?.tabs.includes(action.id)) return state;
    groups = groups.map(group => {
      if (group.id !== action.source && group.id !== action.group) return group;
      const tabs = group.tabs.filter(id => id !== action.id);
      if (group.id === action.group) {
        const before = action.before ? tabs.indexOf(action.before) : -1;
        tabs.splice(before < 0 ? tabs.length : before, 0, action.id);
      }
      return { ...group, tabs, active: group.id === action.group ? action.id : group.active === action.id ? tabs[0] : group.active };
    });
  }
  const activeGroup = action.type === 'move' ? action.group : state.activeGroup;
  groups = groups.filter(group => group.tabs.length || group.id === activeGroup);
  if (!groups.length) groups = [{ id: 1, tabs: [] }];
  const ids = new Set(groups.flatMap(group => group.tabs));
  return { ...state, groups, activeGroup: groups.some(group => group.id === activeGroup) ? activeGroup : groups[0].id, documents: Object.fromEntries(Object.entries(state.documents).filter(([id]) => ids.has(id))) };
}
