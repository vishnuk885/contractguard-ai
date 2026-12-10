export type LanguageDirection = 'ltr' | 'rtl';

export type SupportedLanguageCode =
  | 'en'
  | 'es'
  | 'fr'
  | 'de'
  | 'ar'
  | 'zh'
  | 'ja'
  | 'hi'
  | 'te'
  | 'ta'
  | 'kn'
  | 'ml'
  | 'bn'
  | 'mr'
  | 'pa';

export interface LanguageCapabilityMatrix {
  tokenization: boolean;
  segmentation: boolean;
  readability: 'native_formula' | 'structural_script_metrics';
  readabilityMetricName: string;
  ner: 'pattern_and_lexical' | 'multilingual_hybrid';
  clauseClassification: boolean;
  spelling: 'dictionary_and_context' | 'pattern_and_typography' | 'script_integrity_only';
  grammar: 'rule_based_syntactic' | 'structural_and_punctuation' | 'basic_structural';
  translation: boolean;
  assistantQa: boolean;
  uiLocalized: boolean;
  uiLocalizationStatus?: 'COMPLETE' | 'PARTIAL';
  limitationNote: string | null;
}

export interface SupportedLanguageDefinition {
  code: SupportedLanguageCode;
  iso639_3: string;
  englishName: string;
  nativeName: string;
  script: string;
  direction: LanguageDirection;
  localeTag: string;
  sampleGreeting: string;
  capabilities: LanguageCapabilityMatrix;
}

export const SUPPORTED_LANGUAGES: SupportedLanguageDefinition[] = [
  {
    code: 'en',
    iso639_3: 'eng',
    englishName: 'English',
    nativeName: 'English',
    script: 'Latin',
    direction: 'ltr',
    localeTag: 'en-US',
    sampleGreeting: 'Contract Intelligence',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'native_formula',
      readabilityMetricName: 'Flesch-Kincaid Grade & Legal Readability Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'dictionary_and_context',
      grammar: 'rule_based_syntactic',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'COMPLETE',
      limitationNote: null,
    },
  },
  {
    code: 'es',
    iso639_3: 'spa',
    englishName: 'Spanish',
    nativeName: 'Español',
    script: 'Latin',
    direction: 'ltr',
    localeTag: 'es-ES',
    sampleGreeting: 'Inteligencia Contractual',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'native_formula',
      readabilityMetricName: 'Fernández-Huerta Readability Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'pattern_and_typography',
      grammar: 'structural_and_punctuation',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Full syntactic Spanish morphology dictionary is limited; checks focus on structural agreement, punctuation, diacritic consistency, and legal cross-references.',
    },
  },
  {
    code: 'fr',
    iso639_3: 'fra',
    englishName: 'French',
    nativeName: 'Français',
    script: 'Latin',
    direction: 'ltr',
    localeTag: 'fr-FR',
    sampleGreeting: 'Intelligence Contractuelle',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'native_formula',
      readabilityMetricName: 'Kandel-Moles Readability Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'pattern_and_typography',
      grammar: 'structural_and_punctuation',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Full French inflection lexicon is not bundled locally; checks focus on French punctuation spacing, structural consistency, and legal entities.',
    },
  },
  {
    code: 'de',
    iso639_3: 'deu',
    englishName: 'German',
    nativeName: 'Deutsch',
    script: 'Latin',
    direction: 'ltr',
    localeTag: 'de-DE',
    sampleGreeting: 'Vertragsanalyse',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'native_formula',
      readabilityMetricName: 'Wiener Sachtextformel',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'pattern_and_typography',
      grammar: 'structural_and_punctuation',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Compound-noun inflection dictionary is limited locally; checks evaluate sentence length, modal clauses, typography, and legal cross-references.',
    },
  },
  {
    code: 'ar',
    iso639_3: 'ara',
    englishName: 'Arabic',
    nativeName: 'العربية',
    script: 'Arabic',
    direction: 'rtl',
    localeTag: 'ar-SA',
    sampleGreeting: 'ذكاء العقود',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'structural_script_metrics',
      readabilityMetricName: 'Arabic Clause Density & Sentence Complexity Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'script_integrity_only',
      grammar: 'basic_structural',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Arabic morphological spelling correction requires an external Arabic lexicon; local NLP validates script integrity, RTL punctuation, entities, clauses, and structural readability.',
    },
  },
  {
    code: 'zh',
    iso639_3: 'zho',
    englishName: 'Chinese',
    nativeName: '中文',
    script: 'Han',
    direction: 'ltr',
    localeTag: 'zh-CN',
    sampleGreeting: '智能合同分析',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'structural_script_metrics',
      readabilityMetricName: 'CJK Character & Clause Density Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'script_integrity_only',
      grammar: 'basic_structural',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Chinese uses character/punctuation segmentation rather than alphabetic spelling checks; full-width punctuation pairing, mixed-script spacing, entities, and clauses are analyzed natively.',
    },
  },
  {
    code: 'ja',
    iso639_3: 'jpn',
    englishName: 'Japanese',
    nativeName: '日本語',
    script: 'Japanese (Kanji/Kana)',
    direction: 'ltr',
    localeTag: 'ja-JP',
    sampleGreeting: '契約インテリジェンス',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'structural_script_metrics',
      readabilityMetricName: 'Japanese Morpheme & Clause Complexity Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'script_integrity_only',
      grammar: 'basic_structural',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Japanese kana/kanji okurigana dictionary checks are limited locally; bracket matching, entity extraction, clause classification, and structural readability are fully active.',
    },
  },
  {
    code: 'hi',
    iso639_3: 'hin',
    englishName: 'Hindi',
    nativeName: 'हिन्दी',
    script: 'Devanagari',
    direction: 'ltr',
    localeTag: 'hi-IN',
    sampleGreeting: 'अनुबंध विश्लेषण',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'structural_script_metrics',
      readabilityMetricName: 'Devanagari Syllable & Clause Load Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'script_integrity_only',
      grammar: 'basic_structural',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Full Devanagari morpho-syntactic spellcheck lexicon is not bundled locally; script normalization, danda punctuation, entities, clauses, and semantic checks are active.',
    },
  },
  {
    code: 'te',
    iso639_3: 'tel',
    englishName: 'Telugu',
    nativeName: 'తెలుగు',
    script: 'Telugu',
    direction: 'ltr',
    localeTag: 'te-IN',
    sampleGreeting: 'ఒప్పంద విశ్లేషణ',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'structural_script_metrics',
      readabilityMetricName: 'Telugu Agglutinative Clause & Word Complexity Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'script_integrity_only',
      grammar: 'basic_structural',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'COMPLETE',
      limitationNote: 'Native Telugu agglutinative spellchecker is limited locally; Telugu script validation, sentence segmentation, entities (INR/dates/parties), clauses, and cross-lingual QA/translation are active.',
    },
  },
  {
    code: 'ta',
    iso639_3: 'tam',
    englishName: 'Tamil',
    nativeName: 'தமிழ்',
    script: 'Tamil',
    direction: 'ltr',
    localeTag: 'ta-IN',
    sampleGreeting: 'ஒப்பந்த நுண்ணறிவு',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'structural_script_metrics',
      readabilityMetricName: 'Tamil Clause & Morpheme Complexity Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'script_integrity_only',
      grammar: 'basic_structural',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Native Tamil sandhi spellcheck dictionary is limited locally; Tamil script normalization, clause boundaries, entities, and cross-lingual AI QA are active.',
    },
  },
  {
    code: 'kn',
    iso639_3: 'kan',
    englishName: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    script: 'Kannada',
    direction: 'ltr',
    localeTag: 'kn-IN',
    sampleGreeting: 'ಒಪ್ಪಂದ ವಿಶ್ಲೇಷಣೆ',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'structural_script_metrics',
      readabilityMetricName: 'Kannada Clause & Word Length Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'script_integrity_only',
      grammar: 'basic_structural',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Native Kannada morphological dictionary is limited locally; Kannada script checks, entity extraction, clause classification, and translation are active.',
    },
  },
  {
    code: 'ml',
    iso639_3: 'mal',
    englishName: 'Malayalam',
    nativeName: 'മലയാളം',
    script: 'Malayalam',
    direction: 'ltr',
    localeTag: 'ml-IN',
    sampleGreeting: 'കരാർ വിശകലനം',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'structural_script_metrics',
      readabilityMetricName: 'Malayalam Compound Word & Clause Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'script_integrity_only',
      grammar: 'basic_structural',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Native Malayalam dictionary lookup is limited locally; Malayalam script checks, entity extraction, clause classification, and cross-lingual QA are active.',
    },
  },
  {
    code: 'bn',
    iso639_3: 'ben',
    englishName: 'Bengali',
    nativeName: 'বাংলা',
    script: 'Bengali',
    direction: 'ltr',
    localeTag: 'bn-IN',
    sampleGreeting: 'চুক্তি বিশ্লেষণ',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'structural_script_metrics',
      readabilityMetricName: 'Bengali Clause & Sentence Complexity Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'script_integrity_only',
      grammar: 'basic_structural',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Native Bengali lexical spellcheck dictionary is limited locally; Bengali danda segmentation, entity extraction, clause detection, and translation are active.',
    },
  },
  {
    code: 'mr',
    iso639_3: 'mar',
    englishName: 'Marathi',
    nativeName: 'मराठी',
    script: 'Devanagari',
    direction: 'ltr',
    localeTag: 'mr-IN',
    sampleGreeting: 'करार विश्लेषण',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'structural_script_metrics',
      readabilityMetricName: 'Marathi Devanagari Clause & Syllable Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'script_integrity_only',
      grammar: 'basic_structural',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Native Marathi inflection dictionary is limited locally; Devanagari normalization, danda punctuation, entities, clauses, and translation are active.',
    },
  },
  {
    code: 'pa',
    iso639_3: 'pan',
    englishName: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    script: 'Gurmukhi',
    direction: 'ltr',
    localeTag: 'pa-IN',
    sampleGreeting: 'ਇਕਰਾਰਨਾਮਾ ਵਿਸ਼ਲੇਸ਼ਣ',
    capabilities: {
      tokenization: true,
      segmentation: true,
      readability: 'structural_script_metrics',
      readabilityMetricName: 'Gurmukhi Clause & Density Index',
      ner: 'multilingual_hybrid',
      clauseClassification: true,
      spelling: 'script_integrity_only',
      grammar: 'basic_structural',
      translation: true,
      assistantQa: true,
      uiLocalized: true,
      uiLocalizationStatus: 'PARTIAL',
      limitationNote: 'Native Gurmukhi spelling lexicon is limited locally; Gurmukhi script integrity, entities, clause boundaries, and cross-lingual QA are active.',
    },
  },
];

export const LANGUAGE_MAP = new Map<string, SupportedLanguageDefinition>(
  SUPPORTED_LANGUAGES.map((l) => [l.code, l])
);

export function getLanguageDefinition(code?: string | null): SupportedLanguageDefinition {
  const normalized = (code || 'en').trim().toLowerCase().split('-')[0];
  return LANGUAGE_MAP.get(normalized) || SUPPORTED_LANGUAGES[0];
}

export function isRtlLanguage(code?: string | null): boolean {
  return getLanguageDefinition(code).direction === 'rtl';
}

export function isSupportedLanguageCode(code?: string | null): code is SupportedLanguageCode {
  if (!code) return false;
  return LANGUAGE_MAP.has(code.trim().toLowerCase().split('-')[0]);
}
