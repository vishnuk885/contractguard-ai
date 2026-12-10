import time
from typing import Any, Dict, List
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .language_engine import LANGUAGE_META, detect_document_languages
from .models import AnalyzeRequest, DetectLanguageRequest, EntitiesRequest, ReadabilityRequest
from .ner_clauses_semantic import analyze_semantics_and_consistency, classify_clauses, extract_entities
from .preprocessor import normalize_unicode, segment_clauses
from .readability import compute_readability
from .spelling_grammar import analyze_grammar_and_sentences, analyze_spelling_and_typography

app = FastAPI(
    title="ContractGuardAI Python NLP Microservice",
    version="2.0.0",
    description="Dedicated multilingual NLP preprocessing, spelling/grammar, readability, NER, clause classification, and semantic analysis service.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "contractguard-python-nlp",
        "version": "2.0.0",
        "supportedLanguages": list(LANGUAGE_META.keys()),
    }


@app.post("/nlp/detect-language")
def detect_language(req: DetectLanguageRequest) -> Dict[str, Any]:
    normalized = normalize_unicode(req.text)
    clauses = segment_clauses(normalized)
    return detect_document_languages(normalized, clauses)


@app.post("/nlp/readability")
def readability(req: ReadabilityRequest) -> Dict[str, Any]:
    normalized = normalize_unicode(req.text)
    clauses = segment_clauses(normalized)
    lang_info = detect_document_languages(normalized, clauses)
    target_lang = (
        lang_info["primaryLanguage"]
        if not req.language_code or req.language_code == "auto"
        else req.language_code
    )
    return compute_readability(normalized, target_lang, len(clauses))


@app.post("/nlp/entities")
def entities_endpoint(req: EntitiesRequest) -> Dict[str, Any]:
    normalized = normalize_unicode(req.text)
    clauses = segment_clauses(normalized)
    return {"entities": extract_entities(normalized, clauses)}


@app.post("/nlp/analyze")
def analyze_contract(req: AnalyzeRequest) -> Dict[str, Any]:
    started = time.perf_counter()
    normalized = normalize_unicode(req.text)
    raw_clauses = segment_clauses(normalized)

    lang_detection = detect_document_languages(normalized, raw_clauses)
    active_lang = (
        lang_detection["primaryLanguage"]
        if not req.analysis_language or req.analysis_language == "auto"
        else req.analysis_language
    )

    classified_clauses = classify_clauses(raw_clauses, active_lang)
    spelling_issues = analyze_spelling_and_typography(normalized, raw_clauses, active_lang)
    grammar_issues, sentence_formations = analyze_grammar_and_sentences(normalized, raw_clauses, active_lang)
    readability_profile = compute_readability(normalized, active_lang, len(classified_clauses))
    entities = extract_entities(normalized, raw_clauses)

    # Preserve user-verified or corrected entities if provided
    if req.existing_entities:
        override_map = {
            (str(e.get("entityType", "")), str(e.get("text", "")).lower()): e
            for e in req.existing_entities
            if e.get("verificationStatus") in ("VERIFIED", "CORRECTED", "DISMISSED")
        }
        for ent in entities:
            prev = override_map.get((ent["entityType"], ent["text"].lower()))
            if prev:
                ent["verificationStatus"] = prev.get("verificationStatus", ent["verificationStatus"])
                ent["correctedValue"] = prev.get("correctedValue")
                ent["verifiedBy"] = prev.get("verifiedBy")
                ent["verifiedAt"] = prev.get("verifiedAt")

    semantic, nlp_risks, missing_clauses, consistency_checks = analyze_semantics_and_consistency(
        normalized, classified_clauses, entities, active_lang
    )

    limitations: List[str] = []
    if lang_detection.get("capabilitiesNote"):
        limitations.append(str(lang_detection["capabilitiesNote"]))
    if lang_detection.get("isMixedLanguage"):
        limitations.append("Mixed-language segments detected; segment-level NLP capabilities follow each segment's script.")

    # Honest composite quality scores grounded in measurable NLP defects
    word_count = max(1, readability_profile.get("wordCount", 1))
    spelling_penalty = min(25, len(spelling_issues) * 2.5)
    grammar_penalty = min(25, len(grammar_issues) * 3.0)
    complexity_penalty = 8 if readability_profile.get("complexityLabel") == "HIGHLY_COMPLEX" else 3 if readability_profile.get("complexityLabel") == "DENSE_LEGAL" else 0
    language_health = max(25, min(100, round(100 - spelling_penalty - grammar_penalty - complexity_penalty)))

    defect_penalty = min(45, len(nlp_risks) * 9 + len(missing_clauses) * 4 + len(consistency_checks) * 5)
    legal_structure = max(20, min(100, round(100 - defect_penalty)))

    overall_quality = max(20, min(100, round(language_health * 0.45 + legal_structure * 0.55)))
    duration_ms = round((time.perf_counter() - started) * 1000, 1)

    return {
        "engine": "python_fastapi_nlp",
        "engineVersion": "2.0.0",
        "languageDetection": lang_detection,
        "spellingIssues": spelling_issues,
        "grammarIssues": grammar_issues,
        "sentenceFormations": sentence_formations,
        "readability": readability_profile,
        "entities": entities,
        "clauses": classified_clauses,
        "semantic": semantic,
        "nlpRisks": nlp_risks,
        "missingClauses": missing_clauses,
        "consistencyChecks": consistency_checks,
        "limitations": limitations,
        "overallQualityScore": overall_quality,
        "languageHealthScore": language_health,
        "legalStructureScore": legal_structure,
        "processingDurationMs": duration_ms,
    }
