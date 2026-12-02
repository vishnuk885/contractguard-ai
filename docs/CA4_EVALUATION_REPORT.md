# Evaluation Report (10 Mandatory Scenarios)

Implemented in `server/services/EvaluationRunner.ts` and exposed at `POST /api/evaluation/run`:
- **Deterministic Scenarios (Verified PASS in automated tests)**:
  - Test 3: Hallucination Prevention (`EvidenceVerifier` + `RiskScorer`)
  - Test 4: Invalid Structured Output (`ChunkAnalysisOutputSchema`)
  - Test 8: Token and Long-Context Handling (`buildClauseAwareChunks`)
  - Test 9: Cost and Budget Handling (`BusinessRuleEngine.checkMonthlyBudget`)
  - Test 10: Deterministic Business Rules (`BusinessRuleEngine.canReviewFinding`)
- **Live Provider Scenarios (Execute when keys configured; report `NOT RUN` otherwise)**:
  - Test 1: Incomplete Input
  - Test 2: Contradictory Information
  - Test 5: Prompt Injection Defense (delimiter check runs deterministically; live LLM check requires provider key)
  - Test 6: Multi-Model Disagreement (requires >= 2 configured distinct providers)
  - Test 7: Provider Failure and Fallback (requires >= 1 healthy fallback provider)
