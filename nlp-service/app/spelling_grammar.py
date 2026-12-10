import re
from typing import Any, Dict, List, Set, Tuple
from rapidfuzz import fuzz, process
from .language_engine import LANGUAGE_META
from .preprocessor import split_sentences, tokenize_words

# Curated English legal + business vocabulary + common misspelled typo map for fast deterministic accuracy
COMMON_TYPO_CORRECTIONS: Dict[str, str] = {
    "agreemnt": "agreement",
    "agrement": "agreement",
    "agreememt": "agreement",
    "confidenial": "confidential",
    "confidentail": "confidential",
    "confidentialty": "confidentiality",
    "liabilty": "liability",
    "liablity": "liability",
    "liabillity": "liability",
    "indemnifcation": "indemnification",
    "indemnificaton": "indemnification",
    "indeminity": "indemnity",
    "terminaton": "termination",
    "termintion": "termination",
    "jurisidiction": "jurisdiction",
    "juridiction": "jurisdiction",
    "jurisdicton": "jurisdiction",
    "recieve": "receive",
    "recieved": "received",
    "recieving": "receiving",
    "seperate": "separate",
    "occured": "occurred",
    "occurence": "occurrence",
    "obligaton": "obligation",
    "obligatons": "obligations",
    "paymnt": "payment",
    "payemnt": "payment",
    "waranty": "warranty",
    "warrnty": "warranty",
    "guarentee": "guarantee",
    "guaratee": "guarantee",
    "brech": "breach",
    "arbitraton": "arbitration",
    "arbitratin": "arbitration",
    "governence": "governance",
    "compiance": "compliance",
    "complaince": "compliance",
    "deliverd": "delivered",
    "delivry": "delivery",
    "invoce": "invoice",
    "invoceing": "invoicing",
    "suplier": "supplier",
    "suppier": "supplier",
    "vender": "vendor",
    "purchse": "purchase",
    "contarct": "contract",
    "contrct": "contract",
    "documnt": "document",
    "effectve": "effective",
    "expriation": "expiration",
    "renwal": "renewal",
    "notce": "notice",
    "remdy": "remedy",
    "discloure": "disclosure",
    "disclosre": "disclosure",
    "propritery": "proprietary",
    "propety": "property",
    "intellectul": "intellectual",
    "modificaton": "modification",
    "amndment": "amendment",
    "amendmnt": "amendment",
    "succesor": "successor",
    "succesors": "successors",
    "assignemnt": "assignment",
    "waivr": "waiver",
    "severabilty": "severability",
    "counterprts": "counterparts",
    "majeur": "majeure",
    "teh": "the",
    "adn": "and",
    "taht": "that",
    "wiht": "with",
    "shll": "shall",
    "shald": "shall",
    "shal": "shall",
    "parites": "parties",
    "partys": "party's",
    "busines": "business",
    "bussiness": "business",
    "statonery": "stationery",
    "equipmnt": "equipment",
    "defintion": "definition",
    "definintions": "definitions",
    "damges": "damages",
    "exlusive": "exclusive",
    "exclusve": "exclusive",
    "representatons": "representations",
    "warrantys": "warranties",
}

LEGAL_CORE_WORDS: List[str] = sorted(set(list(COMMON_TYPO_CORRECTIONS.values()) + [
    "according", "accordance", "account", "action", "active", "actual", "additional", "address",
    "adjudication", "adjustment", "administrative", "affiliate", "affiliates", "after", "against",
    "agreed", "agrees", "all", "allow", "allowed", "already", "also", "alter", "although", "always",
    "amend", "among", "amount", "amounts", "analysis", "and", "annex", "annual", "any", "applicable",
    "apply", "appointed", "approval", "approved", "approximately", "are", "arising", "around", "article",
    "assigned", "assignment", "associate", "associated", "assume", "assumed", "audit", "author",
    "authority", "authorized", "available", "award", "balance", "bank", "based", "basis", "before",
    "behalf", "being", "below", "beneficial", "benefit", "between", "beyond", "billing", "binding",
    "board", "both", "bound", "breached", "breaches", "budget", "business", "buyer", "buyers", "calendar",
    "cancel", "cancellation", "capped", "care", "case", "cause", "caused", "causes", "certain",
    "certificate", "certification", "change", "changes", "charge", "charges", "check", "claim", "claims",
    "clarification", "clause", "clauses", "clear", "clearly", "client", "clients", "code", "collection",
    "commence", "commencement", "commercial", "commission", "commit", "commitment", "common", "commonly",
    "communicate", "communication", "company", "compensate", "compensation", "complete", "completed",
    "completeness", "comply", "computer", "concerning", "conclude", "condition", "conditional",
    "conditions", "conduct", "confirmed", "conflict", "conforming", "consent", "consequential",
    "consider", "consideration", "consistent", "consistently", "constitute", "consult", "consultant",
    "consultation", "consulting", "consumer", "contact", "contain", "contained", "containing", "content",
    "continue", "continuing", "contractor", "contractors", "contracts", "contractual", "control",
    "controlled", "convenience", "copy", "copyright", "corporate", "corporation", "correct", "corrected",
    "corresponding", "cost", "costs", "counsel", "counterpart", "country", "court", "courts", "cover",
    "coverage", "covered", "create", "created", "credit", "critical", "cure", "currency", "current",
    "currently", "custom", "customer", "customers", "cycle", "daily", "damage", "data", "date", "dated",
    "dates", "day", "days", "deadline", "deal", "debt", "december", "decide", "decision", "declared",
    "deemed", "default", "defect", "defective", "defend", "defendant", "defense", "deferred", "define",
    "defined", "definition", "delay", "delayed", "delays", "delete", "deletion", "deliver", "deliverable",
    "deliverables", "delivering", "demand", "demonstrate", "denied", "department", "dependent", "deposit",
    "describe", "described", "description", "design", "designated", "destroy", "destruction", "detail",
    "detailed", "details", "determine", "determined", "develop", "developed", "developer", "development",
    "device", "direct", "directed", "directly", "director", "disagree", "disagreement", "disclose",
    "disclosed", "disclosing", "discount", "discretion", "discuss", "dispute", "disputed", "disputes",
    "distribute", "distribution", "district", "document", "documentation", "documents", "dollar",
    "dollars", "domain", "domestic", "done", "draft", "due", "duplicate", "during", "duration", "duty",
    "duties", "each", "early", "economic", "edit", "effect", "effectively", "effects", "either",
    "electronic", "element", "eligible", "email", "embedded", "employee", "employees", "employer",
    "employment", "enable", "enacted", "enclosed", "encryption", "end", "endeavors", "enforce",
    "enforceable", "enforcement", "engage", "engaged", "engagement", "english", "ensure", "enter",
    "entered", "entering", "enterprise", "entire", "entities", "entitled", "entity", "environment",
    "equal", "equally", "equipment", "equitable", "error", "errors", "escalate", "escalation", "escrow",
    "essential", "establish", "established", "estate", "estimate", "estimated", "euro", "euros",
    "evaluate", "evaluation", "event", "events", "every", "evidence", "exact", "examine", "example",
    "exceed", "exceeding", "except", "exception", "exceptions", "excess", "exchange", "exclude",
    "excluded", "exclusion", "execute", "executed", "execution", "executive", "exempt", "exercise",
    "exhibit", "exist", "existing", "expect", "expected", "expense", "expenses", "experience", "expert",
    "expire", "expired", "expires", "explain", "explanation", "explicit", "explicitly", "export",
    "exposure", "express", "expressly", "extend", "extended", "extension", "extent", "external", "extra",
    "extract", "extracted", "facility", "fact", "factor", "fail", "failed", "failing", "failure", "fair",
    "faith", "false", "family", "fault", "feature", "federal", "fee", "fees", "field", "file", "filed",
    "files", "filing", "final", "financial", "find", "finding", "findings", "fine", "fines", "firm",
    "first", "fiscal", "five", "fixed", "follow", "following", "for", "force", "foreign", "forfeit",
    "form", "formal", "format", "formed", "former", "forms", "forth", "forty", "forward", "found",
    "four", "fourth", "framework", "fraud", "free", "freelance", "frequency", "from", "full", "fully",
    "function", "functional", "fund", "funds", "further", "future", "gain", "general", "generally",
    "generate", "generated", "genuine", "give", "given", "global", "good", "goods", "govern",
    "governed", "governing", "government", "grace", "grant", "granted", "granting", "gross", "ground",
    "grounds", "group", "grow", "guarantor", "guideline", "guidelines", "handle", "handled", "harm",
    "harmless", "has", "have", "having", "heading", "health", "held", "hereby", "herein", "hereinafter",
    "hereof", "hereto", "hereunder", "high", "higher", "highly", "hire", "holder", "hold", "holding",
    "holiday", "holidays", "hour", "hours", "however", "human", "identical", "identified", "identify",
    "identifying", "identity", "illegal", "immediately", "impact", "implement", "implementation", "implied",
    "import", "important", "impose", "imposed", "improve", "improvement", "inaccurate", "incident",
    "include", "included", "includes", "including", "income", "incomplete", "inconsistent", "incorporate",
    "incorporated", "incorrect", "incorrectly", "increase", "increased", "incur", "incurred", "indemnify",
    "indemnifying", "independent", "independently", "index", "india", "indian", "indicate", "indicated",
    "indirect", "individual", "individuals", "industry", "inform", "information", "informational",
    "informed", "infrastructure", "infringe", "infringement", "initial", "initially", "initiate", "injunction",
    "injunctive", "injury", "input", "inquiry", "inside", "inspect", "inspection", "install", "installation",
    "instance", "instead", "institution", "instruction", "instructions", "instrument", "insurance",
    "insured", "intangible", "integral", "integrate", "integration", "integrity", "intend", "intended",
    "intent", "interest", "interests", "interim", "internal", "international", "interpret", "interpretation",
    "interruption", "into", "invalid", "invalidity", "invention", "inventions", "inventory", "invest",
    "investigate", "investigation", "investment", "invoices", "involve", "involved", "involving", "issue",
    "issued", "issues", "item", "items", "itself", "joint", "jointly", "judge", "judgment", "judicial",
    "june", "july", "keep", "keeping", "key", "keyboards", "kind", "know", "knowledge", "known", "labor",
    "lack", "lacks", "lakh", "lakhs", "land", "landlord", "language", "languages", "large", "last", "late",
    "later", "latest", "law", "lawful", "laws", "lawsuit", "lawyer", "lead", "leader", "leading", "lease",
    "leased", "least", "leave", "ledger", "left", "legal", "legally", "legislation", "lender", "less",
    "lessee", "lessor", "letter", "level", "levels", "liable", "license", "licensed", "licensee", "licenses",
    "licensor", "lien", "liens", "life", "limit", "limitation", "limitations", "limited", "limits", "line",
    "lines", "link", "list", "listed", "litigation", "local", "locate", "location", "log", "logs", "long",
    "longer", "loss", "losses", "lost", "low", "lower", "made", "mail", "main", "maintain", "maintained",
    "maintenance", "major", "majority", "make", "making", "malfunction", "manage", "managed", "management",
    "manager", "mandatory", "manner", "manual", "manually", "manufacture", "manufacturer", "many", "march",
    "margin", "mark", "market", "marketing", "marks", "master", "match", "matching", "material",
    "materially", "materials", "matter", "matters", "maximum", "may", "mean", "meaning", "means",
    "measure", "measures", "media", "mediation", "medical", "medium", "meet", "meeting", "member",
    "members", "memorandum", "mention", "mentioned", "merchantability", "merger", "merit", "method",
    "metric", "metrics", "mice", "million", "minimum", "minor", "misconduct", "misleading", "missed",
    "missing", "mistake", "mitigate", "mitigation", "mixed", "modal", "mode", "model", "models",
    "moderate", "modified", "modify", "modifying", "monetary", "money", "monitor", "monitoring", "month",
    "monthly", "months", "moral", "more", "moreover", "most", "mostly", "motion", "mouse", "move", "multi",
    "multiple", "must", "mutual", "mutually", "name", "named", "names", "national", "natural", "nature",
    "near", "necessarily", "necessary", "need", "needed", "needs", "negative", "neglect", "negligence",
    "negligent", "negotiate", "negotiated", "negotiation", "neither", "net", "network", "neutral", "never",
    "new", "newly", "next", "nine", "non", "none", "normal", "normally", "not", "note", "noted", "notes",
    "nothing", "notices", "notification", "notifications", "notify", "notifying", "notwithstanding",
    "november", "now", "number", "numbers", "numeric", "object", "objection", "objective", "obligated",
    "obligatory", "obtain", "obtained", "obtaining", "obvious", "occasion", "october", "offer", "offered",
    "office", "officer", "officers", "official", "offset", "often", "omission", "omitted", "once", "one",
    "ones", "ongoing", "online", "only", "open", "operate", "operated", "operating", "operation",
    "operational", "operations", "operator", "opinion", "opportunity", "oppose", "opposite", "option",
    "optional", "or", "oral", "order", "ordered", "orders", "ordinance", "ordinary", "organization",
    "organizations", "origin", "original", "originally", "other", "others", "otherwise", "our", "out",
    "outcome", "outline", "outlined", "output", "outputs", "outside", "outstanding", "over", "overall",
    "overdue", "overlap", "override", "overridden", "oversee", "own", "owned", "owner", "owners",
    "ownership", "page", "pages", "paid", "paper", "paragraph", "paragraphs", "parallel", "parent", "part",
    "partial", "partially", "participate", "particular", "particularly", "partner", "partners",
    "partnership", "party", "pass", "passed", "passive", "past", "patent", "patents", "path", "pattern",
    "pay", "payable", "paying", "payments", "penalty", "penalties", "pending", "people", "per", "percent",
    "percentage", "perform", "performance", "performed", "performing", "period", "periodic", "periods",
    "permanent", "permission", "permissions", "permit", "permitted", "perpetual", "person", "personal",
    "personally", "personnel", "persons", "phone", "physical", "place", "placed", "placeholder", "plain",
    "plan", "planned", "platform", "please", "pledge", "plus", "point", "points", "policies", "policy",
    "portion", "position", "possession", "possible", "post", "potential", "potentially", "power", "powers",
    "practical", "practice", "practices", "preamble", "precede", "precedence", "preceding", "precise",
    "preclude", "predecessor", "prefer", "preference", "prejudice", "preliminary", "premise", "premises",
    "premium", "prepare", "prepared", "preparing", "preposition", "present", "presented", "preserve",
    "preserved", "president", "presumed", "prevail", "prevailing", "prevent", "prevented", "previous",
    "previously", "price", "prices", "pricing", "primary", "primarily", "principal", "principle",
    "principles", "print", "printed", "printer", "printers", "prior", "priority", "privacy", "private",
    "privately", "privilege", "privileged", "probability", "probable", "probably", "problem", "procedure",
    "procedures", "proceed", "proceeding", "proceedings", "proceeds", "process", "processed", "processing",
    "processor", "procure", "procurement", "produce", "produced", "product", "production", "products",
    "profession", "professional", "profile", "profit", "profits", "program", "progress", "prohibit",
    "prohibited", "project", "projects", "promise", "prompt", "promptly", "proof", "proper", "properly",
    "properties", "propose", "proposed", "proposition", "proprietor", "protect", "protected", "protecting",
    "protection", "protective", "protocol", "prove", "proven", "provide", "provided", "provider",
    "providers", "provides", "providing", "provision", "provisions", "proximate", "proxy", "public",
    "publicly", "publish", "published", "punitive", "purchased", "purchaser", "purchases", "purchasing",
    "purely", "purpose", "purposes", "pursuant", "pursue", "qualification", "qualified", "qualify",
    "quality", "quantities", "quantity", "quarter", "quarterly", "query", "question", "questions", "quote",
    "quoted", "quotes", "rate", "rates", "rather", "ratio", "rational", "rationale", "reach", "reached",
    "read", "readability", "readable", "ready", "real", "reasonable", "reasonably", "reason", "reasons",
    "recall", "receipt", "receives", "recent", "recently", "recipient", "recipients", "recital", "recitals",
    "recognize", "recognized", "recommend", "recommendation", "recommendations", "recommended", "record",
    "recorded", "records", "recover", "recovery", "recursive", "reduce", "reduced", "reduction", "refer",
    "reference", "referenced", "references", "referred", "referring", "reflect", "refund", "refusal",
    "refuse", "regard", "regarding", "regardless", "region", "register", "registered", "registration",
    "regular", "regularly", "regulate", "regulated", "regulation", "regulations", "regulatory", "reimburse",
    "reimbursement", "reject", "rejected", "rejection", "relate", "related", "relates", "relating",
    "relation", "relations", "relationship", "relative", "release", "released", "relevance", "relevant",
    "reliable", "reliance", "relief", "rely", "remain", "remaining", "remains", "remedies", "remember",
    "remit", "remittance", "removal", "remove", "removed", "render", "rendered", "renew", "renewable",
    "renewed", "rent", "rental", "repair", "repay", "repayment", "repeat", "repeated", "replace", "replaced",
    "replacement", "reply", "report", "reported", "reporting", "reports", "represent", "representation",
    "representative", "representatives", "represented", "represents", "request", "requested", "requesting",
    "requests", "require", "required", "requirement", "requirements", "requires", "requiring", "rescind",
    "research", "reserve", "reserved", "residence", "resident", "reside", "resides", "resolution",
    "resolve", "resolved", "resolving", "resource", "resources", "respect", "respective", "respectively",
    "respond", "response", "responses", "responsibilities", "responsibility", "responsible", "rest",
    "restore", "restrict", "restricted", "restriction", "restrictions", "restrictive", "result", "resulting",
    "results", "retain", "retained", "retention", "retire", "return", "returned", "returns", "revenue",
    "review", "reviewed", "reviewer", "reviewers", "reviewing", "reviews", "revise", "revised", "revision",
    "revoke", "revoked", "right", "rights", "risk", "risks", "role", "roles", "route", "routing", "rule",
    "rules", "run", "running", "rupee", "rupees", "safe", "safeguard", "safeguards", "safety", "said",
    "salary", "sale", "sales", "same", "sample", "sanction", "sanctions", "satisfactory", "satisfied",
    "satisfy", "save", "saved", "scale", "scan", "scanned", "schedule", "scheduled", "schedules", "schema",
    "scope", "score", "scores", "scoring", "screen", "screening", "script", "seal", "search", "second",
    "secondary", "secret", "secrets", "section", "sections", "sector", "secure", "secured", "security",
    "see", "seek", "seem", "select", "selected", "selection", "self", "sell", "seller", "send", "sender",
    "senior", "sense", "sent", "sentence", "sentences", "separately", "september", "sequence", "series",
    "serious", "serve", "served", "server", "service", "services", "session", "sessions", "set", "sets",
    "setting", "settings", "settle", "settled", "settlement", "seven", "several", "severe", "severity",
    "share", "shared", "shares", "sharing", "she", "short", "should", "show", "shown", "shows", "side",
    "sign", "signal", "signals", "signature", "signatures", "signed", "significant", "significantly",
    "signing", "similar", "similarity", "simple", "simply", "since", "single", "site", "situation", "six",
    "size", "skill", "skills", "small", "software", "sole", "solely", "solution", "solutions", "solve",
    "some", "someone", "something", "soon", "source", "sources", "space", "specific", "specifically",
    "specification", "specifications", "specified", "specify", "specifying", "speech", "spelling", "spend",
    "stage", "stages", "standard", "standards", "standing", "start", "started", "state", "stated",
    "statement", "statements", "states", "status", "statute", "statutes", "statutory", "stay", "step",
    "steps", "still", "stipulate", "stipulated", "stock", "stop", "storage", "store", "stored", "strategy",
    "stream", "streaming", "strict", "strictly", "strike", "string", "strong", "structure", "structured",
    "sub", "subcontract", "subcontractor", "subject", "submit", "submitted", "submitting", "subsequent",
    "subsidiary", "substance", "substantial", "substantially", "substitute", "such", "sue", "suffer",
    "sufficient", "suggest", "suggested", "suggestion", "suggestions", "suit", "sum", "summary", "sums",
    "super", "supersede", "supersedes", "supervise", "supervision", "supplement", "supplemental", "supplied",
    "supplies", "supply", "supplying", "support", "supported", "supporting", "sure", "surety", "surface",
    "survival", "survive", "survives", "suspend", "suspended", "suspension", "sustain", "system", "systems",
    "table", "take", "taken", "taking", "tangible", "target", "task", "tasks", "tax", "taxes", "team",
    "technical", "technician", "technologies", "technology", "telangana", "temporary", "ten", "tenant",
    "tender", "term", "terminate", "terminated", "terminates", "terminating", "terms", "territory",
    "test", "testing", "tests", "text", "than", "that", "the", "their", "them", "then", "there",
    "thereafter", "thereby", "therefore", "therein", "thereof", "thereon", "thereto", "thereunder",
    "these", "they", "thing", "things", "third", "this", "those", "though", "thousand", "three", "through",
    "throughout", "thus", "time", "timely", "times", "title", "titled", "titles", "today", "together",
    "token", "tokens", "too", "tool", "tools", "top", "topic", "tort", "total", "totally", "toward",
    "towards", "track", "tracking", "trade", "trademark", "trademarks", "trading", "traffic", "training",
    "transaction", "transactions", "transfer", "transferred", "translate", "translated", "translation",
    "translations", "transmit", "transmitted", "transparency", "transport", "treat", "treated", "treatment",
    "trial", "trigger", "triggered", "true", "truly", "trust", "trustee", "try", "twelve", "twenty",
    "two", "type", "types", "typical", "typically", "unable", "unanimous", "unavoidable", "uncertain",
    "under", "underlying", "understand", "understanding", "undertake", "undertakes", "undertaking",
    "undisclosed", "undue", "unfair", "uniform", "unilateral", "union", "unit", "united", "units",
    "universal", "unknown", "unless", "unlike", "unlikely", "unlimited", "until", "unusual", "unused",
    "up", "update", "updated", "updates", "upgrade", "upload", "uploaded", "upon", "upper", "usage",
    "use", "used", "useful", "user", "users", "uses", "using", "usual", "usually", "valid", "validate",
    "validation", "validity", "value", "values", "variable", "various", "vary", "vector", "vehicle",
    "vendor", "vendors", "venue", "verifiable", "verification", "verified", "verify", "version", "versions",
    "versus", "very", "via", "vicarious", "violation", "violations", "virtual", "visible", "visibly",
    "void", "volume", "voluntary", "vote", "waive", "waived", "want", "war", "warrant", "warranted",
    "warranties", "warrants", "was", "way", "ways", "weak", "website", "week", "weekly", "weeks", "weight",
    "well", "were", "what", "whatever", "when", "whenever", "where", "whereas", "whereby", "wherein",
    "whether", "which", "while", "who", "whoever", "whole", "whom", "whose", "why", "wide", "will",
    "willing", "wish", "with", "within", "without", "witness", "witnesseth", "word", "words", "work",
    "workers", "working", "works", "world", "would", "write", "written", "wrong", "year", "yearly",
    "years", "yes", "yet", "you", "your", "zero", "zone",
]))

LEGAL_VOCAB_SET: Set[str] = set(LEGAL_CORE_WORDS)


def build_context_allowlist(text: str) -> Set[str]:
    allow: Set[str] = set()
    # Defined terms inside quotes: "Supplier", "Confidential Information"
    for m in re.findall(r'["“]([^"”]{2,50})["”]', text):
        for w in tokenize_words(m, "en"):
            allow.add(w.lower())
    # Proper nouns (capitalized tokens inside body, e.g. Brightline, Hyderabad, Bengaluru, Karnataka)
    for m in re.findall(r"(?<![.!?]\s)\b([A-Z][a-zA-Z]{2,30})\b", text):
        allow.add(m.lower())
    # Acronyms / uppercase abbreviations (MSA, NDA, SLA, INR, USD, GDPR)
    for m in re.findall(r"\b[A-Z]{2,10}\b", text):
        allow.add(m.lower())
    return allow


def analyze_spelling_and_typography(
    text: str,
    clauses: List[Dict[str, Any]],
    language_code: str,
) -> List[Dict[str, Any]]:
    issues: List[Dict[str, Any]] = []
    lang = (language_code or "en").lower()

    def clause_for_offset(pos: int) -> str:
        for c in clauses:
            if c["startOffset"] <= pos <= c["endOffset"]:
                return c["clauseId"]
        return "CL-1"

    # 1. Universal typography & repeated word checks (safe across scripts)
    for m in re.finditer(r"\b(\w+)\s+\1\b", text, flags=re.IGNORECASE | re.UNICODE):
        word = m.group(1)
        if len(word) < 2 or word.isdigit():
            continue
        issues.append({
            "id": f"SP-DUP-{m.start()}",
            "token": m.group(0),
            "suggestion": word,
            "candidates": [word],
            "issueType": "REPEATED_WORD",
            "severity": "MEDIUM",
            "sentence": text[max(0, m.start() - 40):min(len(text), m.end() + 40)].strip(),
            "clauseRef": clause_for_offset(m.start()),
            "startOffset": m.start(),
            "endOffset": m.end(),
            "confidence": 0.96,
            "explanation": f'Duplicate adjacent word "{m.group(0)}" detected.',
        })

    # Double spacing inside lines
    for m in re.finditer(r"(?<=\S)[ ]{3,}(?=\S)", text):
        issues.append({
            "id": f"SP-SPC-{m.start()}",
            "token": m.group(0),
            "suggestion": " ",
            "candidates": [" "],
            "issueType": "SPACING",
            "severity": "LOW",
            "sentence": text[max(0, m.start() - 35):min(len(text), m.end() + 35)].strip(),
            "clauseRef": clause_for_offset(m.start()),
            "startOffset": m.start(),
            "endOffset": m.end(),
            "confidence": 0.9,
            "explanation": "Irregular multi-space gap within line (possible formatting or OCR artifact).",
        })
        if len(issues) >= 35:
            break

    # 2. English context-aware legal spelling check (protects party names, cities, acronyms, defined terms)
    if lang == "en":
        allowlist = build_context_allowlist(text)
        seen_spans: Set[int] = set()
        for m in re.finditer(r"\b([a-zA-Z]{3,32})\b", text):
            raw = m.group(1)
            low = raw.lower()
            if m.start() in seen_spans:
                continue
            # Direct high-confidence legal typo hit
            if low in COMMON_TYPO_CORRECTIONS:
                corr = COMMON_TYPO_CORRECTIONS[low]
                if raw[0].isupper():
                    corr = corr.capitalize()
                seen_spans.add(m.start())
                issues.append({
                    "id": f"SP-{len(issues)+1}",
                    "token": raw,
                    "suggestion": corr,
                    "candidates": [corr],
                    "issueType": "SPELLING",
                    "severity": "HIGH",
                    "sentence": text[max(0, m.start() - 45):min(len(text), m.end() + 45)].strip(),
                    "clauseRef": clause_for_offset(m.start()),
                    "startOffset": m.start(),
                    "endOffset": m.end(),
                    "confidence": 0.97,
                    "explanation": f'Typographical error "{raw}" should be "{corr}".',
                })
                continue

            # Skip valid vocabulary, allowlisted proper nouns / defined terms, and capitalized entities
            if low in LEGAL_VOCAB_SET or low in allowlist or raw[0].isupper():
                continue

            # Fuzzy match against legal core vocabulary only if very close (high edit similarity)
            if len(low) >= 6:
                best = process.extractOne(low, LEGAL_CORE_WORDS, scorer=fuzz.ratio)
                if best and 83 <= best[1] < 100 and abs(len(best[0]) - len(low)) <= 2:
                    seen_spans.add(m.start())
                    issues.append({
                        "id": f"SP-{len(issues)+1}",
                        "token": raw,
                        "suggestion": best[0],
                        "candidates": [best[0]],
                        "issueType": "SPELLING",
                        "severity": "MEDIUM",
                        "sentence": text[max(0, m.start() - 45):min(len(text), m.end() + 45)].strip(),
                        "clauseRef": clause_for_offset(m.start()),
                        "startOffset": m.start(),
                        "endOffset": m.end(),
                        "confidence": round(best[1] / 100.0, 2),
                        "explanation": f'Possible misspelling "{raw}" (closest legal/standard term: "{best[0]}").',
                    })

    return issues[:60]


def analyze_grammar_and_sentences(
    text: str,
    clauses: List[Dict[str, Any]],
    language_code: str,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    grammar_issues: List[Dict[str, Any]] = []
    formations: List[Dict[str, Any]] = []
    lang = (language_code or "en").lower()

    def clause_for_offset(pos: int) -> str:
        for c in clauses:
            if c["startOffset"] <= pos <= c["endOffset"]:
                return c["clauseId"]
        return "CL-1"

    if lang == "en":
        rules: List[Tuple[str, str, str, str, str]] = [
            # (regex, category, severity, suggestion_fn_desc, explanation)
            (
                r"\b(?:the\s+)?(?:Supplier|Buyer|Vendor|Provider|Client|Customer|Contractor|Company|Seller|Lessor|Lessee)\s+(agree|warrant|covenant|undertake|deliver|pay|indemnify|have)\b",
                "SUBJECT_VERB_AGREEMENT",
                "HIGH",
                "Add singular -s verb ending (e.g. 'agrees', 'warrants', 'delivers', 'has')",
                "Singular contracting party noun takes a singular verb form in present legal obligations.",
            ),
            (
                r"\b(?:Both\s+parties|The\s+Parties|Parties)\s+(agrees|warrants|delivers|pays|has|is)\b",
                "SUBJECT_VERB_AGREEMENT",
                "HIGH",
                "Use plural verb form ('agree', 'warrant', 'have', 'are')",
                "Plural subject 'Parties' requires a plural verb agreement.",
            ),
            (
                r"\b(shall|must|may|will)\s+to\s+([a-z]{2,20})\b",
                "MODAL_CONSISTENCY",
                "HIGH",
                "Remove 'to' after modal verb (e.g., 'shall deliver' instead of 'shall to deliver')",
                "Modal auxiliaries ('shall', 'must', 'may', 'will') take a bare infinitive without 'to'.",
            ),
            (
                r"\b(shall|must|will)\s+([a-z]{3,20}ed)\b",
                "TENSE_CONSISTENCY",
                "MEDIUM",
                "Use base infinitive verb after modal ('shall deliver' not 'shall delivered')",
                "Modal verb followed by past-tense inflection creates a tense grammar error.",
            ),
            (
                r"\b(?:a)\s+([aeiouAEIOU][a-z]{2,20})\b",
                "ARTICLE_USAGE",
                "LOW",
                "Use 'an' before vowel sounds (verify if acronym or vowel sound)",
                "Indefinite article 'a' precedes a vowel-initial word.",
            ),
            (
                r"\b(?:an)\s+([bcdfghjklmnpqrstvwxyzBCDFGHJKLMNPQRSTVWXYZ][a-z]{2,20})\b",
                "ARTICLE_USAGE",
                "LOW",
                "Use 'a' before consonant sounds (unless silent 'h' like 'hour')",
                "Indefinite article 'an' precedes a consonant-initial word.",
            ),
            (
                r"\b(it\s+are|obligations\s+is|terms\s+is|payments\s+is|clauses\s+is)\b",
                "PRONOUN_NUMBER",
                "HIGH",
                "Align pronoun/noun number with verb ('it is', 'obligations are', 'terms are')",
                "Pronoun or plural subject disagrees in number with copula verb.",
            ),
        ]

        for idx, (pattern, category, severity, suggestion, explanation) in enumerate(rules):
            flags = 0 if category == "SUBJECT_VERB_AGREEMENT" else re.IGNORECASE
            for m in re.finditer(pattern, text, flags=flags):
                span = m.group(0)
                # Avoid false positives on 'a user', 'a unit', 'a uniform', 'a unique', 'a universal', 'an hour'
                if category == "ARTICLE_USAGE" and re.search(r"\b(?:a\s+uni|a\s+use|a\s+one|a\s+euro|an\s+hour|an\s+nda|an\s+sla|an\s+msa)\b", span, re.I):
                    continue
                if category == "TENSE_CONSISTENCY" and re.search(r"\b(?:be|have|get|seem)\b", span, re.I):
                    continue
                if category == "TENSE_CONSISTENCY" and span.lower().endswith(("provided", "based", "used", "need", "exceed", "proceed", "agreed")):
                    # 'shall exceed', 'shall proceed', 'shall need' end in -eed! Exclude -eed base verbs!
                    if re.search(r"\b(?:exceed|proceed|succeed|need|feed|seed|heed)\b$", span, re.I):
                        continue
                sent_slice = text[max(0, m.start() - 40):min(len(text), m.end() + 60)].strip()
                grammar_issues.append({
                    "id": f"GR-{len(grammar_issues)+1}",
                    "ruleId": f"EN-{category}-{idx+1}",
                    "category": category,
                    "severity": severity,
                    "spanText": span,
                    "sentence": sent_slice,
                    "suggestion": suggestion,
                    "explanation": explanation,
                    "clauseRef": clause_for_offset(m.start()),
                    "startOffset": m.start(),
                    "endOffset": m.end(),
                    "confidence": 0.91,
                })

    # Sentence-level structural & clarity analysis (multilingual-aware sentence length & legal meaning preservation)
    for c in clauses:
        c_sentences = split_sentences(c["text"], lang)
        for sent in c_sentences:
            words = tokenize_words(sent, lang)
            wc = len(words)
            if wc >= 42:
                # Split long legal sentence cleanly around conjunctive boundaries while preserving terms
                parts = re.split(r";\s+|\s+(?:provided\s+that|and\s+further|subject\s+to\s+the\s+foregoing)\s+", sent, maxsplit=2, flags=re.I)
                if len(parts) > 1:
                    rewrite = ". ".join(p.strip().rstrip(".") for p in parts if p.strip()) + "."
                else:
                    mid = len(words) // 2
                    comma_split = sent.find(",", len(sent) // 3)
                    if comma_split != -1:
                        rewrite = sent[:comma_split].strip() + ". Furthermore, " + sent[comma_split + 1:].strip()
                    else:
                        rewrite = sent
                formations.append({
                    "id": f"SF-{len(formations)+1}",
                    "issueType": "OVERLONG_SENTENCE" if wc < 60 else "EMBEDDED_CLAUSE_OVERLOAD",
                    "originalSentence": sent,
                    "suggestedRewrite": rewrite,
                    "rationale": f"Sentence contains {wc} words across nested conditions. Splitting into discrete obligation sentences improves enforceability without altering legal scope.",
                    "clauseRef": c["clauseId"],
                    "wordCount": wc,
                    "preservesLegalMeaning": True,
                })
            elif lang == "en" and re.search(r"\b(?:is|are|shall\s+be)\s+(?:delivered|paid|performed|inspected|replaced|terminated)\s+by\s+(?:the\s+)?(Supplier|Buyer|Vendor|Provider|Client)\b", sent, re.I):
                m_pass = re.search(r"\b(?:is|are|shall\s+be)\s+([a-z]+)\s+by\s+((?:the\s+)?(?:Supplier|Buyer|Vendor|Provider|Client))\b", sent, re.I)
                if m_pass:
                    verb = m_pass.group(1)
                    actor = m_pass.group(2)
                    formations.append({
                        "id": f"SF-{len(formations)+1}",
                        "issueType": "PASSIVE_VOICE",
                        "originalSentence": sent,
                        "suggestedRewrite": f"Active phrasing option: Begin with '{actor} shall ...' to clarify the obligated party explicitly.",
                        "rationale": "Passive construction obscures obligation ownership; naming the obligated party as grammatical subject increases contractual clarity.",
                        "clauseRef": c["clauseId"],
                        "wordCount": wc,
                        "preservesLegalMeaning": True,
                    })

            if len(formations) >= 25:
                break

    return grammar_issues[:50], formations[:25]
