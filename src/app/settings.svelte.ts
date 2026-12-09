import { clearSettings, defaultSettings, loadSettings, saveSettings } from './settings';

/** Live settings. Bind UI to its fields, then call persist() after a change. */
export const settings = $state(loadSettings());

export function persist(): void {
  saveSettings($state.snapshot(settings));
}

export function resetSettings(): void {
  Object.assign(settings, defaultSettings());
  clearSettings();
}
