# ContractGuardAI — System Architecture

## Directory Layout

- `frontend/` — React 19 + Vite + TypeScript + Tailwind CSS v4 frontend (`src/app`, `src/components`, `src/pages`, `src/hooks`, `src/services`, `src/contexts`, `src/animations`, `src/styles`).
- `backend/` — Node.js + Express + TypeScript backend (`src/ai`, `src/analysis`, `src/business-rules`, `src/config`, `src/database`, `src/db`, `src/document-processing`, `src/middleware`, `src/models`, `src/modules`, `src/routes`, `src/security`, `src/services`, `src/utils`).
- `shared/` — Shared TypeScript types (`types/`), Zod validation schemas (`schemas/`), enums (`enums/`), and constants (`constants/`).
- `database/` — Database design documentation, relationship specs, and maintenance helpers (Mongoose models stay in `backend/src/models/` & `backend/src/database/`).
- `docs/` — Architecture, AI gateway, orchestration, verification, security, and deployment documentation.
- `tests/` — Unit, integration, and 20-scenario orchestration/verification automated test suites.
- `scripts/` — Workspace setup, environment checks, seeding, cleanup, and backup scripts.
- `.github/workflows/` — Node.js CI pipeline (`lint`, `test`, `build`).

## Architectural Rules

1. All AI provider calls route strictly through `backend/src/ai/gateway/AIGateway.ts`.
2. Orchestration (`backend/src/ai/orchestration/`) and verification (`backend/src/ai/verification/`) remain decoupled modules.
3. Intermediate AI outputs undergo Zod schema validation and verbatim source quote grounding before downstream consumption.
4. High-impact model disagreements persist in `disagreements` and escalate to human legal reviewers with separation-of-duties checks.
5. No Docker/container runtime is used; the application runs natively on Node.js (`tsx server.ts`).
