# ContractGuardAI Architecture & System Design

**Tagline:** Understand Contracts. Detect Risks. Make Confident Decisions.

This document describes the complete logical and physical architecture of ContractGuardAI, covering frontend composition, backend services, database storage, multi-model AI routing, three-role RBAC, and end-to-end workflows.

---

## 1. High-Level System Architecture

ContractGuardAI operates as an integrated full-stack application delivering automated contract intelligence, NLP entity and clause extraction, multi-model risk verification, human-in-the-loop legal review, and portfolio RAG Q&A across 15 global languages.

```text
┌────────────────────────────────────────────────────────────────────────┐
│                          PRESENTATION LAYER                            │
│   React 19 SPA · Tailwind CSS · React Router 7 · TanStack Query 5      │
│   Dedicated Login Portals: /login/user | /login/reviewer | /login/admin │
│   Role Dashboards: /user/dashboard | /reviewer/dashboard | /admin/dash │
└────────────────────────────────────┬───────────────────────────────────┘
                                     │ HTTPS / REST / SSE Stream
┌────────────────────────────────────▼───────────────────────────────────┐
│                           SECURITY & INGESTION                         │
│   Helmet · Rate Limiting · JWT Bearer / HttpOnly Cookie · Audit Logger │
│   Document Ingestion (PDF, DOCX, TXT) · SHA-256 Checksums · Magic Bytes│
└────────────────────────────────────┬───────────────────────────────────┘
                                     │
┌────────────────────────────────────▼───────────────────────────────────┐
│                         BACKEND SERVICE ENGINE                         │
│   Express Router · Centralized Auth · Document Processor               │
│   Contextual NLP Engine (15 Languages, NER, Clauses, Contradictions)   │
│   RAG Assistant Service (Query Classification, Semantic Search)        │
│   Human Review Manager (Separation of Duties, Multi-Stage Approvals)   │
│   Razorpay Billing & Webhook HMAC Verification                         │
└──────────────────┬─────────────────┬─────────────────┬─────────────────┘
                   │                 │                 │
┌──────────────────▼──────┐   ┌──────▼──────┐   ┌──────▼─────────────────┐
│     DATABASE LAYER      │   │  AI GATEWAY │   │ MULTI-MODEL VERIFIER   │
│ MongoDB 7 (Mongoose 9)  │   │  Router     │   │ Primary: Groq / Gemini │
│ Atomic JSON Fallback    │   │  Registry   │   │ Verifier: OpenRouter   │
│ 16 Collections          │   │  Semaphore  │   │ Adjudicator & Evidence │
└─────────────────────────┘   └─────────────┘   └────────────────────────┘
```

---

## 2. Project Folder Structure

The project maintains clean separation between frontend, backend, shared definitions, tests, and documentation:

```text
ContractGuardAI/
├── frontend/
│   ├── public/
│   │   └── assets/            # Static media, icons, and contract attachments
│   ├── src/
│   │   ├── app/
│   │   ├── components/        # UI primitives, Branding, Navigation
│   │   ├── contexts/          # AuthContext, ThemeContext
│   │   ├── layouts/           # AppLayout with dynamic 3-role navigation
│   │   ├── pages/             # AuthPage (3 portals), DashboardPage (3 role views),
│   │   │                      # ContractsPage, UploadPage, AnalysisWorkspacePage,
│   │   │                      # RiskAssessmentPage, VerificationPage, HumanReviewPage,
│   │   │                      # AssistantPage, ModelsPage, EvaluationPage,
│   │   │                      # ReportsPage, UsagePage, BillingPage, AdminPage, SettingsPage
│   │   ├── services/          # API client, endpoints, billing, auth
│   │   ├── i18n/              # 15 supported languages with 100% key parity
│   │   └── App.tsx            # Main router with /login/* and /*/dashboard routes
│   ├── index.html
│   └── vite.config.ts
│
├── backend/
│   ├── src/
│   │   ├── ai/
│   │   │   ├── gateway/       # AIGateway, ConcurrencySemaphore, Retry
│   │   │   ├── orchestration/ # OrchestrationEngine, HumanReviewManager, Bus
│   │   │   ├── providers/     # Gemini, Groq, OpenRouter, Ollama
│   │   │   ├── router/        # ModelRouter, Complexity scoring
│   │   │   ├── verification/  # VerificationEngine (Independent 2nd model)
│   │   │   └── usage/         # CostCalculator, TokenTracker
│   │   ├── analysis/          # DocumentProcessor, RiskScorer
│   │   ├── business-rules/    # BusinessRuleEngine, Access rules
│   │   ├── config/            # Environment parsing, Model aliases
│   │   ├── db/                # store.ts (Mongoose + local JSON fallback)
│   │   ├── models/            # Mongoose schemas & collections
│   │   ├── routes/            # apiRouter.ts, adminAndAccountRouter.ts
│   │   ├── security/          # authMiddleware.ts, JWT, Permissions
│   │   ├── services/          # nlpBridgeService, ragAssistantService,
│   │   │                      # razorpayBillingService, auditService,
│   │   │                      # contractComparisonService, usageAnalyticsService
│   │   └── server.ts          # Unified Express + Vite dev/production server
│   └── package.json
│
├── shared/
│   ├── rbac.ts                # ThreeAppRole, 6 Canonical roles, Permissions
│   ├── schemas.ts             # Zod validation schemas
│   ├── types.ts               # Core TypeScript domain types & interfaces
│   └── languages.ts           # 15 language definitions & RTL flags
│
├── tests/
│   ├── backend/               # API, RBAC, AI orchestration, Multilingual tests
│   ├── frontend/              # UI, i18n key parity tests
│   └── integration/           # Architecture, boundary tests
│
├── docs/
│   ├── ARCHITECTURE.md        # System architecture and design
│   ├── API.md                 # REST API endpoints and contracts
│   ├── SETUP.md               # Installation and operational runbook
│   └── project-architecture-guide.html
│
├── docker-compose.yml
├── .env.example
├── README.md
└── package.json
```

---

## 3. Frontend Architecture

- **Framework:** React 19 SPA running on Vite 8.
- **Routing:** React Router 7 supporting dynamic role routing:
  - Public Portals: `/login/user`, `/login/reviewer`, `/login/admin`, and `/auth`.
  - Role Dashboards: `/user/dashboard`, `/reviewer/dashboard`, `/admin/dashboard`.
  - Generic `/dashboard` automatically resolves the logged-in user's role via `toThreeAppRole` and redirects.
- **State & Data Fetching:** `@tanstack/react-query` with caching, retry policies, and optimistic UI updates.
- **Styling & Theming:** Tailwind CSS v4, supporting Dark Mode, Light Mode, and System Theme with Champagne-Gold legal palette (`--cg-ac`, `--cg-bg`, `--cg-fg`, `--cg-bd`).
- **Internationalization (i18n):** Complete 15-language coverage (`en, es, fr, de, ar, zh, ja, hi, te, ta, kn, ml, bn, mr, pa`) with Arabic Right-to-Left (RTL) document direction and locale formatting (`Intl.DateTimeFormat`, `Intl.NumberFormat`).

---

## 4. Backend Architecture

- **Runtime:** Node.js 22 with Express 4.
- **Security Middleware:**
  - `helmet`: Sets secure HTTP response headers.
  - `express-rate-limit`: Prevents brute-force on authentication (`/auth/login`) and document analysis (`/api/analysis/stream`).
  - `authMiddleware`: Validates JWT Bearer tokens and HttpOnly session cookies.
  - `requirePermission`: Enforces fine-grained permission checks using `hasPermission(user.role, requiredPermission)`.
- **Ingestion Pipeline:**
  - Validates MIME types, magic bytes, and maximum file sizes based on subscription plan.
  - Computes SHA-256 checksum to prevent duplicate storage.
  - Extracts raw text and page layouts via `pdf-parse`, `mammoth`, and UTF-8 decoder.
- **Contextual Legal NLP:**
  - Detects language across 15 scripts.
  - Identifies 16 clause categories and 13 named entity types.
  - Detects semantic contradictions, drafting defects, spelling anomalies, and readability scores.

---

## 5. Three-Role RBAC Model

ContractGuardAI enforces exactly **three user-facing application roles**:

| Master Role | Canonical Internal Roles | Target Portal | Target Dashboard | Primary Responsibilities |
|---|---|---|---|---|
| `STANDARD_USER` | `STANDARD_USER`, `USER`, `ANALYST` | `/login/user` | `/user/dashboard` | Upload contracts, trigger AI analysis, query portfolio with AI Assistant, export authorized reports, monitor own usage. |
| `LEGAL_REVIEWER` | `MANAGER_REVIEWER`, `LEGAL_REVIEWER`, `READ_ONLY_REVIEWER` | `/login/reviewer` | `/reviewer/dashboard` | Inspect assigned contracts, verify AI evidence against source quotes, approve/reject/modify risk findings, provide compliance sign-off. |
| `ORGANIZATION_ADMIN` | `ORG_ADMIN`, `SUPER_ADMIN` | `/login/admin` | `/admin/dashboard` | Manage organization members, assign contracts to reviewers, configure AI models & routing policies, inspect system audit logs, manage billing & quota. |

### Portal Mismatch Rejection
When a user logs in through a dedicated portal (e.g. `/login/reviewer`), the backend receives `expectedRole: 'LEGAL_REVIEWER'`. If an account with a different role attempts authentication through that portal, the request is rejected with `403 Forbidden` (`errorCode: 'ROLE_MISMATCH'`) and recorded in the security audit log.

### Separation of Duties (SoD)
To ensure compliance with corporate governance standards:
- A user who uploaded a contract cannot act as the assigned independent reviewer for that same contract.
- A user cannot self-approve risk findings on their own uploaded agreements.

---

## 6. Multi-Model AI Architecture & Gateway

The AI Gateway decouples client requests from underlying LLM vendors:

```text
User Request ──► ModelRouter (Complexity Evaluator)
                     ├── LOW Complexity    ──► Groq Cloud (llama-3.1-8b-instant)
                     ├── MEDIUM Complexity ──► Google Gemini (gemini-2.5-flash)
                     └── HIGH Complexity   ──► Google Gemini / OpenRouter Primary
                                                      │
                                                      ▼
                                           VerificationEngine
                                           Independent 2nd Model (OpenRouter)
                                                      │
                                                      ▼
                                           Deterministic Quote Checker
                                                      │
                                                      ▼
                                              Adjudication & Score
```

- **Resilience:** Automatic fallback across configured providers if primary encounters transient 429 rate limits or network failures.
- **Cost & Token Tracking:** Real-time token usage attribution and monthly budget enforcement in USD and INR.

---

## 7. Database Architecture

- **Primary Driver:** MongoDB 7 via Mongoose 9.
- **Local Fallback:** Atomic JSON file store (`.data/contractguard-db.json`) enabling immediate operation without external database dependencies.
- **Key Collections:**
  - `users`: User profiles, hashed credentials, roles, preferences, budget caps.
  - `organizations`: Multi-tenant organization boundaries and configurations.
  - `documents`: Uploaded files, SHA-256 hashes, status, tags, assigned reviewers.
  - `analyses`: Extracted clauses, risk findings, quality metrics, verification records.
  - `chatMessages`: RAG Assistant conversations, cited chunks, follow-up suggestions.
  - `reviewDecisions`: Audit trail of legal reviews, approvals, rejections, and notes.
  - `auditLogs`: Immutable security event logs (login, role changes, exports).
  - `usageEvents`: Granular token consumption and provider cost events.
  - `subscriptions`: Razorpay order IDs, subscription tiers, renewal dates.
