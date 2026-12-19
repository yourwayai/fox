import type { Language } from '../types';
import { en } from './en';

/**
 * Lightweight i18n with Chinese source strings as keys.
 *
 * Using the Chinese copy as the dictionary key keeps every call site readable
 * (`t('保存更改')`) and makes missing translations obvious: they simply render
 * the Chinese source instead of a placeholder key.
 */
let currentLanguage: Language = 'zh';

export function setI18nLanguage(language: Language): void {
  currentLanguage = language;
}

export function getI18nLanguage(): Language {
  return currentLanguage;
}

export function t(
  source: string,
  vars?: Record<string, string | number>
): string {
  const template = currentLanguage === 'en' ? en[source] ?? source : source;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match
  );
}

export function hasEnglishTranslation(source: string): boolean {
  return Object.prototype.hasOwnProperty.call(en, source);
}

export const englishDictionary = en;
