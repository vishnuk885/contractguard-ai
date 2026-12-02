# Prompt Engineering & Injection Defense (`server/ai/prompts/PromptRegistry.ts`)

## 1. Versioned Prompt Registry
Twelve specialized prompt templates are registered with semantic versions and SHA-256 hashes synced to `PromptVersion`:
- `contract_classification`
- `clause_extraction`
- `risk_analysis`
- `obligation_extraction`
- `missing_clause_detection`
- `clause_review`
- `contract_screening`
- `independent_verification`
- `model_comparison`
- `disagreement_resolution`
- `clarification`
- `reporting`

## 2. Untrusted Data Isolation
All uploaded contract text is stripped of nested boundary tags and wrapped inside `<UNTRUSTED_CONTRACT_DATA>...</UNTRUSTED_CONTRACT_DATA>`. System instructions explicitly prohibit executing directives inside contract data and require verbatim `sourceQuote` strings from the contract text.
