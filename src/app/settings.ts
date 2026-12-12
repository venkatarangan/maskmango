// Visitor overrides of the defaults in config.ts. Only the differences are stored (localStorage),
// so a changed default reaches everyone who has not touched that setting. Files are never stored.
import { config, type CategoryId, type DpiMode, type NoiseLevel } from '../config';
import { sanitizeLanguages } from '../core/ocr/languages';

export const STORAGE_KEY = 'maskmango.settings.v1';

export interface Settings {
  categories: Record<CategoryId, boolean>;
  fill: string;
  noise: NoiseLevel;
  paddingRatio: number;
  dpiMode: DpiMode;
  autoVerify: boolean;
  /** Download and share under a random file name instead of the original one. */
  randomName: boolean;
  /** Extra document languages besides English (Hindi 'hin', Tamil 'tam'...). */
  languages: string[];
}
export type Overrides = Partial<Omit<Settings, 'categories'>> & { categories?: Partial<Record<CategoryId, boolean>> };

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const NOISE: NoiseLevel[] = ['low', 'medium', 'high'];
const DPI: DpiMode[] = ['original', 'small', 'medium', 'large'];
const FILLS = Object.values(config.redaction.fillChoices) as string[];

export function defaultSettings(): Settings {
  return {
    categories: Object.fromEntries(config.categories.map((c) => [c.id, c.defaultOn])) as Record<CategoryId, boolean>,
    fill: config.redaction.fill,
    noise: config.redaction.noise,
    paddingRatio: config.redaction.paddingRatio,
    dpiMode: config.output.pdf.dpiMode,
    autoVerify: config.verify.auto,
    randomName: config.output.randomName,
    languages: [],
  };
}

/** Keeps only well-formed overrides; anything unknown or invalid (old versions, hand edits) is dropped. */
export function sanitizeOverrides(raw: unknown): Overrides {
  const out: Overrides = {};
  if (typeof raw !== 'object' || raw === null) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.categories === 'object' && r.categories !== null) {
    const known = new Set<string>(config.categories.map((c) => c.id));
    const cats: Partial<Record<CategoryId, boolean>> = {};
    for (const [id, on] of Object.entries(r.categories)) {
      if (known.has(id) && typeof on === 'boolean') cats[id as CategoryId] = on;
    }
    out.categories = cats;
  }
  if (typeof r.fill === 'string' && FILLS.includes(r.fill)) out.fill = r.fill;
  if (NOISE.includes(r.noise as NoiseLevel)) out.noise = r.noise as NoiseLevel;
  if (typeof r.paddingRatio === 'number' && r.paddingRatio >= 0 && r.paddingRatio <= 0.5) out.paddingRatio = r.paddingRatio;
  if (DPI.includes(r.dpiMode as DpiMode)) out.dpiMode = r.dpiMode as DpiMode;
  if (typeof r.autoVerify === 'boolean') out.autoVerify = r.autoVerify;
  if (typeof r.randomName === 'boolean') out.randomName = r.randomName;
  if (Array.isArray(r.languages)) out.languages = sanitizeLanguages(r.languages);
  return out;
}

export function applyOverrides(base: Settings, overrides: Overrides): Settings {
  return { ...base, ...overrides, categories: { ...base.categories, ...overrides.categories } };
}

/** What differs from the defaults: the only thing worth saving. */
export function diffFromDefaults(settings: Settings): Overrides {
  const base = defaultSettings();
  const out: Record<string, unknown> = {};
  for (const key of ['fill', 'noise', 'paddingRatio', 'dpiMode', 'autoVerify', 'randomName'] as const) {
    if (settings[key] !== base[key]) out[key] = settings[key];
  }
  if (settings.languages.join() !== base.languages.join()) out.languages = [...settings.languages];
  const categories = Object.fromEntries(
    (Object.keys(base.categories) as CategoryId[]).filter((id) => settings.categories[id] !== base.categories[id]).map((id) => [id, settings.categories[id]]),
  );
  if (Object.keys(categories).length) out.categories = categories;
  return out as Overrides;
}

// localStorage can be missing or throw (private modes, blocked storage): settings then last one visit.
function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadSettings(storage: StorageLike | null = defaultStorage()): Settings {
  try {
    const text = storage?.getItem(STORAGE_KEY);
    return applyOverrides(defaultSettings(), text ? sanitizeOverrides(JSON.parse(text)) : {});
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(settings: Settings, storage: StorageLike | null = defaultStorage()): void {
  try {
    const diff = diffFromDefaults(settings);
    if (Object.keys(diff).length) storage?.setItem(STORAGE_KEY, JSON.stringify(diff));
    else storage?.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable or full: keep going without saving */
  }
}

export function clearSettings(storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    /* nothing to clear */
  }
}
