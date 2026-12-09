// Document languages (spec B4). English is always read; Settings can add the Indian languages in
// config.ocr.optionalLanguages. Their data files are not in the app's first download: each is fetched
// from our own origin the first time a file is processed with it chosen, then kept by the service worker.
import { config } from '../../config';

export type OptionalLanguage = (typeof config.ocr.optionalLanguages)[number];
export type LanguageCode = OptionalLanguage['code'];

const CODES = new Set<string>(config.ocr.optionalLanguages.map((l) => l.code));

export const optionalLanguages = config.ocr.optionalLanguages;

/** Keeps known codes only, each once, in the order of the settings list. */
export function sanitizeLanguages(raw: unknown): LanguageCode[] {
  if (!Array.isArray(raw)) return [];
  const wanted = new Set(raw.filter((c): c is string => typeof c === 'string' && CODES.has(c)));
  return config.ocr.optionalLanguages.map((l) => l.code).filter((c) => wanted.has(c));
}

/** The Tesseract language string: English first, then the chosen languages ("eng+hin+tam"). */
export function languageString(extra: readonly string[] = []): string {
  return [...config.ocr.languages, ...sanitizeLanguages(extra)].join('+');
}

/** The traineddata file a language needs, relative to the language folder. */
export const languageFile = (code: string): string => `${code}.traineddata.gz`;

/** Total download for a set of languages, in bytes. */
export function languageBytes(codes: readonly string[]): number {
  const set = new Set(codes);
  return config.ocr.optionalLanguages.filter((l) => set.has(l.code)).reduce((n, l) => n + l.bytes, 0);
}

/**
 * Languages the browser's language list suggests ("hi-IN", "ta"), excluding the ones already chosen. Only
 * ever shown as a one-line hint: nothing is downloaded without the visitor's say-so.
 */
export function suggestedLanguages(browserLanguages: readonly string[], chosen: readonly string[] = []): OptionalLanguage[] {
  const have = new Set(chosen);
  const seen = new Set<string>();
  const out: OptionalLanguage[] = [];
  for (const tag of browserLanguages) {
    const primary = tag.toLowerCase().split(/[-_]/)[0];
    for (const l of config.ocr.optionalLanguages) {
      if ((l.locales as readonly string[]).includes(primary) && !have.has(l.code) && !seen.has(l.code)) {
        seen.add(l.code);
        out.push(l);
      }
    }
  }
  return out;
}
