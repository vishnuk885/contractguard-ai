# Automated Test Results (`vitest run`)

Executed against the current codebase with `npm test`:
- `tests/backend/engines.test.ts` (6 tests): PASSED — Deterministic risk scoring exclusion of unsupported findings, verbatim evidence verification, `<UNTRUSTED_CONTRACT_DATA>` breakout sanitization, PDF/DOCX/TXT magic-byte signature validation, separation-of-duties self-approval block, and clause-aware chunking.
- `tests/backend/api.test.ts` (4 tests): PASSED — `/api/health` & `/api/ready`, one-time Admin bootstrap + public USER role enforcement, TXT upload + SHA-256 + magic-byte rejection + confirmed deletion gate, and 10-scenario EvaluationRunner endpoint.
- `tests/frontend/ui.test.ts` (2 tests): PASSED — Shared Zod schema validation for AI outputs and review/registration inputs.

Total: 3 test files, 12 tests passed.
Live LLM scenarios (Tests 1, 2, 5, 6, 7) are marked `NOT RUN` when provider API keys are unset in the test environment and execute live when keys are configured.
