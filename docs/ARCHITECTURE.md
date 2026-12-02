# System Architecture

## 1. Runtime Topology
- `server.ts`: Express server mounting Vite middleware in development and serving `dist/` in production on port `3000` (configurable via `PORT`).
- `server/standalone.ts`: Standalone API server for split-port deployments (`PORT=8000`).
- `server/routes/apiRouter.ts`: REST endpoints under `/api/*` protected by Helmet, CORS, rate limiting, NoSQL injection sanitization, and JWT/HttpOnly cookie authentication.

## 2. Centralized AI Gateway (`server/ai/`)
- **Providers**: `GeminiProvider`, `GroqProvider`, `OpenRouterProvider`, `OllamaProvider`.
- **Registry & Router**: `ModelRegistry` maintains context windows, capabilities, privacy classifications, and known pricing. `ModelRouter` implements `balanced`, `accuracy_optimized`, `cost_optimized`, and `privacy_optimized` policies plus `manual` selection.
- **Resilience**: `ConcurrencySemaphore` (`MAX_LLM_CONCURRENCY`), `AbortSignal.timeout` (`AI_TIMEOUT_MS`), exponential backoff with jitter on transient 429/5xx errors, fast-fail on 400/401/403, and cross-provider fallback.

## 3. 13-Stage Orchestration Pipeline (`ContractOrchestrator.ts`)
1. `USER_INPUT`
2. `PREPROCESSING` (PDF/DOCX/TXT extraction, magic-byte validation, SHA-256 hash, page map, clause-aware chunking)
3. `MODEL_SELECTION` (Router policy + preflight budget gate)
4. `PROMPT_ENGINEERING` (Versioned prompt + `<UNTRUSTED_CONTRACT_DATA>` delimiters)
5. `LLM_PROCESSING` (Chunked execution)
6. `STRUCTURED_OUTPUT`
7. `SCHEMA_VALIDATION` (Zod validation + up to 2 correction attempts)
8. `MULTI_MODEL_VERIFICATION` (Evidence quote check + cross-provider Verifier + Adjudicator)
9. `BUSINESS_RULES` (Deterministic risk score & governance checks)
10. `AUTHORIZATION`
11. `DATABASE_ACTION`
12. `AUDIT_LOG`
13. `FRONTEND_CONFIRMATION`

## 4. Deterministic Risk Scoring Formula (`server/analysis/RiskScorer.ts`)
- Weights: `CRITICAL=25`, `HIGH=15`, `MEDIUM=8`, `LOW=3`, `INFORMATIONAL=0`.
- `verifiedRiskScore = min(100, sum(weight))` across findings where `evidenceVerified=true`, `verificationStatus != 'UNSUPPORTED'`, `verificationStatus != 'EVIDENCE_MISMATCH'`, and `reviewStatus != 'REJECTED'`.
