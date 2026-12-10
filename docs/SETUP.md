# ContractGuardAI Setup & Deployment Runbook

This guide covers everything required to install, configure, run, test, and deploy ContractGuardAI.

---

## 1. Prerequisites

- **Node.js:** `v20.0.0` or higher (Node `v22.x` recommended).
- **Package Manager:** `npm` v10+ or `yarn`.
- **Database (Optional):** MongoDB v6.0+ (ContractGuardAI includes an atomic JSON file storage fallback that runs automatically when `MONGODB_URI` is not set).
- **AI Providers (Optional for cloud models):**
  - Google Gemini: `GEMINI_API_KEY`
  - Groq Cloud: `GROQ_API_KEY`
  - OpenRouter: `OPENROUTER_API_KEY`
  - Ollama (Local): Running on `http://127.0.0.1:11434`
- **Payment Gateway (Optional for live checkout):**
  - Razorpay: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`

---

## 2. Installation

Clone repository and install dependencies:

```bash
git clone https://github.com/vishnuk885/contractguard-ai.git
cd contractguard-ai
npm install
```

---

## 3. Environment Configuration

Copy the example environment file:

```bash
cp .env.example .env
```

Key environment settings in `.env`:

```env
# Application Server
PORT=3000
NODE_ENV=development
JWT_SECRET=super_secret_jwt_key_min_32_characters_here

# Database (Leave empty or commented out to use local fallback store)
# MONGODB_URI=mongodb://localhost:27017/contractguard

# AI Providers
GEMINI_API_KEY=your_gemini_api_key_here
GROQ_API_KEY=your_groq_api_key_here
OPENROUTER_API_KEY=your_openrouter_api_key_here
OLLAMA_BASE_URL=http://127.0.0.1:11434

# Billing (Razorpay INR)
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=

# AI Defaults
DEFAULT_ROUTING_POLICY=balanced
DEFAULT_AI_MODE=standard
DEFAULT_MONTHLY_AI_BUDGET=50
```

---

## 4. Running the Application

### Development Mode
Runs the unified full-stack server (Express backend + Vite HMR frontend) on port 3000:

```bash
npm run dev
```

Open your browser at `http://localhost:3000`.

### Dedicated Role Portals:
- **Standard User Login:** `http://localhost:3000/login/user`
- **Legal Reviewer Login:** `http://localhost:3000/login/reviewer`
- **Organization Admin Login:** `http://localhost:3000/login/admin`

---

## 5. Running Automated Tests

Run the Vitest test suite covering RBAC, multilingual NLP, AI verification, billing, and API endpoints:

```bash
npm test
```

Run TypeScript type check and linter:

```bash
npm run lint
```

---

## 6. Production Build & Deployment

Build the frontend and compile backend:

```bash
npm run build
```

Start the production server:

```bash
npm start
```

### Docker Deployment

To build and run using Docker Compose:

```bash
docker compose up --build -d
```

To stop containers:

```bash
docker compose down
```

---

## 7. Role Provisioning Reference

1. **Standard User:** Self-register through any registration form or at `/login/user`.
2. **Legal Reviewer:** Must be provisioned by an Organization Administrator via the Admin Console (`/admin` -> Members) with the role set to `LEGAL_REVIEWER` or `MANAGER_REVIEWER`.
3. **Organization Admin:** Set the initial admin user role to `ORG_ADMIN` or `SUPER_ADMIN` in the database or seed file.
