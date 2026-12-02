# Database Design & Collections

ContractGuardAI persists 15 MongoDB collections with automatic local JSON repository fallback when MongoDB Atlas is unreachable or unconfigured:

1. `users` — Accounts, RBAC roles (`ADMIN`, `LEGAL_REVIEWER`, `USER`), theme & routing defaults.
2. `documents` — Uploaded contract metadata, SHA-256 checksum, extracted pages, and clause-aware chunks.
3. `contract_analyses` — Extracted clauses, findings, obligations, missing clauses, deterministic risk scores, and clarification state.
4. `ai_workflows` — 13 classic governance stages, orchestration DAG nodes, conditional rule traces (`CONDITION_A`–`CONDITION_F`), and metrics.
5. `ai_executions` — Per-provider latency, token counts, retry telemetry, fallback flags, and `isEvaluation` separation.
6. `verifications` — Cross-provider agreement matrix, notice, legal warning, and dispute summaries.
7. `disagreements` — Structured field-by-field primary vs. verifier comparison, optional 3rd-model adjudication, and human resolution state.
8. `reviews` — Immutable human-in-the-loop review decisions and legal justifications.
9. `reports` — Exportable report snapshots (PDF, DOCX, CSV, JSON).
10. `usage` — Token & cost telemetry ledger per user, provider, and model.
11. `audit_logs` — Tamper-evident security, review, clarification, and resolution audit trail.
12. `evaluation_runs` — Automated diagnostic scenario runs.
13. `model_comparisons` — Side-by-side manual multi-model benchmark outputs.
14. `prompt_versions` — Prompt template registry hashes (`SHA-256`).
15. `cache_entries` — Content-addressed response cache metadata.
