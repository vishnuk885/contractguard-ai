# Viva & Architecture Defense Preparation

- **Why a Centralized AI Gateway?** Enforces uniform auth, timeouts, concurrency limits, exponential backoff, retry-after handling, fallback, and token/cost telemetry across all 4 providers without exposing keys to the browser.
- **How are hallucinations prevented from inflating risk scores?** `EvidenceVerifier` checks every cited `sourceQuote` against extracted contract text; unverified claims are marked `UNSUPPORTED` and excluded from `verifiedRiskScore` in `RiskScorer`.
- **How does multi-model verification avoid false confidence?** It selects a verifier from a different provider/family, refuses majority voting, explicitly warns `"AI agreement does not guarantee legal correctness."`, and surfaces `"Independent verification unavailable: only one model configured."` when <2 providers are active.
