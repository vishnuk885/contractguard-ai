import re
import unicodedata
from typing import Any, Dict, List, Tuple
from langdetect import detect_langs, DetectorFactory

DetectorFactory.seed = 42

LANGUAGE_META: Dict[str, Dict[str, Any]] = {
    "en": {
        "name": "English",
        "script": "Latin",
        "direction": "ltr",
        "limitation": None,
    },
    "es": {
        "name": "Spanish",
        "script": "Latin",
        "direction": "ltr",
        "limitation": "Full Spanish inflection dictionary is limited; checks focus on structural punctuation, diacritic consistency, readability, entities, and clauses.",
    },
    "fr": {
        "name": "French",
        "script": "Latin",
        "direction": "ltr",
        "limitation": "Full French inflection dictionary is limited; checks focus on French typography spacing, readability, entities, and clauses.",
    },
    "de": {
        "name": "German",
        "script": "Latin",
        "direction": "ltr",
        "limitation": "Full German compound dictionary is limited; checks evaluate Wiener Sachtextformel readability, modal structure, entities, and clauses.",
    },
    "ar": {
        "name": "Arabic",
        "script": "Arabic",
        "direction": "rtl",
        "limitation": "Arabic morphological spellchecking requires an external Arabic lexicon; local NLP validates script integrity, RTL structure, entities, and clauses.",
    },
    "zh": {
        "name": "Chinese",
        "script": "Han",
        "direction": "ltr",
        "limitation": "Chinese does not use alphabetic spelling checks; full-width punctuation, entities, clauses, and CJK complexity are analyzed natively.",
    },
    "ja": {
        "name": "Japanese",
        "script": "Japanese (Kanji/Kana)",
        "direction": "ltr",
        "limitation": "Japanese okurigana dictionary checks are limited; structural punctuation, entities, clauses, and complexity are analyzed natively.",
    },
    "hi": {
        "name": "Hindi",
        "script": "Devanagari",
        "direction": "ltr",
        "limitation": "Full Hindi lexical spellcheck dictionary is not bundled locally; Devanagari script integrity, danda segmentation, entities, and clauses are analyzed.",
    },
    "te": {
        "name": "Telugu",
        "script": "Telugu",
        "direction": "ltr",
        "limitation": "Native Telugu agglutinative spellchecker is limited locally; Telugu script checks, entities (INR/dates/parties), clauses, and cross-lingual QA are active.",
    },
    "ta": {
        "name": "Tamil",
        "script": "Tamil",
        "direction": "ltr",
        "limitation": "Native Tamil sandhi spellchecker is limited locally; Tamil script checks, entities, clause boundaries, and cross-lingual QA are active.",
    },
    "kn": {
        "name": "Kannada",
        "script": "Kannada",
        "direction": "ltr",
        "limitation": "Native Kannada lexical spellchecker is limited locally; Kannada script checks, entities, and clause classification are active.",
    },
    "ml": {
        "name": "Malayalam",
        "script": "Malayalam",
        "direction": "ltr",
        "limitation": "Native Malayalam lexical spellchecker is limited locally; Malayalam script checks, entities, and clause classification are active.",
    },
    "bn": {
        "name": "Bengali",
        "script": "Bengali",
        "direction": "ltr",
        "limitation": "Native Bengali spellcheck dictionary is limited locally; Bengali danda segmentation, entities, and clause classification are active.",
    },
    "mr": {
        "name": "Marathi",
        "script": "Devanagari",
        "direction": "ltr",
        "limitation": "Native Marathi lexical spellchecker is limited locally; Devanagari script checks, Marathi markers, entities, and clause classification are active.",
    },
    "pa": {
        "name": "Punjabi",
        "script": "Gurmukhi",
        "direction": "ltr",
        "limitation": "Native Gurmukhi spellchecker is limited locally; Gurmukhi script integrity, entities, and clause classification are active.",
    },
}

MARATHI_MARKERS = {"आहे", "आहेत", "किंवा", "करार", "येथे", "त्यांच्या", "अटी", "शर्ती", "सही", "द्वारे", "मध्ये", "नोंदणी"}
HINDI_MARKERS = {"है", "हैं", "अथवा", "अनुबंध", "समझौता", "यहाँ", "द्वारा", "शर्तें", "पक्ष", "हस्ताक्षर", "के लिए", "में"}

LATIN_LEXICONS = {
    "en": {"the", "and", "shall", "agreement", "party", "parties", "within", "hereby", "section", "payment", "liability", "confidential", "termination", "governing"},
    "es": {"el", "la", "los", "las", "contrato", "acuerdo", "partes", "clausula", "cláusula", "entre", "deberá", "pago", "confidencialidad", "ley", "aplicable"},
    "fr": {"le", "la", "les", "contrat", "accord", "parties", "article", "entre", "devra", "paiement", "confidentialité", "résiliation", "droit", "applicable"},
    "de": {"der", "die", "das", "vertrag", "vereinbarung", "parteien", "zwischen", "gemäß", "zahlung", "haftung", "kündigung", "vertraulichkeit", "recht"},
}


def count_script_chars(text: str) -> Dict[str, int]:
    counts: Dict[str, int] = {
        "latin": 0,
        "arabic": 0,
        "devanagari": 0,
        "telugu": 0,
        "tamil": 0,
        "kannada": 0,
        "malayalam": 0,
        "bengali": 0,
        "gurmukhi": 0,
        "han": 0,
        "kana": 0,
    }
    for ch in text:
        cp = ord(ch)
        if (0x0041 <= cp <= 0x024F):
            counts["latin"] += 1
        elif 0x0600 <= cp <= 0x06FF or 0x0750 <= cp <= 0x077F:
            counts["arabic"] += 1
        elif 0x0900 <= cp <= 0x097F:
            counts["devanagari"] += 1
        elif 0x0C00 <= cp <= 0x0C7F:
            counts["telugu"] += 1
        elif 0x0B80 <= cp <= 0x0BFF:
            counts["tamil"] += 1
        elif 0x0C80 <= cp <= 0x0CFF:
            counts["kannada"] += 1
        elif 0x0D00 <= cp <= 0x0D7F:
            counts["malayalam"] += 1
        elif 0x0980 <= cp <= 0x09FF:
            counts["bengali"] += 1
        elif 0x0A00 <= cp <= 0x0A7F:
            counts["gurmukhi"] += 1
        elif 0x4E00 <= cp <= 0x9FFF:
            counts["han"] += 1
        elif 0x3040 <= cp <= 0x30FF:
            counts["kana"] += 1
    return counts


def detect_single_segment_language(text: str) -> Tuple[str, float]:
    normalized = unicodedata.normalize("NFKC", text or "").strip()
    if not normalized:
        return "en", 0.5

    counts = count_script_chars(normalized)
    total_alpha = sum(counts.values())
    if total_alpha == 0:
        return "en", 0.5

    # Check non-Latin script dominance first for reliable script discrimination
    if counts["kana"] >= 3 or (counts["kana"] > 0 and counts["han"] > 0):
        return "ja", round(min(0.99, (counts["kana"] + counts["han"]) / max(total_alpha, 1) + 0.15), 2)
    if counts["han"] >= 4 and counts["kana"] == 0:
        return "zh", round(min(0.99, counts["han"] / max(total_alpha, 1) + 0.1), 2)
    if counts["arabic"] >= 4 and counts["arabic"] >= counts["latin"] * 0.4:
        return "ar", round(min(0.99, counts["arabic"] / max(total_alpha, 1) + 0.1), 2)
    if counts["telugu"] >= 4:
        return "te", round(min(0.99, counts["telugu"] / max(total_alpha, 1) + 0.15), 2)
    if counts["tamil"] >= 4:
        return "ta", round(min(0.99, counts["tamil"] / max(total_alpha, 1) + 0.15), 2)
    if counts["kannada"] >= 4:
        return "kn", round(min(0.99, counts["kannada"] / max(total_alpha, 1) + 0.15), 2)
    if counts["malayalam"] >= 4:
        return "ml", round(min(0.99, counts["malayalam"] / max(total_alpha, 1) + 0.15), 2)
    if counts["bengali"] >= 4:
        return "bn", round(min(0.99, counts["bengali"] / max(total_alpha, 1) + 0.15), 2)
    if counts["gurmukhi"] >= 4:
        return "pa", round(min(0.99, counts["gurmukhi"] / max(total_alpha, 1) + 0.15), 2)
    if counts["devanagari"] >= 4:
        words = set(re.findall(r"[\u0900-\u097F]+", normalized))
        mr_hits = len(words & MARATHI_MARKERS)
        hi_hits = len(words & HINDI_MARKERS)
        if mr_hits > hi_hits:
            return "mr", 0.9
        try:
            langs = detect_langs(normalized[:2000])
            for lp in langs:
                if lp.lang in ("mr", "hi"):
                    return lp.lang, round(float(lp.prob), 2)
        except Exception:
            pass
        return "hi", 0.88

    # Latin-script discrimination across en / es / fr / de
    lower_tokens = re.findall(r"[a-zA-ZÀ-ÿ]+", normalized.lower())
    token_set = set(lower_tokens)
    lex_scores = {
        code: sum(1 for w in lower_tokens if w in lexicon)
        for code, lexicon in LATIN_LEXICONS.items()
    }
    try:
        detected = detect_langs(normalized[:4000])
        for candidate in detected:
            code = candidate.lang.split("-")[0]
            if code in ("zh-cn", "zh-tw"):
                code = "zh"
            if code in LANGUAGE_META and candidate.prob >= 0.45:
                # Guard short/legal Latin strings where langdetect can drift
                if lex_scores.get("en", 0) > lex_scores.get(code, 0) + 2:
                    return "en", 0.91
                return code, round(float(candidate.prob), 2)
    except Exception:
        pass

    best_code = max(lex_scores, key=lambda k: lex_scores[k])
    if lex_scores[best_code] > 0:
        return best_code, 0.84
    return "en", 0.78


def detect_document_languages(text: str, segments: List[Dict[str, Any]]) -> Dict[str, Any]:
    primary_code, primary_conf = detect_single_segment_language(text)
    segment_breakdown: List[Dict[str, Any]] = []
    char_totals: Dict[str, int] = {}

    effective_segments = segments if segments else [{"index": 0, "heading": "Document Body", "text": text}]
    for seg in effective_segments:
        seg_text = str(seg.get("text", "")).strip()
        if not seg_text:
            continue
        code, conf = detect_single_segment_language(seg_text)
        meta = LANGUAGE_META.get(code, LANGUAGE_META["en"])
        char_totals[code] = char_totals.get(code, 0) + len(seg_text)
        segment_breakdown.append({
            "segmentIndex": int(seg.get("index", len(segment_breakdown))),
            "heading": str(seg.get("heading", f"Section {len(segment_breakdown) + 1}")),
            "languageCode": code,
            "languageName": meta["name"],
            "script": meta["script"],
            "direction": meta["direction"],
            "confidence": conf,
            "excerpt": seg_text[:140],
        })

    # If mixed segments point predominantly to a single language, verify primary
    total_chars = max(1, sum(char_totals.values()))
    sorted_langs = sorted(char_totals.items(), key=lambda x: x[1], reverse=True)
    if sorted_langs and sorted_langs[0][1] / total_chars >= 0.45:
        primary_code = sorted_langs[0][0]

    primary_meta = LANGUAGE_META.get(primary_code, LANGUAGE_META["en"])
    secondary_languages = [
        {
            "code": code,
            "name": LANGUAGE_META.get(code, {"name": code})["name"],
            "percentage": round((cnt / total_chars) * 100, 1),
        }
        for code, cnt in sorted_langs
    ]
    is_mixed = len([s for s in secondary_languages if s["percentage"] >= 8.0]) > 1

    return {
        "primaryLanguage": primary_code,
        "primaryLanguageName": primary_meta["name"],
        "script": primary_meta["script"],
        "direction": primary_meta["direction"],
        "confidence": primary_conf,
        "isMixedLanguage": is_mixed,
        "secondaryLanguages": secondary_languages,
        "segmentBreakdown": segment_breakdown[:40],
        "capabilitiesNote": primary_meta["limitation"],
    }
