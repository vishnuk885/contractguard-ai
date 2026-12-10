# ContractGuardAI

**AI-Powered Enterprise Contract Intelligence, 15-Language Legal NLP, Multi-Model Verification & Governance Platform.**

> Full interactive HTML architecture study guide available locally at [`docs/project-architecture-guide.html`](docs/project-architecture-guide.html).

![Build](https://img.shields.io/badge/Frontend_Build-Vite_8_%2B_React_19-C2A15F?style=flat-square)
![Languages](https://img.shields.io/badge/Languages-15_UI_%2B_Document_Locales-6FB88C?style=flat-square)
![RBAC](https://img.shields.io/badge/RBAC-6_Canonical_Roles_%2B_SoD-D9A94E?style=flat-square)
![Billing](https://img.shields.io/badge/Billing-Razorpay_INR_%2B_HMAC--SHA256-C2A15F?style=flat-square)
![Containers](https://img.shields.io/badge/Containers-Docker_%2B_Compose_Ready-8E938D?style=flat-square)

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Project Highlights](#2-project-highlights)
3. [Feature Overview](#3-feature-overview)
4. [Technology Stack](#4-technology-stack)
5. [Complete System Architecture](#5-complete-system-architecture)
6. [Complete Project Folder Structure](#6-complete-project-folder-structure)
7. [Installation Prerequisites](#7-installation-prerequisites)
8. [Local Installation and Setup](#8-local-installation-and-setup)
9. [Docker Setup](#9-docker-setup)
10. [Environment Variables](#10-environment-variables)
11. [Authentication and RBAC](#11-authentication-and-rbac)
12. [Contract Upload Workflow](#12-contract-upload-workflow)
13. [15-Language Document Intelligence](#13-15-language-document-intelligence)
14. [Application Localization](#14-application-localization)
15. [NLP and Contract Analysis](#15-nlp-and-contract-analysis)
16. [AI Assistant and RAG](#16-ai-assistant-and-rag)
17. [Multi-Model Architecture](#17-multi-model-architecture)
18. [Review and Approval Workflow](#18-review-and-approval-workflow)
19. [Subscription and Payments](#19-subscription-and-payments)
20. [Security Architecture](#20-security-architecture)
21. [Database Architecture](#21-database-architecture)
22. [Testing Architecture](#22-testing-architecture)
23. [CI/CD and YAML](#23-cicd-and-yaml)
24. [Scalability and Reliability](#24-scalability-and-reliability)
25. [Deployment Guide](#25-deployment-guide)
26. [Troubleshooting](#26-troubleshooting)
27. [Maintenance](#27-maintenance)
28. [Contribution Guidelines](#28-contribution-guidelines)
29. [License](#29-license)
30. [Known Limitations](#30-known-limitations)

---

## 1. Project Overview

| Dimension | Description |
|---|---|
| **Project Name** | ContractGuardAI |
| **Purpose** | End-to-end AI contract analysis, clause/obligation extraction, risk evidence verification, multilingual document intelligence, human Separation-of-Duties governance, and portfolio RAG Q&A. |
| **Problem Statement** | Sending raw legal agreements directly into single-LLM chat prompts produces fabricated quotes, misses cross-clause contradictions, lacks multi-language legal nuance, exposes tenant boundaries, and provides zero review auditability. |
| **Solution** | Combines structural PDF/DOCX/TXT ingestion, 15-language contextual NLP, deterministic contradiction/placeholder screening, complexity-based AI model routing, independent verifier auditing, verbatim quote validation, and backend-enforced RBAC + Razorpay INR billing. |
| **Target Users** | Legal Counsel, Contract Managers, Procurement & Compliance Reviewers, Legal Analysts, and Organization Administrators. |
| **Main Objectives** | Ground every risk in exact contract quotes, decouple UI/Document/AI languages, prevent cross-tenant leakage, and disclose provider/language capabilities honestly. |

---

## 2. Project Highlights

| Capability | Status | Details |
|---|---|---|
| Dark Graphite & Champagne-Gold UI (`#171918` / `#1F2221` / `#C2A15F`) | **Verified** | Complete 19-page React SPA using IBM Plex Sans & IBM Plex Mono typography without external SVG logo dependencies. |
| 15-Language Application Interface + Arabic RTL | **Verified** | 1,659 leaf keys synchronized with 100% key parity across `en, es, fr, de, ar, zh, ja, hi, te, ta, kn, ml, bn, mr, pa`. |
| 15-Language Document Intelligence & Cross-Lingual RAG | **Verified** | Automatic primary + mixed-segment detection, manual 15-language override (`PATCH /api/contracts/:id/language`), and cross-language search (`POST /api/contracts/:id/semantic-search`). |
| Multi-Model Routing, Failover & Independent Verification | **Verified (Gateway)** / **Blocked (External Live Calls without Keys)** | Complexity pre-routing selects Groq/Gemini primaries + OpenRouter verifier; reports explicit unavailability when cloud API keys are unset. |
| 6-Role RBAC & Separation-of-Duties Review Workflow | **Verified** | Backend middleware blocks unauthorized mutations; uploaders cannot self-approve findings on their own contracts. |
| Razorpay INR Subscriptions & Webhooks | **Verified (Unit/HMAC)** / **Blocked (Live Razorpay Calls without Keys)** | Starter Free (`₹0`), Pro Monthly (`₹1,499`), Enterprise Annual (`₹14,390`) with HMAC-SHA256 signature + webhook verification. |
| Docker & CI/CD Infrastructure | **Implemented (Docker Daemon Build Unexecuted in Preview Sandbox)** | Multi-stage non-root Dockerfiles, Compose profiles (`dev`/`prod`), Dependabot, and GitHub Actions CI. |

---

## 3. Feature Overview

- **Authentication & Sessions:** Registration, login, JWT Bearer + `HttpOnly` cookie session tracking, active session revocation, login audit history, password change, and forgot/reset password tokens.
- **Role-Based Access Control (RBAC) & Dedicated Portals:** Exactly 3 master application roles (`STANDARD_USER`, `LEGAL_REVIEWER`, `ORGANIZATION_ADMIN`) with dedicated login portals (`/login/user`, `/login/reviewer`, `/login/admin`), role mismatch rejection, role-tailored dashboards (`/user/dashboard`, `/reviewer/dashboard`, `/admin/dashboard`), and 34 granular backend permissions (`shared/rbac.ts`).
- **Contracts Management:** PDF (`pdf-parse`), DOCX (`mammoth`), DOC fallback, and UTF-8 TXT upload + pasted text ingestion; SHA-256 deduplication checks, tagging, archival/restoration, version tracking, and clause/risk diff comparison (`POST /api/contracts/compare`).
- **NLP & 15-Language Intelligence:** Language/script auto-detection, manual language override, 16-category clause classification, 13-type NER with reviewer verification, obligations/rights/contradictions/ambiguities, spelling/grammar diagnostics, readability scores, and drafting defect checks.
- **Multilingual UI & RTL:** Instant locale switching persisted across refreshes, login/logout, and routes, plus full `dir="rtl"` Arabic layout support and locale-aware dates/numbers/currency (`Intl`).
- **AI Assistant & RAG:** Per-contract or multi-contract scoped Q&A using `gemini-embedding-2` (or deterministic Unicode n-gram + 12-topic cross-lingual concept bridge fallback), strict owner isolation, verbatim source citations, conversation history persistence, and workspace **"Ask AI Assistant"** deep links from individual clauses.
- **Multi-Model Orchestration & Verification:** Pre-routing complexity scoring (`LOW` / `MEDIUM` / `HIGH`), 4 routing policies (`balanced`, `accuracy_optimized`, `cost_optimized`, `privacy_optimized`), SSE streaming progress (`AnalysisStreamBus`), schema-repair retries, independent second-model verification, and adjudication.
- **Review & Approvals Governance:** Finding assignment/reassignment, approve, reject, modify, override severity, request evidence, escalate, mandatory justification, duplicate decision prevention, and Separation of Duties.
- **Reports, Usage, Billing & Audit Logs:** Branded exportable reports (`PDF`, `DOCX`, `Markdown`, `CSV`, `JSON`), token/cost attribution in USD & INR, Razorpay checkout/webhooks/invoices, and immutable audit trail filtering.

---

## 4. Technology Stack

| Layer | Technologies | Source |
|---|---|---|
| **Frontend** | React 19, TypeScript 7, Vite 8, Tailwind CSS v4, TanStack Query 5, React Router 7, i18next, React-i18next, Lucide Icons, Motion, Recharts, Zod | `package.json`, `frontend/` |
| **Backend Runtime** | Node.js 22, Express 4, Multer 2, Helmet 8, CORS, Express Rate Limit 8, JSON Web Token 9, bcryptjs 3 | `server.ts`, `backend/` |
| **Document Processing & Export** | `pdf-parse`, `mammoth`, `pdfkit`, `docx`, Node `crypto` (SHA-256) | `backend/src/analysis/DocumentProcessor.ts`, `ReportGenerator.ts` |
| **Database** | MongoDB 7 via Mongoose 9 (`mongodb` mode) + Atomic Local JSON Fallback Store (`.data/contractguard-db.json`) | `backend/src/db/store.ts`, `backend/src/models/mongooseModels.ts` |
| **AI Providers & SDKs** | `@google/genai` (Google Gemini), Groq REST API, OpenRouter REST API, Ollama Local REST API | `backend/src/ai/` |
| **NLP Microservice (Optional)** | Python 3.11, FastAPI, Uvicorn, Pydantic v2, `langdetect`, `rapidfuzz` | `nlp-service/` |
| **Payments** | Razorpay Orders & Webhooks REST + `crypto.timingSafeEqual` HMAC-SHA256 | `backend/src/services/razorpayBillingService.ts` |
| **Testing** | Vitest 5, Supertest 7, Pytest 8 | `tests/`, `nlp-service/tests/` |
| **Containers & CI/CD** | Docker multi-stage builds, Docker Compose (`dev` / `prod`), GitHub Actions, Dependabot | `Dockerfile`, `docker-compose*.yml`, `.github/` |

---

## 5. Complete System Architecture

```mermaid
flowchart LR
    U[Browser SPA<br/>React 19 + i18next 15 Locales + RTL] -->|HTTPS / REST + SSE + X-Request-Id| G[Express 4 API Server<br/>Helmet · CORS · RateLimit · NoSQL Sanitizer]
    G --> A[Auth & 6-Role RBAC<br/>JWT / HttpOnly Cookie + BusinessRuleEngine]
    A --> D[Document Ingestion<br/>PDF / DOCX / TXT + SHA-256]
    D --> N{NLP Engine}
    N -->|Primary when running| PY[Python FastAPI NLP :8001<br/>langdetect + rapidfuzz]
    N -->|Automatic Fallback| TS[Hybrid TS Legal NLP Engine<br/>15-Script + 12 Cross-Lingual Concepts]
    A --> R[Cross-Lingual RAG Service<br/>Owner-Isolated Indexed Chunks]
    A --> O[DAG Orchestration Engine<br/>PreRouting + SSE Stream]
    O --> GW[AI Gateway<br/>Concurrency · Retries · Circuit Breaker]
    GW --> P1[Gemini]
    GW --> P2[Groq]
    GW --> P3[OpenRouter Verifier]
    GW --> P4[Ollama Local]
    O --> V[Evidence Verifier & Deterministic Risk Scorer]
    A --> REV[Review & Approvals SoD + Audit Log]
    A --> PAY[Razorpay INR Orders & HMAC Webhooks]
    A --> DB[(PersistenceStore<br/>MongoDB 7 / Local JSON + uploads/)]
```

---

## 6. Complete Project Folder Structure

<details>
<summary>Click to expand full annotated directory layout</summary>

```text
ContractGuardAI/
├── server.ts                        # Unified Express + Vite/dist HTTP entrypoint & SIGTERM/SIGINT graceful shutdown
├── index.html                       # HTML entry loading IBM Plex Sans / Mono & dark theme init
├── package.json                     # NPM scripts (dev, build, lint, test, start) & dependencies
├── metadata.json                    # App identity & capabilities metadata
├── vite.config.ts                   # Vite 8 build configuration
├── vitest.config.ts                 # Vitest runner configuration (tests/, frontend/, backend/)
├── .env.example                     # Non-secret environment template
├── .dockerignore                    # Docker build context exclusions
├── Dockerfile                       # Multi-stage non-root Node 22 production image
├── docker-compose.yml               # Base Compose orchestration (mongodb, nlp-service, app)
├── docker-compose.dev.yml           # Local development Compose override with source mounts
├── docker-compose.prod.yml          # Production Compose override with restart, memory, and log limits
├── .github/
│   ├── dependabot.yml               # Weekly npm/pip/actions & monthly docker dependency updates
│   └── workflows/ci.yml             # Lint, Vitest, Vite build, Pytest, Compose & Docker validation
├── frontend/
│   ├── public/                      # Static PWA/font fallback assets
│   └── src/
│       ├── App.tsx                  # Router, Theme/Auth/Language providers & page shell
│       ├── index.css                # Tailwind v4 + authoritative dark palette & accent variables
│       ├── components/              # Layout, DocumentViewer, CommandPalette, WorkflowVisualDAG, AssistantPanel
│       ├── i18n/                    # i18next config + en.ts, intl_west.ts, intl_indic.ts (15 locales)
│       ├── pages/                   # 19 route pages (Auth, Dashboard, Contracts, Upload, Workspace, Reviews, Billing, etc.)
│       ├── services/                # Axios API client & typed endpoint wrappers
│       └── utils/                   # Locale-aware date, number, INR/USD formatters
├── backend/
│   └── src/
│       ├── app.ts                   # Express middleware, Helmet, CORS, X-Request-Id, redacted request logs
│       ├── standalone.ts            # Standalone backend API launcher (:8000)
│       ├── config/env.ts            # Zod environment parser & ephemeral JWT fallback
│       ├── db/store.ts              # Dual-mode PersistenceStore (MongoDB / .data/contractguard-db.json) & close()
│       ├── models/mongooseModels.ts # 31 Mongoose schemas & indexes
│       ├── security/authMiddleware.ts # JWT/cookie verification, RBAC guards, NoSQL injection sanitizer
│       ├── business-rules/BusinessRuleEngine.ts # Access isolation, review SoD, monthly AI budget enforcement
│       ├── analysis/                # DocumentProcessor.ts, EvidenceVerifier.ts, RiskScorer.ts
│       ├── ai/                      # AIGateway, ModelRegistry, PreRoutingEngine, ModelRouter, OrchestrationEngine, VerificationEngine, PromptRegistry
│       ├── routes/                  # apiRouter.ts & adminAndAccountRouter.ts
│       ├── services/                # legalNlpEngine, crossLingualConcepts, ragAssistantService, razorpayBillingService, translationService, ReportGenerator, auditService
│       └── utils/logger.ts          # Structured logger with secret/key recursive redaction
├── nlp-service/
│   ├── Dockerfile                   # Non-root Python 3.11 FastAPI container
│   ├── requirements.txt             # FastAPI, Uvicorn, Pydantic, rapidfuzz, langdetect, httpx, pytest
│   ├── app/                         # Python NLP analyzers (language_engine, ner_clauses_semantic, readability, spelling_grammar)
│   └── tests/                       # Python pytest suites
├── shared/
│   ├── types.ts                     # End-to-end TypeScript domain DTOs
│   ├── schemas.ts                   # Zod input/output validation schemas
│   ├── rbac.ts                      # 6 roles & 34 permission mappings
│   ├── billing.ts                   # INR subscription plan definitions & limits
│   ├── languages.ts                 # 15 supported languages & honest capability disclosures
│   └── legalDocumentTypes.ts        # Normalized contract category taxonomy
├── scripts/                         # setup.js, check-environment.js, seed-database.js, backup-database.js, cleanup-uploads.js
├── docs/                            # Supporting technical docs, BACKUP_AND_RECOVERY.md, TESTING.md, project-architecture-guide.html
└── tests/                           # Vitest backend (11 files), frontend (ui.test.ts), integration (architecture.test.ts)
```

</details>

---

## 7. Installation Prerequisites

- **Node.js:** `>= 20.x` (tested on Node `22.x`) and `npm`
- **Python (optional microservice):** `Python 3.11+` with `pip` / `venv` (only needed if running `nlp-service` outside Node's built-in TS NLP fallback)
- **Database (optional):** MongoDB `7.x` or MongoDB Atlas URI (if omitted, ContractGuardAI persists automatically to `.data/contractguard-db.json`)
- **Containers (optional):** Docker `24+` and Docker Compose v2

---

## 8. Local Installation and Setup

<details open>
<summary>Step-by-step commands using actual repository scripts</summary>

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables (edit .env with your API keys)
cp .env.example .env

# 3. Verify environment readiness
node scripts/check-environment.js

# 4. Seed initial sample accounts/models if starting fresh (optional)
npm run seed

# 5. Start full-stack server (Express API + Vite SPA on http://localhost:3000)
npm run dev
```

Optional standalone processes:
```bash
# TypeScript type validation & Vitest suite
npm run lint
npm test

# Production build & start
npm run build
npm run start

# Optional Python NLP microservice on port 8001
python3 -m venv nlp-service/.venv
nlp-service/.venv/bin/pip install -r nlp-service/requirements.txt
nlp-service/.venv/bin/uvicorn app.main:app --app-dir nlp-service --host 127.0.0.1 --port 8001
```

</details>

---

## 9. Docker Setup

<details>
<summary>Container architecture, Compose commands, persistence, and health checks</summary>

ContractGuardAI defines three containerized services in `docker-compose.yml`:
1. `app` — Multi-stage non-root Node 22 server (`Dockerfile`, UID `node`, port `3000`) serving both `/dist` and `/api/*`.
2. `mongodb` — Official `mongo:7` database (`27017`) with `mongosh` ping healthcheck and `mongodb_data` named volume.
3. `nlp-service` — Non-root Python 3.11 FastAPI container (`nlp-service/Dockerfile`, UID `nlpuser`, port `8001`).

```bash
# Prepare env file
cp .env.example .env

# Production-like Compose stack
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d

# Development Compose stack with live source volume mounts
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build

# Check container health and logs
docker compose ps
docker compose logs -f app

# Graceful shutdown (preserves mongodb_data, app_uploads, app_data volumes)
docker compose down
```

</details>

---

## 10. Environment Variables

<details>
<summary>Complete <code>.env.example</code> reference (server-only vs client-safe)</summary>

| Variable | Purpose | Required | Scope | Default / Notes |
|---|---|---|---|---|
| `NODE_ENV` | Runtime mode (`development`/`production`/`test`) | No | Server | `development` |
| `PORT` | Unified HTTP port | No | Server | `3000` |
| `MONGODB_URI` | MongoDB connection string | No | Server-only | Empty → uses `.data/contractguard-db.json` |
| `JWT_SECRET` | HMAC secret for auth tokens (16+ chars recommended) | Recommended | Server-only | Ephemeral random hex at boot if unset |
| `JWT_EXPIRES_IN` | JWT TTL | No | Server | `1d` |
| `CORS_ORIGIN` | Comma-separated allowed browser origins | No | Server | Empty → reflects dev/same-origin |
| `APP_URL` | Canonical deployed origin URL | No | Server | Empty |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Google Gemini API credentials & primary/high-complexity model | Optional (needed for live Gemini & `gemini-embedding-2`) | Server-only | `gemini-4-hydrogen` |
| `GROQ_API_KEY` / `GROQ_MODEL` | Groq Cloud credentials & fast low-complexity model | Optional | Server-only | `openai/gpt-oss-120b` |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | Independent verifier model credentials | Optional | Server-only | `openai/gpt-4o-mini` |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | Self-hosted privacy-optimized local LLM URL | Optional | Server-only | `llama3.1:8b` |
| `DEFAULT_ROUTING_MODE` / `AI_DEFAULT_MODE` | `AUTO`/`MANUAL` selection mode | No | Server | `AUTO` / `auto` |
| `AI_ROUTING_POLICY` | `balanced`, `accuracy_optimized`, `cost_optimized`, `privacy_optimized` | No | Server | `balanced` |
| `AI_FALLBACK_ENABLED` | Enable mutual Groq ↔ Gemini failover | No | Server | `true` (`false` in test env) |
| `COMPLEXITY_LOW_MAX` | Score threshold routing `LOW` vs `HIGH` complexity | No | Server | `35` |
| `AI_MAX_RETRIES` / `AI_TIMEOUT_MS` / `MAX_LLM_CONCURRENCY` | Gateway retry, timeout, and concurrency controls | No | Server | `2` / `60000` / `3` |
| `DEFAULT_MONTHLY_AI_BUDGET` | Default per-user soft USD AI budget threshold | No | Server | `50` |
| `UPLOAD_MAX_SIZE_MB` / `UPLOAD_DIR` | Max upload size and disk directory | No | Server | `20` / `uploads` |
| `NLP_SERVICE_URL` | FastAPI NLP microservice endpoint | No | Server-only | `http://127.0.0.1:8001` |
| `EMBEDDING_MODEL` | RAG embedding model ID | No | Server | `gemini-embedding-2` |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` | Razorpay checkout & HMAC webhook verification | Optional (needed for paid checkout) | `KEY_ID` public / Secrets server-only | Empty |
| `VITE_API_URL` | Frontend Axios base URL | No | Client-safe | `/api` |

</details>

---

## 11. Authentication and RBAC

- **Authentication:** `bcryptjs` password hashing (`10` salt rounds), JWT tokens (`signAuthToken`), `HttpOnly` SameSite cookies (`cg_session`), revocable session records (`userSessions`), login audit history, and strict auth rate limiting (`authLimiter`).
- **Role-Permission Matrix (`shared/rbac.ts`):**

| Canonical Role | Contracts | NLP & Translation | Assistant | Reviews & SoD | Billing & Usage | Admin & Audit |
|---|---|---|---|---|---|---|
| `SUPER_ADMIN` | Read All / Upload / Edit / Delete | Full + Verify Entities | Yes | Decide / Approve Critical / Assign | Manage + Org Usage | Full Users, Roles, Orgs, All Audit |
| `ORG_ADMIN` | Read Org / Upload / Edit / Delete | Full + Verify Entities | Yes | Decide / Approve Critical / Assign | Manage + Org Usage | Org Users & Roles (except Super Admin), Org Audit |
| `MANAGER_REVIEWER` | Read Org / Upload / Edit / Delete | Full + Verify Entities | Yes | Decide / Approve Critical / Assign | Read Billing + Own Usage | Org Audit Read |
| `ANALYST` | Read Org / Upload / Edit | Full + Verify Entities | Yes | Read / Request Evidence Only | Manage + Own Usage | Own Audit Read |
| `STANDARD_USER` | Own Only / Upload / Edit / Delete | Full + Verify Entities | Yes | Assign / Request Evidence Only | Manage + Own Usage | Own Audit Read |
| `READ_ONLY_REVIEWER` | Read Org (No Upload/Delete) | No Mutating Actions | No | Read-Only | Read Billing + Own Usage | Own Audit Read |

> **Separation of Duties:** `BusinessRuleEngine.canReviewFinding` prevents any user from approving findings on contracts they uploaded themselves.

---

## 12. Contract Upload Workflow

```mermaid
sequenceDiagram
    actor User
    participant UI as UploadPage / Workspace
    participant API as Express /api/documents/upload
    participant Ent as entitlementService
    participant Proc as DocumentProcessor
    participant NLP as nlpBridgeService (Py/TS)
    participant RAG as ragAssistantService
    participant DB as PersistenceStore

    User->>UI: Select PDF / DOCX / TXT file (or paste text)
    UI->>API: POST multipart upload (Bearer / Cookie)
    API->>Ent: Check monthly upload & MB quota
    API->>Proc: Validate extension, MIME & magic bytes + SHA-256
    Proc-->>API: Extracted text, page offsets & chunks
    API->>NLP: Detect language, mixed segments, NER & 16-cat clauses
    API->>RAG: Chunk & embed text (Gemini / Unicode n-gram)
    API->>DB: Save Document, ContractVersion, NLPAnalysis & IndexedChunks
    API-->>UI: 201 Created (contract + language + NLP metadata)
```

---

## 13. 15-Language Document Intelligence

ContractGuardAI separates **UI Language**, **Contract Source Language**, and **AI Analysis/Assistant Output Language** so legal evidence (`sourceQuote`) always stays verbatim in the source agreement's script while summaries can match the user's chosen reading language.

| Code | Language | Script | Direction | Auto-Detection & Mixed Breakdown | Cross-Lingual Concept Search | Readability & NLP Scope Disclosures (`shared/languages.ts`) |
|---|---|---|---|---|---|---|
| `en` | English | Latin | LTR | Tested (`multilingual15.test.ts`) | Tested | Native Flesch-Kincaid Grade + English typo & SV-agreement grammar rules |
| `es` | Spanish | Latin | LTR | Tested | Verified | Structural sentence-length readability + Unicode/repeated-word checks |
| `fr` | French | Latin | LTR | Tested | Verified | Structural sentence-length readability + Unicode/repeated-word checks |
| `de` | German | Latin | LTR | Tested | Tested (`Haftungsbegrenzung` ↔ `"limitation of liability"`) | Structural sentence-length readability + cross-lingual legal concepts |
| `ar` | Arabic | Arabic | **RTL** | Tested (`rtl` direction) | Tested | Structural readability + full RTL Workspace & UI rendering |
| `zh` | Chinese | Hanzi | LTR | Tested | Verified | Character/clause density metrics + CJK bigram similarity |
| `ja` | Japanese | Kana/Kanji | LTR | Tested | Verified | Character/clause density metrics + CJK bigram similarity |
| `hi` | Hindi | Devanagari | LTR | Tested | Verified | Structural script metrics + Devanagari legal terms |
| `te` | Telugu | Telugu | LTR | Tested | Tested | Structural script metrics + Telugu legal/modality patterns |
| `ta` | Tamil | Tamil | LTR | Tested | Verified | Structural script metrics + Tamil legal/modality patterns |
| `kn` | Kannada | Kannada | LTR | Tested | Verified | Structural script metrics + Kannada legal/modality patterns |
| `ml` | Malayalam | Malayalam | LTR | Tested | Verified | Structural script metrics + Malayalam legal/modality patterns |
| `bn` | Bengali | Bengali | LTR | Tested | Verified | Structural script metrics + Bengali legal/modality patterns |
| `mr` | Marathi | Devanagari | LTR | Tested | Verified | Marathi-vs-Hindi lexical disambiguation + structural metrics |
| `pa` | Punjabi | Gurmukhi | LTR | Tested | Verified | Structural script metrics + Gurmukhi legal/modality patterns |

- Manual language override endpoint: `PATCH /api/contracts/:id/language` (updates `primaryLanguage` & refreshes NLP).
- Cross-language semantic search endpoint: `POST /api/contracts/:id/semantic-search` (accessible right inside Workspace Document Viewer).

---

## 14. Application Localization

- **Dictionaries:** `frontend/src/i18n/locales/en.ts` (English baseline, `1,659` leaf keys), `intl_west.ts` (`es, fr, de, ar, zh, ja`), and `intl_indic.ts` (`hi, te, ta, kn, ml, bn, mr, pa`).
- **Validation:** `tests/frontend/ui.test.ts` recursively enforces strict 100% key parity and non-empty strings across all 15 locales on every CI run.
- **RTL & Formatting:** Setting Arabic switches `<html dir="rtl" lang="ar">`, reverses drawer/dropdown anchoring (`SlideOverDrawer`, `LanguageSwitcher`), and formats numbers/dates/INR/USD via `Intl` helpers in `frontend/src/utils/formatters.ts`.

---

## 15. NLP and Contract Analysis

1. **Structural Processing (`DocumentProcessor.ts`):** Parses PDF, DOCX, TXT; preserves page numbers & offsets; screens incomplete draft artifacts (`[TBD]`, `____`, `<<...>>`, cutoffs); flags deterministic numeric/date contradictions across clauses.
2. **Contextual NLP (`legalNlpEngine.ts` + `nlp-service/`):** Segments legal sentences protecting abbreviations (`Inc.`, `Sec.`, decimals), classifies across 16 clause categories, identifies modalities (`obligation`, `prohibition`, `permission`), extracts 13 entity types (Parties, Dates, Monetary Amounts in 15+ currencies/symbols, Durations in all 15 scripts, Legal Refs), and stores reviewer entity verifications.
3. **Evidence Verification & Scoring (`EvidenceVerifier.ts` + `RiskScorer.ts`):** Verifies AI-quoted excerpts verbatim against the raw contract text before calculating deterministic severity risk scores.

---

## 16. AI Assistant and RAG

- **User/Org Access Isolation:** `retrieveRelevantChunks()` loads only `documents` owned by `req.user.id` within the requested contract scope before reading `indexedChunks`.
- **Hybrid Semantic Retrieval:** Uses `gemini-embedding-2` when `GEMINI_API_KEY` is configured or deterministic Unicode n-gram vectors + `CROSS_LINGUAL_CONCEPTS` (12 core legal topics across all 15 scripts) when offline.
- **Grounded Answers & Follow-Ups:** Wraps retrieved contract passages inside `<UNTRUSTED_CONTRACT_DOCUMENT>`, enforces verbatim quotes in source script, answers in `assistantResponseLanguage`, returns localized missing-evidence notices (`buildLocalizedMissingEvidenceMessage`) instead of guessing, and provides localized follow-up suggestions (`buildLocalizedFollowUpSuggestions`).
- **Workspace Trigger:** Clicking **"Ask AI Assistant"** on any clause in `AnalysisWorkspacePage` opens the assistant pre-loaded with that clause's citation context.

---

## 17. Multi-Model Architecture

```mermaid
flowchart TD
    IN[Contract Text] --> PRE[PreRoutingEngine<br/>Complexity Score 0-100]
    PRE -->|Score <= COMPLEXITY_LOW_MAX| LOW[Low Complexity<br/>Primary: Groq]
    PRE -->|Score > COMPLEXITY_LOW_MAX| HIGH[High Complexity<br/>Primary: Gemini]
    LOW --> GW[AIGateway Execution + Retries]
    HIGH --> GW
    GW -->|Provider Error + AI_FALLBACK_ENABLED| FB[Mutual Failover<br/>Groq <-> Gemini]
    GW --> VER[Independent Verifier<br/>OpenRouter]
    VER -->|Disagreement / High Risk| ADJ[Adjudicator or Human Review Queue]
```

- **Honest Registry:** Tracks `configured`, `reachable`, `rateLimited`, `requestedModel`, `actualModel`, `fallbackModel`, latency, token count, and cost per call (`aiExecutions` & `usage` tables).

---

## 18. Review and Approval Workflow

```mermaid
stateDiagram-v2
    [*] --> PENDING_REVIEW: High/Critical or Verifier Disagreement
    PENDING_REVIEW --> UNDER_REVIEW: Assign / Claim Reviewer
    UNDER_REVIEW --> REQUESTED_EVIDENCE: Request Evidence
    REQUESTED_EVIDENCE --> UNDER_REVIEW: Evidence Attached
    UNDER_REVIEW --> APPROVED: Approve (Non-Uploader SoD)
    UNDER_REVIEW --> MODIFIED: Modify Explanation / Severity
    UNDER_REVIEW --> OVERRIDDEN: Override AI Finding (Human Confirmed)
    UNDER_REVIEW --> REJECTED: Reject Finding
    UNDER_REVIEW --> ESCALATED: Escalate to Senior Reviewer
```

- Every disposition validates RBAC + Separation of Duties, persists previous/new states + mandatory justification + reviewer identity to `reviews`, prevents duplicate identical decisions, and records immutable `auditLogs`.

---

## 19. Subscription and Payments

| Plan Code | Name | Monthly/Annual Price (INR) | Uploads / Mo | Analyses / Mo | Assistant Msgs / Mo | Advanced Exports & Multi-Contract RAG |
|---|---|---|---|---|---|---|
| `FREE` | Starter Free | `₹0` | 15 (≤ 5 MB) | 20 | 35 | Single-contract Assistant only |
| `MONTHLY` | Pro Monthly | `₹1,499` / mo | 150 (≤ 25 MB) | 250 | 500 | Full 15-lang translation, exports, model comparison |
| `YEARLY` | Enterprise Annual | `₹14,390` / yr (20% off) | 1,000 (≤ 50 MB) | 2,000 | 5,000 | Priority quotas + all exports & comparison |

- **Razorpay Flow:** Server calls Razorpay Orders API (`POST /api/billing/orders`), persists `CREATED` payment, verifies client callback (`verifyRazorpayPaymentSignature` using `crypto.timingSafeEqual`), processes signed webhooks (`POST /api/billing/webhooks/razorpay`) idempotently, generates GST tax invoices (`renderInvoiceReceiptHtml`), and downgrades/cancels cleanly without deleting existing user contracts or analyses.

---

## 20. Security Architecture

- **Input & Injection Defense:** Zod schema validation across endpoints, recursive `noSqlSanitizer` stripping `$` / `.` / `__proto__` / `constructor`, `<UNTRUSTED_CONTRACT_DATA>` & `<UNTRUSTED_CONTRACT_DOCUMENT>` LLM boundaries.
- **HTTP & Transport Security:** `helmet`, strict origin-aware CORS + CSRF origin check on cookie mutations, `express-rate-limit`, `X-Request-Id` correlation headers, redacted structured logging (`sanitizeLogMeta` & `SECRET_PATTERNS` masking tokens/keys/passwords/signatures).
- **Document & Billing Security:** Extension/MIME/magic-signature file validation, UUID disk filenames, Razorpay constant-time HMAC verification, secret isolation (`.env` excluded via `.gitignore` / `.dockerignore`).

---

## 21. Database Architecture

- **31 Domain Collections (`backend/src/models/mongooseModels.ts` & `store.ts`):**
  `users`, `organizations`, `documents`, `contractVersions`, `analyses`, `nlpAnalyses`, `translations`, `conversations`, `chatMessages`, `indexedChunks`, `userSessions`, `loginHistory`, `notifications`, `workflows`, `executions`, `verifications`, `disagreements`, `reviews`, `reports`, `usage`, `auditLogs`, `evaluationRuns`, `modelComparisons`, `promptVersions`, `cacheEntries`, `routingDecisions`, `pricingConfigs`, `subscriptions`, `payments`, `invoices`, `webhookEvents`.
- **Dual-Mode Engine:** Uses Mongoose (`MONGODB_URI`) in clustered/cloud deployments with automatic fallback + startup backfill (`backfillExistingRecords()`) to `.data/contractguard-db.json` for zero-config local execution.
- **Backup & Recovery:** See [`docs/BACKUP_AND_RECOVERY.md`](docs/BACKUP_AND_RECOVERY.md).

---

## 22. Testing Architecture

Full test inventory documented in [`docs/TESTING.md`](docs/TESTING.md):

```bash
npm test              # Runs all 13 Vitest suites (backend, RBAC, billing, orchestration, 15-lang NLP/RAG, UI 15-locale parity)
npm run test:backend  # Backend suites only
npm run test:frontend # Schema, RBAC & 15-locale i18n parity suite
npm run lint          # TypeScript compiler validation (tsc --noEmit)
npm run build         # Production Vite bundle build
```

---

## 23. CI/CD and YAML

- **CI Pipeline (`.github/workflows/ci.yml`):**
  1. `typecheck-test-build`: `npm ci`, `npm run lint`, `npm test`, `npm run build`, `npm audit --audit-level=high --omit=dev`.
  2. `python-nlp-service`: installs Python 3.11 + `requirements.txt`, executes `pytest` in `nlp-service/`.
  3. `docker-compose-validate`: validates `docker compose -f docker-compose.yml -f docker-compose.prod.yml config -q` and builds both Dockerfiles.
- **Dependency Automation (`.github/dependabot.yml`):** Tracks `npm`, `pip` (`/nlp-service`), `github-actions`, and `docker` updates.

---

## 24. Scalability and Reliability

- **Probes:** `GET /api/health` (full status), `GET /api/health/live` (liveness), `GET /api/health/ready` (DB & provider readiness), `GET /api/ready` (legacy readiness alias).
- **Correlation & Logging:** `X-Request-Id` trace header propagation on every request/response + duration logging without leaking request bodies or auth secrets.
- **Graceful Shutdown (`server.ts`):** Handles `SIGTERM`/`SIGINT` with a 10s safety timeout, draining active HTTP connections, closing Vite middleware, flushing JSON persistence (`flushSync()`), and disconnecting Mongoose (`db.close()`).
- **Concurrency & Streaming:** Async orchestration mode + `AnalysisStreamBus` SSE token updates + configurable `MAX_LLM_CONCURRENCY` & retry backoff.

---

## 25. Deployment Guide

```mermaid
flowchart LR
    Code[Push to main] --> CI[GitHub Actions CI<br/>lint + test + build + docker check]
    CI -->|Option A: Node Runtime| Node[npm ci && npm run build && npm run start<br/>Port 3000 + External MongoDB Atlas]
    CI -->|Option B: Containers| Compose[docker compose -f docker-compose.yml<br/>-f docker-compose.prod.yml up -d]
```

- Compatible with single-container PaaS/Cloud Run environments (`PORT=3000`, `npm run build && npm run start`) as well as multi-container Docker hosts (`docker-compose.prod.yml`).

---

## 26. Troubleshooting

<details>
<summary>Common issues & verified fixes</summary>

| Issue | Likely Cause | Resolution |
|---|---|---|
| Analysis returns `AI_ANALYSIS_UNAVAILABLE` | No `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or healthy `OLLAMA_BASE_URL` | Add valid provider API keys in `.env` or deployment secret manager and restart server. |
| Razorpay checkout returns `503 BILLING_NOT_CONFIGURED` | Missing `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Configure Razorpay Test/Live API keys in `.env` (server-side). |
| `Python NLP virtualenv not found` info log | Optional `nlp-service` not running on `:8001` | Normal when offline — TypeScript hybrid NLP fallback handles requests automatically; start `uvicorn` if Python NLP is desired. |
| MongoDB shows `NOT_CONFIGURED` / `CONNECTION_ERROR` | `MONGODB_URI` omitted or unreachable | Verify `MONGODB_URI` or rely on local `.data/contractguard-db.json` fallback mode. |
| RTL alignment looks left-aligned | Cache holding older browser bundle or non-Arabic locale active | Switch language selector to `العربية (ar)` and verify `<html dir="rtl" lang="ar">`. |

</details>

---

## 27. Maintenance

- **Backups:** Run `node scripts/backup-database.js` (or `mongodump`) before schema/code upgrades (see [`docs/BACKUP_AND_RECOVERY.md`](docs/BACKUP_AND_RECOVERY.md)).
- **Cleanup:** `node scripts/cleanup-uploads.js` removes orphaned temporary files safely.
- **Secret Rotation:** Rotate `JWT_SECRET`, Razorpay keys, and AI API keys cleanly through environment secrets without altering persisted user/contract records.

---

## 28. Contribution Guidelines

1. Never commit `.env` secrets, private keys, or database dumps.
2. Any UI key added to `frontend/src/i18n/locales/en.ts` must be added to all 14 sibling locales (`intl_west.ts` & `intl_indic.ts`) and pass `npm run test:frontend`.
3. Every backend endpoint must enforce `requireAuth`, `requirePermission` / `BusinessRuleEngine`, Zod input validation, and audit logging on sensitive mutations.
4. Run `npm run lint`, `npm test`, and `npm run build` before opening a pull request.

---

## 29. License

No open-source license file (`LICENSE`) is currently included in the repository root. Usage and distribution are governed by the repository owner's proprietary terms until a license file is added.

---

## 30. Known Limitations

- **Live External Services:** Real LLM calls (Gemini, Groq, OpenRouter, Ollama), live Razorpay checkout/webhook delivery, and managed MongoDB Atlas require valid external runtime credentials and network reachability; unconfigured environments report explicit unavailability rather than simulated LLM output.
- **Python FastAPI Microservice vs TypeScript Fallback:** Deep language-specific spellchecking dictionaries focus on English inside the TS fallback; Indic/CJK/Arabic NLP uses Unicode script segmentation, 15-script modality/duration/entity extractors, readability metrics, and cross-lingual concept graphs with full limitations disclosed per language in `shared/languages.ts`.
- **Container Runtime Verification:** Dockerfiles and Compose manifests have been authored and reviewed against `package.json`, `.env.example`, and `/nlp-service/requirements.txt`, but container builds were not executed inside a Docker daemon inside this preview sandbox.
