import re
from typing import Any, Dict, List
from .preprocessor import split_sentences, tokenize_words


def count_syllables_en(word: str) -> int:
    w = re.sub(r"[^a-z]", "", word.lower())
    if not w:
        return 1
    if len(w) <= 3:
        return 1
    w = re.sub(r"(?:[^laeiouy]es|ed|[^laeiouy]e)$", "", w)
    w = re.sub(r"^y", "", w)
    vowels = re.findall(r"[aeiouy]{1,2}", w)
    return max(1, len(vowels))


def count_syllables_romance(word: str) -> int:
    w = re.sub(r"[^a-zà-ÿ]", "", word.lower())
    if not w:
        return 1
    groups = re.findall(r"[aeiouyàáâäèéêëìíîïòóôöùúûü]{1,2}", w)
    return max(1, len(groups))


def compute_readability(text: str, language_code: str, clause_count: int) -> Dict[str, Any]:
    lang = (language_code or "en").lower()
    sentences = split_sentences(text, lang)
    words = tokenize_words(text, lang)
    sentence_count = max(1, len(sentences))
    word_count = max(1, len(words))

    avg_sentence_len = word_count / sentence_count
    avg_word_len = sum(len(w) for w in words) / word_count

    passive_hits = len(
        re.findall(
            r"\b(?:is|are|was|were|be|been|being)\s+[a-z]+(?:ed|en)\b",
            text,
            flags=re.IGNORECASE,
        )
    ) if lang == "en" else 0
    passive_ratio = round(passive_hits / sentence_count, 3)

    modal_hits = len(
        re.findall(
            r"\b(?:shall|must|may|will|should|agrees?\s+to|deberá|devra|muss|wird|يجب|करना होगा|చేయవలెను|செய்ய வேண்டும்)\b",
            text,
            flags=re.IGNORECASE,
        )
    )
    modal_density = round((modal_hits / word_count) * 100, 2)

    if lang == "en":
        syllables = sum(count_syllables_en(w) for w in words)
        complex_words = sum(1 for w in words if count_syllables_en(w) >= 3)
        complex_ratio = complex_words / word_count
        fk_grade = 0.39 * avg_sentence_len + 11.8 * (syllables / word_count) - 15.59
        fk_grade = max(1.0, min(22.0, round(fk_grade, 1)))
        flesch_ease = max(0.0, min(100.0, round(206.835 - 1.015 * avg_sentence_len - 84.6 * (syllables / word_count), 1)))
        label = (
            "PLAIN" if fk_grade <= 8.5 else
            "STANDARD" if fk_grade <= 12.0 else
            "DENSE_LEGAL" if fk_grade <= 15.5 else
            "HIGHLY_COMPLEX"
        )
        return {
            "languageCode": "en",
            "metricName": "Flesch-Kincaid Grade & Reading Ease",
            "score": flesch_ease,
            "gradeLevel": f"Grade {fk_grade}",
            "complexityLabel": label,
            "avgSentenceLength": round(avg_sentence_len, 1),
            "avgWordLength": round(avg_word_len, 2),
            "complexWordRatio": round(complex_ratio, 3),
            "passiveVoiceRatio": passive_ratio,
            "modalDensityPer100Words": modal_density,
            "clauseCount": clause_count,
            "sentenceCount": sentence_count,
            "wordCount": len(words),
            "note": f"Flesch Reading Ease {flesch_ease}/100 (Grade {fk_grade}). Legal contracts typically sit between Grades 10–14; Grade >15.5 warrants plain-language simplification.",
        }

    if lang == "es":
        syllables = sum(count_syllables_romance(w) for w in words)
        fh = max(0.0, min(100.0, round(206.84 - 0.60 * ((syllables / word_count) * 100) - 1.02 * avg_sentence_len, 1)))
        label = "PLAIN" if fh >= 65 else "STANDARD" if fh >= 45 else "DENSE_LEGAL" if fh >= 25 else "HIGHLY_COMPLEX"
        return {
            "languageCode": "es",
            "metricName": "Fernández-Huerta Readability Index",
            "score": fh,
            "gradeLevel": f"FH {fh}/100",
            "complexityLabel": label,
            "avgSentenceLength": round(avg_sentence_len, 1),
            "avgWordLength": round(avg_word_len, 2),
            "complexWordRatio": round(sum(1 for w in words if len(w) >= 8) / word_count, 3),
            "passiveVoiceRatio": 0.0,
            "modalDensityPer100Words": modal_density,
            "clauseCount": clause_count,
            "sentenceCount": sentence_count,
            "wordCount": len(words),
            "note": f"Computed using Spanish Fernández-Huerta readability index ({fh}/100).",
        }

    if lang == "fr":
        syllables = sum(count_syllables_romance(w) for w in words)
        km = max(0.0, min(100.0, round(207.0 - 1.015 * avg_sentence_len - 73.6 * (syllables / word_count), 1)))
        label = "PLAIN" if km >= 65 else "STANDARD" if km >= 45 else "DENSE_LEGAL" if km >= 25 else "HIGHLY_COMPLEX"
        return {
            "languageCode": "fr",
            "metricName": "Kandel-Moles Readability Index",
            "score": km,
            "gradeLevel": f"KM {km}/100",
            "complexityLabel": label,
            "avgSentenceLength": round(avg_sentence_len, 1),
            "avgWordLength": round(avg_word_len, 2),
            "complexWordRatio": round(sum(1 for w in words if len(w) >= 8) / word_count, 3),
            "passiveVoiceRatio": 0.0,
            "modalDensityPer100Words": modal_density,
            "clauseCount": clause_count,
            "sentenceCount": sentence_count,
            "wordCount": len(words),
            "note": f"Computed using French Kandel-Moles readability formula ({km}/100).",
        }

    if lang == "de":
        ms = sum(1 for w in words if count_syllables_romance(w) >= 3) / word_count * 100
        iw = sum(1 for w in words if len(w) > 6) / word_count * 100
        es = sum(1 for w in words if count_syllables_romance(w) == 1) / word_count * 100
        wstf = max(1.0, min(18.0, round(0.1935 * ms + 0.1672 * avg_sentence_len + 0.1297 * iw - 0.0327 * es - 0.875, 1)))
        score = max(0.0, min(100.0, round(100 - wstf * 5.2, 1)))
        label = "PLAIN" if wstf <= 8 else "STANDARD" if wstf <= 11 else "DENSE_LEGAL" if wstf <= 14 else "HIGHLY_COMPLEX"
        return {
            "languageCode": "de",
            "metricName": "Wiener Sachtextformel (WSTF)",
            "score": score,
            "gradeLevel": f"WSTF {wstf}",
            "complexityLabel": label,
            "avgSentenceLength": round(avg_sentence_len, 1),
            "avgWordLength": round(avg_word_len, 2),
            "complexWordRatio": round(iw / 100, 3),
            "passiveVoiceRatio": 0.0,
            "modalDensityPer100Words": modal_density,
            "clauseCount": clause_count,
            "sentenceCount": sentence_count,
            "wordCount": len(words),
            "note": f"Computed using German Wiener Sachtextformel (Level {wstf}).",
        }

    # Language-appropriate structural script complexity for Arabic, Indic (hi, te, ta, kn, ml, bn, mr, pa), Chinese & Japanese
    long_word_threshold = 2 if lang in ("zh", "ja") else 7
    long_ratio = sum(1 for w in words if len(w) >= long_word_threshold) / word_count
    subordination_density = len(re.findall(r"[,;،؛、]", text)) / sentence_count
    structural_load = min(100.0, max(5.0, round(100.0 - (avg_sentence_len * 1.65 + long_ratio * 35.0 + subordination_density * 5.5), 1)))
    label = (
        "PLAIN" if structural_load >= 70 else
        "STANDARD" if structural_load >= 50 else
        "DENSE_LEGAL" if structural_load >= 30 else
        "HIGHLY_COMPLEX"
    )
    return {
        "languageCode": lang,
        "metricName": f"{lang.upper()} Structural Clause & Script Complexity Index",
        "score": structural_load,
        "gradeLevel": f"Structural {round(100 - structural_load, 1)}/100 load",
        "complexityLabel": label,
        "avgSentenceLength": round(avg_sentence_len, 1),
        "avgWordLength": round(avg_word_len, 2),
        "complexWordRatio": round(long_ratio, 3),
        "passiveVoiceRatio": 0.0,
        "modalDensityPer100Words": modal_density,
        "clauseCount": clause_count,
        "sentenceCount": sentence_count,
        "wordCount": len(words),
        "note": f"Language-appropriate structural complexity metric for '{lang}' using sentence length, subordination density, and token complexity (never English Flesch-Kincaid).",
    }
