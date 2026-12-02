# Collections & Relationships

- `documents.ownerId` -> `users._id`
- `contract_analyses.documentId` -> `documents._id`
- `contract_analyses.workflowId` -> `ai_workflows._id`
- `verifications.analysisId` -> `contract_analyses._id`
- `disagreements.analysisId` -> `contract_analyses._id`
- `reviews.analysisId` -> `contract_analyses._id`
- `ai_executions.analysisId` -> `contract_analyses._id`
- `usage.analysisId` -> `contract_analyses._id`
- `reports.analysisId` -> `contract_analyses._id`
