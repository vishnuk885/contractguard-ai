import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { isRtlLanguage, isSupportedLanguageCode } from '../../../shared/languages.ts';
import { enTranslations } from './locales/en.ts';
import {
  arTranslations,
  deTranslations,
  esTranslations,
  frTranslations,
  jaTranslations,
  zhTranslations,
} from './locales/intl_west.ts';
import {
  bnTranslations,
  hiTranslations,
  knTranslations,
  mlTranslations,
  mrTranslations,
  paTranslations,
  taTranslations,
  teTranslations,
} from './locales/intl_indic.ts';

const resources = {
  en: { translation: enTranslations },
  es: { translation: esTranslations },
  fr: { translation: frTranslations },
  de: { translation: deTranslations },
  ar: { translation: arTranslations },
  zh: { translation: zhTranslations },
  ja: { translation: jaTranslations },
  hi: { translation: hiTranslations },
  te: { translation: teTranslations },
  ta: { translation: taTranslations },
  kn: { translation: knTranslations },
  ml: { translation: mlTranslations },
  bn: { translation: bnTranslations },
  mr: { translation: mrTranslations },
  pa: { translation: paTranslations },
};

export function applyDocumentLocale(languageCode?: string | null) {
  const code = isSupportedLanguageCode(languageCode) ? languageCode : 'en';
  if (typeof document !== 'undefined') {
    document.documentElement.lang = code;
    document.documentElement.dir = isRtlLanguage(code) ? 'rtl' : 'ltr';
  }
  if (i18n.language !== code) {
    void i18n.changeLanguage(code);
  }
}

const storedLang =
  typeof window !== 'undefined' ? window.localStorage.getItem('cg_ui_language') : null;
const initialLang = isSupportedLanguageCode(storedLang) ? storedLang : 'en';

void i18n.use(initReactI18next).init({
  resources,
  lng: initialLang,
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
});

if (typeof document !== 'undefined') {
  document.documentElement.lang = initialLang;
  document.documentElement.dir = isRtlLanguage(initialLang) ? 'rtl' : 'ltr';
}

export default i18n;
