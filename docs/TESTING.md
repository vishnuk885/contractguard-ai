# Testing Architecture & Verification Guide — ContractGuardAI

ContractGuardAI separates fast offline-safe deterministic verification (Vitest + Supertest + Pytest) from external live provider smoke tests so regressions are caught reliably even without cloud credentials.

---

## 1. Quick Test Commands

| Command | Scope | Runner |
|---|---|---|
| `npm test` | Full Node.js backend, frontend schema/i18n/RBAC, and integration suite | Vitest 5.1 |
| `npm run test:backend` | Backend API, RBAC, NLP, RAG, Billing, Orchestration, and 15-lang suites | Vitest |
| `npm run test:frontend` | Shared Zod schemas, 15-locale dictionary key parity, and RBAC helpers | Vitest |
| `npm run lint` | Project-wide TypeScript typechecking (`tsc --noEmit`) | TypeScript 7.0 |
| `npm run build` | Production Vite SPA bundle compilation | Vite 8.3 |
| `pytest` (in `nlp-service/`) | Python FastAPI NLP microservice unit & endpoint tests | Pytest |

---

## 2. Test Inventory (`tests/`)

| Test File | Coverage Areas |
|---|---|
| `tests/backend/api.test.ts` | Registration, login, session management, upload validation (SHA-256, MIME/signature check, delete confirmation), evaluation suite execution, per-analysis verification routes |
| `tests/backend/engines.test.ts` | Model registry status, pre-routing complexity scoring, deterministic risk scoring, evidence verbatim verification |
| `tests/backend/threeModelRouting.test.ts` | Balanced/Accuracy/Cost/Privacy routing policies, auto vs manual mode, configured vs reachable model selection, single-model vs dual-model notice |
| `tests/backend/concurrentStreamingOrchestration.test.ts` | Fan-out/fan-in DAG orchestration stages, SSE token streaming events, clarification pause/resume gates, abort/cancellation |
| `tests/backend/orchestrationVerification20.test.ts` | 20 multi-contract risk/placeholder/contradiction verification scenarios and schema-repair retries |
| `tests/backend/universalDocumentAnalysis.test.ts` | Document category detection (NDA, MSA, SaaS, Employment, Lease, DPA, Loan, Partnership), placeholder screening, cross-clause contradictions |
| `tests/backend/nlpBillingAssistantUpgrade.test.ts` | Contextual NLP semantic rules, strict owner RAG isolation, multi-contract citations, Razorpay INR plans, HMAC-SHA256 payment & webhook verification, idempotency |
| `tests/backend/nlpMultilingualAssistantRbac.test.ts` | 6-role RBAC boundary tests, org isolation, NLP entity verification persistence, RTL Arabic & Telugu detection, 3-level language preferences |
| `tests/backend/usageContractsAuthUpgrade.test.ts` | Contract archive/restore/tag filtering, contract comparison diffs, usage CSV export & INR/USD cost attribution |
| `tests/backend/repairRegression.test.ts` | Regression checks for Separation of Duties, finding review dispositions (`APPROVE`, `REJECT`, `MODIFY`, `OVERRIDE`, `REQUEST_EVIDENCE`), duplicate decision protection, report export gating |
| `tests/backend/multilingual15.test.ts` | Detection across all 15 languages (`en, es, fr, de, ar, zh, ja, hi, te, ta, kn, ml, bn, mr, pa`), mixed-language segment breakdown, cross-lingual concept bridge, `/api/health/live` & `/api/health/ready`, `X-Request-Id`, `PATCH /api/contracts/:id/language`, `POST /api/contracts/:id/semantic-search` |
| `tests/frontend/ui.test.ts` | Complete recursive leaf-key parity validation across all 15 UI locale dictionaries (`1,659` keys), RTL metadata checks, Zod payload validation, 6-role RBAC permission checks |
| `tests/integration/architecture.test.ts` | End-to-end repository structure and architectural boundary invariants |

---

## 3. Running Live Server Smoke Verification

Start the full-stack server (`npm run dev` on port `3000`):

```bash
# 1. Liveness probe + X-Request-Id trace verification
curl -i http://localhost:3000/api/health/live

# 2. Readiness probe (DB status + configured AI providers)
curl -fsS http://localhost:3000/api/health/ready

# 3. 15-language registry metadata
curl -fsS http://localhost:3000/api/i18n/languages
```

---

## 4. Honesty & Failure Policy

- External provider suites run in honest availability mode when API keys (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`) or external services (Razorpay sandbox, Ollama, MongoDB Atlas) are unconfigured; missing credentials report explicit unavailability (`AI_ANALYSIS_UNAVAILABLE` / `BILLING_NOT_CONFIGURED`) rather than synthetic LLM output.
- Tests execute against an in-memory persistence reset (`db.resetForTest()` in `beforeEach`) so local developer records in `.data/contractguard-db.json` and MongoDB are never modified or deleted by test runs.
