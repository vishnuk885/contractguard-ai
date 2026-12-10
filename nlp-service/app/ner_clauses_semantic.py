import math
import re
from collections import Counter
from typing import Any, Dict, List, Tuple
from .language_engine import detect_single_segment_language
from .preprocessor import detect_duplicate_paragraphs, split_sentences, tokenize_words

CLAUSE_TAXONOMY: Dict[str, List[str]] = {
    "Parties & Recitals": ["parties", "buyer", "supplier", "vendor", "between", "whereas", "recitals", "party", "पक्ष", "పక్షాలు", "الأطراف", "partes"],
    "Scope & Deliverables": ["purpose", "scope", "supply", "services", "deliverables", "products", "equipment", "specifications", "सेवाएं", "సరఫరా", "خدمات"],
    "Order & Purchase Mechanics": ["order", "purchase order", "po", "quantity", "quantities", "request", "order details"],
    "Payment & Pricing": ["payment", "invoice", "price", "fee", "fees", "contract value", "inr", "usd", "rs", "₹", "$", "pay", "भुगतान", "చెల్లింపు", "الدفع", "pago"],
    "Delivery & Acceptance": ["delivery", "deliver", "inspection", "inspect", "acceptance", "replacement", "defective", "business days", "वितरण", "డెలివరీ", "التسليم"],
    "Warranties & Quality": ["warrant", "warrants", "warranty", "quality", "unused", "merchantability", "fitness", "defect"],
    "Term & Renewal": ["term", "effective date", "expiration", "duration", "renew", "renewal", "auto-renew", "अवधि", "వ్యవధి", "المدة"],
    "Termination": ["terminate", "termination", "cancel", "notice", "breach", "cure", "समाप्ति", "రద్దు", "إنهاء", "terminación"],
    "Confidentiality": ["confidential", "confidentiality", "non-disclosure", "proprietary", "secret", "nda", "गोपनीयता", "గోప్యత", "السرية", "confidencialidad"],
    "Intellectual Property": ["intellectual property", "copyright", "patent", "trademark", "license", "ownership", "ip"],
    "Indemnification": ["indemnify", "indemnification", "hold harmless", "defend", "claims", "losses", "damages"],
    "Limitation of Liability": ["limitation of liability", "liability", "capped", "cap", "consequential", "indirect damages", "unlimited"],
    "Data Protection & Privacy": ["data protection", "privacy", "gdpr", "personal data", "security", "breach notification", "dpdp"],
    "Governing Law & Jurisdiction": ["governing law", "jurisdiction", "courts", "venue", "laws of", "telangana", "karnataka", "న్యాయస్థానం", "कानून", "القانون"],
    "Dispute Resolution": ["dispute", "arbitration", "mediation", "amicable", "arbitrator", "विवाद", "వివాదం", "نزاع"],
    "Force Majeure": ["force majeure", "act of god", "beyond reasonable control", "natural disaster", "unforeseen"],
    "Execution & Signatures": ["signed", "signature", "witness", "in witness whereof", "executed", "authorized signatory"],
}

VAGUE_PHRASES = [
    ("from time to time", "Unspecified cadence leaves performance timing open to interpretation."),
    ("reasonable endeavors", "Effort threshold is undefined without objective SLA benchmarks."),
    ("reasonable efforts", "Commercial effort standard is subjective unless quantified."),
    ("sole discretion", "Unilateral decision power creates asymmetric contractual risk."),
    ("as soon as possible", "No binding timeframe or maximum SLA hours/days specified."),
    ("commonly used", "Product specification scope is open-ended without an itemized schedule."),
    ("industry standard", "Reference standard is unnamed and unenforceable without a benchmark."),
    ("appropriate", "Objective acceptance criteria are not specified."),
    ("promptly", "Exact notification or cure window in hours/business days is omitted."),
]


def extract_entities(text: str, clauses: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    entities: List[Dict[str, Any]] = []
    seen: set[Tuple[str, str]] = set()

    def clause_for_offset(pos: int) -> str:
        for c in clauses:
            if c["startOffset"] <= pos <= c["endOffset"]:
                return c["clauseId"]
        return "CL-1"

    def add_entity(etype: str, raw: str, norm: str, start: int, end: int, conf: float):
        clean_raw = raw.strip().strip(",.;:")
        if not clean_raw or len(clean_raw) < 2:
            return
        key = (etype, clean_raw.lower())
        if key in seen:
            return
        seen.add(key)
        entities.append({
            "id": f"ENT-{len(entities)+1}",
            "entityType": etype,
            "text": clean_raw,
            "normalizedValue": norm.strip() or clean_raw,
            "clauseRef": clause_for_offset(start),
            "startOffset": start,
            "endOffset": end,
            "confidence": round(conf, 2),
            "verificationStatus": "UNVERIFIED",
            "correctedValue": None,
            "verifiedBy": None,
            "verifiedAt": None,
        })

    # 1. Parties & Organizations
    for m in re.finditer(
        r"(?:Buyer|Supplier|Vendor|Client|Provider|Seller|Landlord|Tenant|Company|Licensor|Licensee|Party\s+[AB]|కొనుగోలుదారు|సరఫరాదారు|क्रेता|विक्रेता)\s*[:\-]\s*([^\n.;]{3,110})",
        text,
        flags=re.IGNORECASE,
    ):
        val = m.group(1).strip()
        parts = [p.strip() for p in val.split(",", 1)]
        add_entity("PARTY", val, parts[0], m.start(1), m.end(1), 0.94)
        if len(parts) > 1 and len(parts[1]) >= 4:
            add_entity("ADDRESS", parts[1], parts[1], m.start(1), m.end(1), 0.87)

    for m in re.finditer(
        r"\b([A-Z][A-Za-z0-9&\s]{2,50}?\s+(?:Private Limited|Pvt\.?\s*Ltd\.?|LLP|LLC|Inc\.?|Corp\.?|Corporation|Solutions|Technologies|Systems|Enterprises))\b",
        text,
    ):
        add_entity("ORGANIZATION", m.group(1), m.group(1), m.start(1), m.end(1), 0.92)

    # 2. Dates
    for m in re.finditer(
        r"\b(?:\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}|"
        r"(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}|"
        r"\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{2,4})\b",
        text,
        flags=re.IGNORECASE,
    ):
        add_entity("DATE", m.group(0), m.group(0), m.start(), m.end(), 0.95)

    # 3. Monetary Amounts & Currencies
    for m in re.finditer(
        r"(?:INR|USD|EUR|GBP|AED|JPY|Rs\.?|₹|\$|€|£|¥)\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?(?:\s*(?:Lakhs?|Crores?|Million|Billion))?|"
        r"[0-9][0-9,]*(?:\.[0-9]{1,2})?\s*(?:INR|USD|EUR|GBP|Rupees|రూపాయలు|रुपये)",
        text,
        flags=re.IGNORECASE,
    ):
        raw_amt = m.group(0).strip()
        add_entity("MONETARY_AMOUNT", raw_amt, raw_amt, m.start(), m.end(), 0.96)
        cur_m = re.search(r"(INR|USD|EUR|GBP|AED|JPY|Rs\.?|₹|\$|€|£|¥|Rupees|రూపాయలు|रुपये)", raw_amt, re.I)
        if cur_m:
            add_entity("CURRENCY", cur_m.group(1), cur_m.group(1).upper(), m.start(), m.end(), 0.97)

    # 4. Durations & Deadlines
    for m in re.finditer(
        r"\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|thirty|sixty|ninety)\s+"
        r"(?:business\s+days?|calendar\s+days?|days?|weeks?|months?|years?|రోజులు|दिन|सप्ताह|महीने|أيام)\b",
        text,
        flags=re.IGNORECASE,
    ):
        add_entity("DURATION", m.group(0), m.group(0), m.start(), m.end(), 0.91)

    # 5. Percentages
    for m in re.finditer(r"\b\d+(?:\.\d+)?\s*(?:%|percent|per\s+cent)\b", text, flags=re.IGNORECASE):
        add_entity("PERCENTAGE", m.group(0), m.group(0), m.start(), m.end(), 0.96)

    # 6. Contacts (Email & Phone)
    for m in re.finditer(r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b", text):
        add_entity("CONTACT", m.group(0), m.group(0).lower(), m.start(), m.end(), 0.98)

    # 7. Jurisdictions & Legal References
    for m in re.finditer(
        r"(?:courts\s+(?:in|at|of)\s+|governed\s+by\s+the\s+laws\s+of\s+|jurisdiction\s+of\s+)([A-Z][A-Za-z,\s]{3,55})",
        text,
        flags=re.IGNORECASE,
    ):
        add_entity("JURISDICTION", m.group(1), m.group(1), m.start(1), m.end(1), 0.9)

    for m in re.finditer(
        r"\b(?:Section\s+\d+(?:\.\d+)?|Clause\s+\d+(?:\.\d+)?|Article\s+\d+|GDPR|CCPA|Indian\s+Contract\s+Act(?:,\s*1872)?|IT\s+Act,?\s*2000|Arbitration\s+and\s+Conciliation\s+Act)\b",
        text,
        flags=re.IGNORECASE,
    ):
        add_entity("LEGAL_REFERENCE", m.group(0), m.group(0), m.start(), m.end(), 0.9)

    # 8. Defined Terms
    for m in re.finditer(r'["“]([A-Z][A-Za-z\s\-]{2,40})["”]', text):
        add_entity("DEFINED_TERM", m.group(1), m.group(1), m.start(1), m.end(1), 0.89)

    return entities[:120]


def classify_clauses(clauses: List[Dict[str, Any]], doc_lang: str) -> List[Dict[str, Any]]:
    classified: List[Dict[str, Any]] = []
    for c in clauses:
        combined = f"{c['heading']} {c['text']}".lower()
        predictions: List[Dict[str, Any]] = []
        for cat, keywords in CLAUSE_TAXONOMY.items():
            hits = sum(1 for kw in keywords if kw in combined)
            if hits > 0:
                conf = min(0.98, 0.52 + hits * 0.14)
                predictions.append({"category": cat, "confidence": round(conf, 2)})
        predictions.sort(key=lambda x: x["confidence"], reverse=True)
        if not predictions:
            predictions = [{"category": "General / Miscellaneous", "confidence": 0.6}]

        seg_lang, _ = detect_single_segment_language(c["text"])
        words = tokenize_words(c["text"], seg_lang or doc_lang)
        obl_cnt = len(re.findall(r"\b(?:shall|must|agrees?\s+to|warrants?|will\s+not|shall\s+not)\b", c["text"], re.I))
        amb_cnt = sum(1 for phrase, _ in VAGUE_PHRASES if phrase in combined)
        risk_signals: List[str] = []
        if re.search(r"\bunlimited\s+liability|sole\s+discretion|without\s+notice|auto[\-\s]?renew|perpetual\b", combined):
            risk_signals.append("Asymmetric or high-exposure drafting pattern")
        if amb_cnt > 0:
            risk_signals.append(f"{amb_cnt} vague/subjective qualifier(s)")

        classified.append({
            "clauseId": c["clauseId"],
            "heading": c["heading"],
            "clauseRef": c["clauseId"],
            "text": c["text"],
            "predictedCategories": predictions[:3],
            "languageCode": seg_lang or doc_lang,
            "wordCount": len(words),
            "obligationCount": obl_cnt,
            "ambiguityScore": round(min(1.0, amb_cnt * 0.28), 2),
            "riskSignals": risk_signals,
            "startOffset": c["startOffset"],
            "endOffset": c["endOffset"],
        })
    return classified


def compute_cosine(vec_a: Counter, vec_b: Counter) -> float:
    common = set(vec_a.keys()) & set(vec_b.keys())
    if not common:
        return 0.0
    num = sum(vec_a[k] * vec_b[k] for k in common)
    den_a = math.sqrt(sum(v * v for v in vec_a.values()))
    den_b = math.sqrt(sum(v * v for v in vec_b.values()))
    if den_a == 0 or den_b == 0:
        return 0.0
    return num / (den_a * den_b)


def analyze_semantics_and_consistency(
    text: str,
    clauses: List[Dict[str, Any]],
    entities: List[Dict[str, Any]],
    lang: str,
) -> Tuple[Dict[str, Any], List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]]]:
    obligations: List[Dict[str, Any]] = []
    rights: List[Dict[str, Any]] = []
    ambiguities: List[Dict[str, Any]] = []
    similar_pairs = detect_duplicate_paragraphs(clauses)
    contradictions: List[Dict[str, Any]] = []
    nlp_risks: List[Dict[str, Any]] = []
    consistency_checks: List[Dict[str, Any]] = []

    # 1. Obligations, Conditional Obligations, Rights, Ambiguity
    for c in clauses:
        for sent in split_sentences(c["text"], lang):
            low = sent.lower()
            m_obl = re.search(
                r"\b(the\s+)?(Supplier|Buyer|Vendor|Provider|Client|Company|Contractor|Landlord|Tenant|Either\s+Party|Both\s+Parties)\s+(shall\s+not|must\s+not|shall|must|agrees?\s+to|warrants?\s+that)\b",
                sent,
                flags=re.IGNORECASE,
            )
            if m_obl:
                modal_raw = m_obl.group(3).lower()
                cond_m = re.search(r"\b(?:if|upon|within|after|prior\s+to|unless|in\s+the\s+event)\b[^,;.]*", sent, re.I)
                modality = (
                    "PROHIBITED" if "not" in modal_raw else
                    "CONDITIONAL" if cond_m else
                    "MANDATORY"
                )
                obligations.append({
                    "clauseRef": c["clauseId"],
                    "obligor": m_obl.group(2),
                    "modality": modality,
                    "condition": cond_m.group(0).strip() if cond_m else None,
                    "action": sent[:180],
                    "sourceQuote": sent[:220],
                })

            m_right = re.search(
                r"\b(the\s+)?(Supplier|Buyer|Vendor|Provider|Client|Customer)\s+(?:may|is\s+entitled\s+to|reserves\s+the\s+right\s+to)\b",
                sent,
                flags=re.IGNORECASE,
            )
            if m_right:
                rights.append({
                    "clauseRef": c["clauseId"],
                    "holder": m_right.group(2),
                    "rightSummary": sent[:180],
                    "sourceQuote": sent[:220],
                })

            for phrase, reason in VAGUE_PHRASES:
                if phrase in low:
                    ambiguities.append({
                        "clauseRef": c["clauseId"],
                        "phrase": phrase,
                        "reason": reason,
                        "sentence": sent[:220],
                    })

    # 2. Pairwise TF-vector cosine similarity between distinct clauses (>0.72 overlap)
    clause_vecs = [
        (c["clauseId"], Counter(w.lower() for w in tokenize_words(c["text"], lang) if len(w) > 3))
        for c in clauses
    ]
    for i in range(len(clause_vecs)):
        for j in range(i + 1, len(clause_vecs)):
            id_a, vec_a = clause_vecs[i]
            id_b, vec_b = clause_vecs[j]
            if len(vec_a) < 5 or len(vec_b) < 5:
                continue
            sim = round(compute_cosine(vec_a, vec_b), 2)
            if 0.72 <= sim < 0.99:
                similar_pairs.append({
                    "clauseA": id_a,
                    "clauseB": id_b,
                    "similarity": sim,
                    "note": f"High semantic overlap ({int(sim * 100)}%) between {id_a} and {id_b}; verify for redundancy or conflicting edits.",
                })

    # 3. Cross-clause numeric contradiction detection (payment terms, notice periods, inspection days)
    day_claims: List[Tuple[str, str, int, str]] = []
    for c in clauses:
        for m in re.finditer(r"(payment|notice|replace|inspect|deliver|termination)[^.]{0,60}?(\d{1,3})\s*(?:business\s+|calendar\s+)?days?", c["text"], flags=re.I):
            topic = m.group(1).lower()
            if topic in ("deliver", "delivery"):
                topic = "delivery"
            elif topic in ("replace", "replacement"):
                topic = "replacement"
            elif topic in ("inspect", "inspection"):
                topic = "inspection"
            day_claims.append((c["clauseId"], topic, int(m.group(2)), m.group(0)))

    by_topic: Dict[str, List[Tuple[str, int, str]]] = {}
    for cid, topic, days, snip in day_claims:
        by_topic.setdefault(topic, []).append((cid, days, snip))

    for topic, entries in by_topic.items():
        distinct_vals = sorted(set(e[1] for e in entries))
        if len(distinct_vals) > 1:
            contradictions.append({
                "clauseA": entries[0][0],
                "clauseB": entries[-1][0],
                "topic": f"{topic.title()} timeline",
                "severity": "HIGH",
                "explanation": f"Conflicting {topic} durations found across clauses ({', '.join(str(v) + ' days' for v in distinct_vals)}).",
            })
            nlp_risks.append({
                "id": f"RISK-CONF-{len(nlp_risks)+1}",
                "kind": "LEGAL_OR_DRAFTING_DEFECT",
                "severity": "HIGH",
                "title": f"Contradictory {topic.title()} Window",
                "description": f"Clauses specify conflicting {topic} periods ({', '.join(str(v) + ' days' for v in distinct_vals)}).",
                "clauseRef": f"{entries[0][0]} / {entries[-1][0]}",
                "sourceQuote": entries[0][2][:180],
                "recommendation": f"Standardize all {topic} deadlines to a single unambiguous timeframe.",
            })

    # 4. Separate Potential Contract Risks vs Legal/Drafting Defects vs Missing Protections
    lower_text = text.lower()
    if "unlimited liability" in lower_text or ("indemnify" in lower_text and "limitation of liability" not in lower_text and "liability" not in lower_text):
        nlp_risks.append({
            "id": f"RISK-CAP-{len(nlp_risks)+1}",
            "kind": "POTENTIAL_CONTRACT_RISK",
            "severity": "HIGH",
            "title": "Uncapped or Missing Liability Cap",
            "description": "No explicit aggregate limitation of liability cap was detected, exposing parties to uncapped direct or consequential damages.",
            "clauseRef": "Document-wide",
            "sourceQuote": text[:160],
            "recommendation": "Include a mutual limitation of liability cap (e.g., 100% of total contract value) and exclude indirect/consequential damages.",
        })
    if re.search(r"sole\s+discretion", lower_text):
        m_sd = re.search(r"[^.\n]*sole\s+discretion[^.\n]*", text, flags=re.I)
        nlp_risks.append({
            "id": f"RISK-SD-{len(nlp_risks)+1}",
            "kind": "POTENTIAL_CONTRACT_RISK",
            "severity": "MEDIUM",
            "title": "Unilateral 'Sole Discretion' Authority",
            "description": "Granting one party sole discretion creates unilateral modification or rejection risk without objective review criteria.",
            "clauseRef": "General",
            "sourceQuote": m_sd.group(0).strip()[:180] if m_sd else "",
            "recommendation": "Replace 'sole discretion' with 'reasonable discretion exercised in good faith with written justification'.",
        })
    if re.search(r"\[(?:TBD|INSERT|TODO|PARTY|DATE|AMOUNT)[^\]]*\]|____+", text, flags=re.I):
        nlp_risks.append({
            "id": f"RISK-PLH-{len(nlp_risks)+1}",
            "kind": "LEGAL_OR_DRAFTING_DEFECT",
            "severity": "HIGH",
            "title": "Unresolved Draft Placeholder Detected",
            "description": "Document contains unfinished placeholder brackets or blank lines that render affected terms incomplete prior to execution.",
            "clauseRef": "Document-wide",
            "sourceQuote": text[:160],
            "recommendation": "Replace every placeholder/blank line with verified execution values before signing.",
        })

    # 5. Consistency Checks (unused defined terms & broken section cross-references)
    defined_terms = [e for e in entities if e["entityType"] == "DEFINED_TERM"]
    for dt in defined_terms:
        term = dt["text"]
        occurrences = len(re.findall(rf"\b{re.escape(term)}\b", text))
        if occurrences <= 1:
            consistency_checks.append({
                "id": f"CON-DT-{len(consistency_checks)+1}",
                "checkType": "DEFINED_TERM_UNUSED",
                "severity": "LOW",
                "title": f'Defined term "{term}" used only once',
                "details": f'The quoted term "{term}" appears only at definition and is never referenced elsewhere in the agreement.',
                "clauseRefs": [dt["clauseRef"]],
            })

    clause_count = len(clauses)
    for m_ref in re.finditer(r"\b(?:Section|Clause)\s+(\d{1,2})\b", text, flags=re.I):
        sec_num = int(m_ref.group(1))
        if sec_num > max(clause_count + 2, 20):
            consistency_checks.append({
                "id": f"CON-REF-{len(consistency_checks)+1}",
                "checkType": "CROSS_REF_BROKEN",
                "severity": "MEDIUM",
                "title": f"Potentially broken reference to Section {sec_num}",
                "details": f"Document references Section {sec_num}, which exceeds the {clause_count} detected sections.",
                "clauseRefs": ["Document-wide"],
            })

    # 6. Contract-type-aware Missing Clause Detection
    present_cats = {c["predictedCategories"][0]["category"] for c in clauses if c.get("predictedCategories")}
    recommended_essentials = [
        ("Confidentiality", "HIGH", "Protects proprietary pricing, business records, and operational specifications exchanged between parties."),
        ("Limitation of Liability", "CRITICAL", "Caps aggregate financial exposure and excludes disproportionate consequential losses."),
        ("Termination", "HIGH", "Defines notice windows, material breach cure periods, and post-termination settlement obligations."),
        ("Dispute Resolution", "MEDIUM", "Specifies arbitration, mediation, or escalation before costly court litigation."),
        ("Governing Law & Jurisdiction", "HIGH", "Establishes controlling statutory framework and exclusive court venue."),
        ("Force Majeure", "MEDIUM", "Addresses excused non-performance during extraordinary events beyond reasonable control."),
        ("Data Protection & Privacy", "MEDIUM", "Defines handling of business contact, invoice, or employee personal data."),
    ]
    missing_clauses: List[Dict[str, Any]] = []
    for name, imp, rationale in recommended_essentials:
        if name not in present_cats:
            missing_clauses.append({
                "clauseName": name,
                "importance": imp,
                "rationale": rationale,
            })

    semantic = {
        "obligationsExtracted": obligations[:40],
        "rightsGranted": rights[:30],
        "ambiguities": ambiguities[:30],
        "similarClausePairs": similar_pairs[:15],
        "contradictions": contradictions[:15],
    }
    return semantic, nlp_risks, missing_clauses, consistency_checks
