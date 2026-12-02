# Technical Report

ContractGuardAI enforces strict separation between untrusted contract text, probabilistic LLM output, and deterministic backend governance:
1. **Untrusted Input Isolation**: Uploaded contracts are validated by magic bytes, hashed (SHA-256), chunked at clause boundaries, and wrapped inside `<UNTRUSTED_CONTRACT_DATA>`.
2. **Schema & Evidence Gates**: All AI JSON responses pass Zod validation (max 2 repair attempts) and `verifyQuoteAgainstDocument` before entering `verifiedRiskScore`.
3. **Independent Verification**: When two distinct providers are configured, `VerificationEngine` runs an independent verifier and escalates >=2-level severity deltas to an Adjudicator and human review queue. Single-model runs explicitly disclose that independent verification is unavailable.
4. **Governance**: `BusinessRuleEngine` prevents reviewers from approving their own uploaded contracts and requires explicit confirmation for critical approvals, disputed overrides, and deletions.
