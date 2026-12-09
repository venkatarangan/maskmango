import { describe, expect, it } from 'vitest';
import {
  STORAGE_KEY,
  applyOverrides,
  defaultSettings,
  diffFromDefaults,
  loadSettings,
  sanitizeOverrides,
  saveSettings,
} from '../../src/app/settings';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
    removeItem: (k: string) => void delete data[k],
  };
}

describe('settings overrides', () => {
  it('starts from the config defaults', () => {
    const s = defaultSettings();
    expect(s.categories.aadhaar).toBe(true);
    expect(s.categories.religion).toBe(false);
    expect(s.dpiMode).toBe('original');
  });

  it('stores only what differs from the defaults, and restores it', () => {
    const store = memoryStorage();
    const s = defaultSettings();
    s.noise = 'high';
    s.categories.religion = true;
    saveSettings(s, store);
    expect(JSON.parse(store.data[STORAGE_KEY])).toEqual({ noise: 'high', categories: { religion: true } });
    expect(loadSettings(store)).toEqual(s);
  });

  it('remembers the chosen document languages, in settings order, and nothing for English only', () => {
    const store = memoryStorage();
    const s = defaultSettings();
    expect(s.languages).toEqual([]);
    s.languages = ['tam', 'hin'];
    saveSettings(s, store);
    expect(JSON.parse(store.data[STORAGE_KEY])).toEqual({ languages: ['tam', 'hin'] });
    expect(loadSettings(store).languages).toEqual(['hin', 'tam']);
    saveSettings({ ...s, languages: [] }, store);
    expect(store.data[STORAGE_KEY]).toBeUndefined();
  });

  it('ignores unknown languages in storage', () => {
    expect(sanitizeOverrides({ languages: ['hin', 'xx', 3] })).toEqual({ languages: ['hin'] });
    expect(sanitizeOverrides({ languages: 'hin' })).toEqual({});
  });

  it('has QR codes and faces on and signatures off by default', () => {
    const c = defaultSettings().categories;
    expect([c.qr, c.face, c.signature]).toEqual([true, true, false]);
  });

  it('removes the stored entry when everything is back to default', () => {
    const store = memoryStorage({ [STORAGE_KEY]: '{"noise":"high"}' });
    saveSettings(defaultSettings(), store);
    expect(store.data[STORAGE_KEY]).toBeUndefined();
  });

  it('drops invalid or unknown values', () => {
    const clean = sanitizeOverrides({ noise: 'loud', fill: 'red', dpiMode: 'huge', paddingRatio: 5, categories: { aadhaar: 'yes', bogus: true, pan: false } });
    expect(clean).toEqual({ categories: { pan: false } });
    expect(applyOverrides(defaultSettings(), clean).categories.pan).toBe(false);
  });

  it('survives broken JSON and missing or throwing storage', () => {
    expect(loadSettings(memoryStorage({ [STORAGE_KEY]: '{nope' }))).toEqual(defaultSettings());
    expect(loadSettings(null)).toEqual(defaultSettings());
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadSettings(throwing)).toEqual(defaultSettings());
    expect(() => saveSettings({ ...defaultSettings(), noise: 'low' }, throwing)).not.toThrow();
  });

  it('diffFromDefaults is empty for defaults', () => {
    expect(diffFromDefaults(defaultSettings())).toEqual({});
  });
});
