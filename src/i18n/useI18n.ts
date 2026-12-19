import { useAppStore } from '../store/useAppStore';
import { t } from './index';

/** Subscribe to the language so switching re-renders every translated view. */
export function useI18n() {
  const language = useAppStore((s) => s.language);
  return { language, t };
}
