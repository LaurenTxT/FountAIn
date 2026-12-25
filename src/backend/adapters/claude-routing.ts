import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type DailyClaudeModel = 'opus' | 'sonnet' | 'fable' | 'inherit';

export interface ClaudeRoutesConfig {
  enabled: boolean;
  daily: string;
  work: string;
  baseUrl: string;
  dailyModel: DailyClaudeModel;
  availableProfiles: string[];
}

export function claudeLane(room: string | undefined, meeting: boolean, purpose?: string, formal = false) {
  if (formal || purpose?.startsWith('flow-') || purpose === 'room-minutes') return 'work';
  if (purpose === 'room-summary' || purpose === 'room-hand') return 'daily';
  if (room === 'global' || room?.startsWith('report:')) return 'daily';
  return room?.startsWith('project:') && !meeting ? 'daily' : 'work';
}

export function dailyClaudeModel(home = homedir()) {
  const file = join(home, '.fountain', 'claude-routes.json');
  if (!existsSync(file)) return;
  try {
    const config = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (config.enabled === false) return;
    const model = config.dailyModel;
    return model === 'opus' || model === 'sonnet' || model === 'fable' ? model : undefined;
  } catch {
    // Invalid config blocks dispatch in claudeRoute.
    return;
  }
}

function listCcSwitchProfiles(home = homedir()): string[] {
  const dbPath = join(home, '.cc-switch', 'cc-switch.db');
  if (!existsSync(dbPath)) return [];
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db.prepare("SELECT name FROM providers WHERE app_type='claude-desktop' ORDER BY name").all() as { name?: unknown }[];
      return rows.map(r => (typeof r.name === 'string' ? r.name.trim() : '')).filter(Boolean);
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

function normalizeDailyModel(value: unknown): DailyClaudeModel {
  return value === 'sonnet' || value === 'fable' || value === 'inherit' ? value : 'opus';
}

export function readClaudeRoutesConfig(home = homedir()): ClaudeRoutesConfig {
  const file = join(home, '.fountain', 'claude-routes.json');
  const availableProfiles = listCcSwitchProfiles(home);
  if (!existsSync(file)) {
    return {
      enabled: false,
      daily: availableProfiles.find(p => p === '日常') ?? availableProfiles[0] ?? '',
      work: availableProfiles.find(p => p === '工作') ?? availableProfiles[1] ?? '',
      baseUrl: '',
      dailyModel: 'opus',
      availableProfiles,
    };
  }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return {
      enabled: raw.enabled !== false,
      daily: typeof raw.daily === 'string' ? raw.daily : '',
      work: typeof raw.work === 'string' ? raw.work : '',
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : '',
      dailyModel: normalizeDailyModel(raw.dailyModel),
      availableProfiles,
    };
  } catch {
    return { enabled: false, daily: '', work: '', baseUrl: '', dailyModel: 'opus', availableProfiles };
  }
}

export function writeClaudeRoutesConfig(
  input: { enabled: boolean; daily: string; work: string; baseUrl: string; dailyModel?: DailyClaudeModel },
  home = homedir(),
): ClaudeRoutesConfig {
  const file = join(home, '.fountain', 'claude-routes.json');
  const payload = {
    enabled: Boolean(input.enabled),
    daily: String(input.daily ?? '').trim(),
    work: String(input.work ?? '').trim(),
    baseUrl: String(input.baseUrl ?? '').trim(),
    dailyModel: normalizeDailyModel(input.dailyModel),
  };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return readClaudeRoutesConfig(home);
}

// Opt-in per computer. Never change CC Switch's global selection or copy its keys to disk.
export function claudeRoute(env: NodeJS.ProcessEnv, lane: 'daily' | 'work', home = homedir()) {
  const file = join(home, '.fountain', 'claude-routes.json');
  if (env.FOUNTAIN_CLAUDE_AUTH_MODE !== 'api' || !existsSync(file)) return;
  try {
    const config = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (config.enabled === false) return;
    const base = new URL(config.baseUrl);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash ||
        new URL(env.FOUNTAIN_CLAUDE_BASE_URL || '').href !== base.href) throw Error();
    const db = new DatabaseSync(join(home, '.cc-switch', 'cc-switch.db'), { readOnly: true });
    try {
      const rows = db.prepare("SELECT name, settings_config FROM providers WHERE app_type='claude-desktop' AND name IN (?, ?)").all(config.daily, config.work);
      const name = config[lane];
      if (rows.length !== 2 || new Set(rows.map(row => row.name)).size !== 2) throw Error();
      const keys = rows.map(row => {
        const source = JSON.parse(String(row.settings_config)).env;
        if (new URL(source.ANTHROPIC_BASE_URL).href !== base.href) throw Error();
        const key = source.ANTHROPIC_AUTH_TOKEN || source.ANTHROPIC_API_KEY;
        if (typeof key !== 'string' || !key.trim()) throw Error();
        return key.trim();
      });
      if (keys[0] === keys[1]) throw Error();
      return { name: String(name), key: keys[rows.findIndex(row => row.name === name)]! };
    } finally { db.close(); }
  } catch {
    throw new Error('Claude 自动选路失败，请检查 CC Switch 的两条独立配置及 API 地址。已停止发送，避免误用其他渠道。');
  }
}
