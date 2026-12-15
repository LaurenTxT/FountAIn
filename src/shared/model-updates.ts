export interface ModelOptionLike {
  id: string;
  label?: string;
}

export interface ModelUpgradeSuggestion {
  memberId: string;
  memberName: string;
  provider: string;
  currentModel: string;
  nextModel: string;
  nextLabel: string;
}

const FAMILY_TOKENS = ['astra', 'sol', 'terra', 'luna', 'opus', 'sonnet', 'haiku', 'fable', 'carbon', 'neon', 'flash', 'pro', 'reasoner', 'chat'] as const;

function modelFamily(id: string): string {
  const lower = id.toLowerCase();
  for (const token of FAMILY_TOKENS) {
    if (lower.includes(token)) return token;
  }
  return '';
}

function modelVersionTuple(id: string): number[] {
  const nums = id.match(/\d+/g);
  return nums ? nums.map(n => Number(n)) : [];
}

function isNewerVersion(a: number[], b: number[]): boolean {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    if (va !== vb) return va > vb;
  }
  return false;
}

/**
 * Given a member's currently configured model ID and the live models reported by its provider CLI,
 * returns the newest model in the same family (e.g. gpt-6.2-astra -> gpt-6.3-astra) if strictly newer.
 */
export function findNewerModelInFamily(
  currentModel: string | undefined,
  available: ModelOptionLike[] | undefined,
): { id: string; label: string } | null {
  if (!currentModel || !available?.length) return null;
  const curFam = modelFamily(currentModel);
  const curVer = modelVersionTuple(currentModel);
  if (!curFam || curVer.length === 0) return null;

  let best: { id: string; label: string; ver: number[] } | null = null;
  for (const item of available) {
    if (!item.id || item.id === currentModel) continue;
    if (modelFamily(item.id) !== curFam) continue;
    const ver = modelVersionTuple(item.id);
    if (ver.length === 0) continue;
    if (isNewerVersion(ver, curVer) && (!best || isNewerVersion(ver, best.ver))) {
      best = { id: item.id, label: item.label || item.id, ver };
    }
  }
  return best ? { id: best.id, label: best.label } : null;
}
