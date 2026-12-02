# ByteXL Nimbus Deployment Guide

## 1. Prerequisites
- Node.js 20+ / 22+
- Managed MongoDB connection string (`MONGODB_URI`)
- Cloud AI provider key(s): `GEMINI_API_KEY`, and optionally `GROQ_API_KEY` / `OPENROUTER_API_KEY` for cross-provider independent verification.
- Note: Do not assume Ollama (`OLLAMA_BASE_URL`) is available on Nimbus; keep `OLLAMA_BASE_URL` unset in cloud environments. Ollama is supported for optional local/self-hosted deployments.

## 2. Required Environment Variables
Configure in Nimbus environment secrets:
- `NODE_ENV=production`
- `PORT=3000` (or platform-injected `PORT`)
- `MONGODB_URI=<your-mongodb-atlas-or-managed-uri>`
- `JWT_SECRET=<random-32+-char-secret>`
- `CORS_ORIGIN=<your-nimbus-app-url>`
- `GEMINI_API_KEY=<your-key>`
- `GROQ_API_KEY=<optional-key>`
- `OPENROUTER_API_KEY=<optional-key>`

## 3. Build & Start
```bash
npm install
npm run build
npm start
```

## 4. Health & Readiness Checks
- Liveness: `GET /api/health`
- Readiness: `GET /api/ready`
