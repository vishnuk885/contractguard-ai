# Database & Validation Schemas

## 1. Mongoose Models (`server/models/mongooseModels.ts`)
All 14 collections are defined with indexes and timestamps:
1. `User`
2. `Document`
3. `ContractAnalysis`
4. `AIWorkflow`
5. `AIExecution`
6. `VerificationResult`
7. `Review`
8. `Report`
9. `Usage`
10. `AuditLog`
11. `EvaluationRun`
12. `ModelComparison`
13. `PromptVersion`
14. `CacheEntry`

When `MONGODB_URI` is configured, `PersistenceStore` (`server/db/store.ts`) connects via Mongoose. When `MONGODB_URI` is unset, it uses an atomic local persistent JSON store (`.data/contractguard-db.json`) so state survives restarts during local preview.

## 2. Shared Zod Validation Schemas (`shared/schemas.ts`)
- `ChunkAnalysisOutputSchema`: Validates extracted metadata, `ExtractedClauseSchema`, `RawFindingSchema` (`confidence` in `[0, 1]`, strict `RiskCategoryEnum` and `RiskSeverityEnum`), `ObligationSchema`, and `MissingClauseSchema`.
- `VerifierOutputSchema`: Validates independent verifier assessments and additional findings.
- `AdjudicatorOutputSchema`: Validates adjudicator resolutions and human escalation flags.
- `RegisterInputSchema`, `LoginInputSchema`, `ReviewDecisionInputSchema`: Validates API payloads.
