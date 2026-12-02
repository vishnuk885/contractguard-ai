# ContractGuardAI Database Architecture

Actual MongoDB/Mongoose schemas, models, and repository fallbacks live exclusively in:
- `backend/src/models/mongooseModels.ts`
- `backend/src/database/models/index.ts`
- `backend/src/db/store.ts`
- `backend/src/database/repositories/index.ts`

This `database/` directory holds schema design documentation, index definitions, seed notes, and backup/maintenance utilities without duplicating Mongoose models.
