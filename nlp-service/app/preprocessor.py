import hashlib
import re
import unicodedata
from typing import Any, Dict, List


HEADING_PATTERN = re.compile(
    r"^(?:"
    r"(?:SECTION|ARTICLE|CLAUSE|SCHEDULE|ANNEX|APPENDIX|EXHIBIT)\s+[0-9A-Za-z.\-()]+|"
    r"[0-9]{1,2}(?:\.[0-9]{1,2}){0,3}[.)]\s+[^\n]{2,100}|"
    r"[A-Z][A-Z0-9\s,&/\-]{3,70}$|"
    r"(?:అధికరణం|నిబంధన|విభాగం|शर्त|अनुच्छेद|धारा|பிரிவு|கட்டுரை|ವಿಭಾಗ|വകുപ്പ്|ধারা|ਕਲਮ|المادة|البند|第[一二三四五六七八九十0-9]+[条條章])"
    r")"
)


def normalize_unicode(text: str) -> str:
    if not text:
        return ""
    # NFC keeps Indic combining characters cleanly aligned while standardizing line endings
    cleaned = unicodedata.normalize("NFC", text)
    cleaned = cleaned.replace("\ufeff", "").replace("\r\n", "\n").replace("\r", "\n")
    return cleaned


def tokenize_words(text: str, language_code: str = "en") -> List[str]:
    if not text:
        return []
    if language_code in ("zh", "ja"):
        # Tokenize CJK character sequences + alphanumeric runs
        return re.findall(r"[A-Za-z0-9]+|[\u4e00-\u9fff]|[\u3040-\u30ff]+", text)
    # Word tokens across Latin, Arabic, Devanagari, Telugu, Tamil, Kannada, Malayalam, Bengali, Gurmukhi
    return re.findall(r"[^\W_]+(?:['’\-][^\W_]+)*", text, flags=re.UNICODE)


def split_sentences(text: str, language_code: str = "en") -> List[str]:
    if not text:
        return []
    # Protect common legal abbreviations so they don't split sentences falsely
    protected = text
    for abbr in ("Inc.", "Ltd.", "Pvt.", "Co.", "No.", "Art.", "Sec.", "e.g.", "i.e.", "vs.", "Mr.", "Ms.", "Dr."):
        protected = protected.replace(abbr, abbr.replace(".", "<DOT>"))
    protected = re.sub(r"(\b\d+)\.(\d+)", r"\1<DOT>\2", protected)

    # Split across sentence terminators: Latin ., ?, !, Devanagari/Bengali/Gurmukhi danda । ॥, CJK 。！？, Arabic ؟
    parts = re.split(r"(?<=[.!?।॥。！？؟])\s+|\n{2,}", protected)
    sentences: List[str] = []
    for p in parts:
        restored = p.replace("<DOT>", ".").strip()
        if restored and len(restored) > 1:
            sentences.append(restored)
    return sentences


def segment_clauses(text: str) -> List[Dict[str, Any]]:
    normalized = normalize_unicode(text)
    lines = normalized.split("\n")
    clauses: List[Dict[str, Any]] = []
    current_heading = "Preamble & Parties"
    current_lines: List[str] = []
    current_start = 0
    cursor = 0

    for line in lines:
        stripped = line.strip()
        is_heading = bool(stripped and len(stripped) <= 110 and HEADING_PATTERN.match(stripped))
        if is_heading and current_lines:
            body = "\n".join(current_lines).strip()
            if body:
                clauses.append({
                    "index": len(clauses),
                    "clauseId": f"CL-{len(clauses) + 1}",
                    "heading": current_heading,
                    "text": body,
                    "startOffset": current_start,
                    "endOffset": cursor,
                })
            current_heading = stripped[:90]
            current_lines = [line]
            current_start = cursor
        else:
            if not current_lines and stripped:
                current_start = cursor
            current_lines.append(line)
        cursor += len(line) + 1

    tail = "\n".join(current_lines).strip()
    if tail:
        clauses.append({
            "index": len(clauses),
            "clauseId": f"CL-{len(clauses) + 1}",
            "heading": current_heading,
            "text": tail,
            "startOffset": current_start,
            "endOffset": len(normalized),
        })

    if not clauses and normalized.strip():
        clauses.append({
            "index": 0,
            "clauseId": "CL-1",
            "heading": "Document Body",
            "text": normalized.strip(),
            "startOffset": 0,
            "endOffset": len(normalized),
        })
    return clauses


def detect_duplicate_paragraphs(clauses: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    seen: Dict[str, str] = {}
    duplicates: List[Dict[str, Any]] = []
    for c in clauses:
        norm = re.sub(r"\s+", " ", c["text"].lower()).strip()
        if len(norm) < 40:
            continue
        digest = hashlib.sha256(norm.encode("utf-8")).hexdigest()
        if digest in seen:
            duplicates.append({
                "clauseA": seen[digest],
                "clauseB": c["clauseId"],
                "similarity": 1.0,
                "note": f"Exact duplicate clause text detected between {seen[digest]} and {c['clauseId']}.",
            })
        else:
            seen[digest] = c["clauseId"]
    return duplicates
