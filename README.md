# 🛡️ ContractGuardAI
### Intelligent Contract Analysis · Multi-Model AI · Risk Detection · Verification

<p align="center">
  <img src="https://img.shields.io/badge/AI-Powered-8B5CF6?style=for-the-badge&logo=probot&logoColor=white" />
  <img src="https://img.shields.io/badge/TypeScript-First-3178C6?style=for-the-badge&logo=typescript&logoColor=white" />
  <img src="https://img.shields.io/badge/Architecture-Multi--Stage-06B6D4?style=for-the-badge" />
  <img src="https://img.shields.io/badge/Models-Multi--Provider-10B981?style=for-the-badge" />
</p>

<p align="center">
  <b>Understand every clause. Detect hidden risks. Make informed decisions.</b>
</p>

<p align="center">
  ContractGuardAI is a multi-model AI-powered contract intelligence platform designed to transform complex legal documents into structured, understandable, and actionable insights through intelligent clause extraction, risk detection, obligation identification, and multi-model verification.
</p>

<p align="center">
  <a href="#-overview">Overview</a> •
  <a href="#-features">Features</a> •
  <a href="#-architecture">Architecture</a> •
  <a href="#-technology-stack">Tech Stack</a> •
  <a href="#-getting-started">Installation</a> •
  <a href="#-testing">Testing</a>
</p>

---

## ✨ The Problem We're Solving

Contracts are everywhere — employment agreements, business partnerships, service agreements, NDAs, vendor agreements, and financial documents.

But understanding them isn't always easy.

Traditional contract review often involves:

- Reading hundreds of pages of complex legal language.
- Manually identifying risky or unfavorable clauses.
- Searching for missing obligations and protections.
- Understanding legal terminology and implications.
- Comparing interpretations and validating findings.
- Spending significant time reviewing repetitive documents.

**The challenge isn't simply reading a contract. It's understanding what it actually means and identifying what could go wrong.**

## 🚀 Introducing ContractGuardAI

ContractGuardAI brings together modern AI engineering, multi-provider language models, structured document processing, and intelligent verification into a unified contract analysis platform.

Instead of depending on a single model response, the platform is designed around a multi-stage AI orchestration architecture that separates analysis responsibilities and supports independent verification.

### 🎯 Our Mission

Make contract intelligence more accessible, understandable, and efficient through responsible AI-powered document analysis.

---

## 🌟 Key Features

### 🧠 1. Intelligent Contract Analysis

Transform unstructured contract documents into structured information.

- Contract document processing.
- Clause extraction and identification.
- Contract content understanding.
- Structured analysis outputs.
- AI-powered document interpretation.

### ⚖️ 2. Contract Risk Detection

Identify potentially unfavorable or concerning contract provisions.

- Risk identification.
- Risk categorization.
- Risk severity assessment.
- Explanation of potentially problematic clauses.
- Structured risk analysis.

### 📋 3. Obligation Identification

Understand the responsibilities established by contractual agreements.

- Identify contractual obligations.
- Extract responsibility-related information.
- Understand commitments between parties.
- Organize extracted information into structured outputs.

### 🔍 4. Multi-Model AI Verification

Go beyond a single-model response.

ContractGuardAI integrates multiple AI providers to support model routing, fallback strategies, and multi-model verification.

Supported providers:

| Provider | Integration |
|---|---|
| Google Gemini | Gemini API |
| Groq | Groq API |
| OpenRouter | Multi-model API access |
| Ollama | Local model inference |

### 🔄 5. Intelligent AI Orchestration

A dedicated backend AI gateway coordinates model interactions and analysis stages.

Key architectural capabilities include:

- Centralized AI provider integration.
- Configurable model selection.
- Automatic routing configuration.
- Fallback support.
- Retry configuration.
- Request timeout management.
- Concurrent LLM execution controls.

### 🛡️ 6. Security-Oriented Backend

The application incorporates security-related technologies and configurations, including:

- JWT-based authentication infrastructure.
- Password hashing with bcrypt.
- HTTP security headers using Helmet.
- API rate limiting.
- CORS configuration.
- Request validation using Zod.
- File upload handling.

Actual security guarantees depend on the deployed configuration and implementation.

---

## 🏗️ System Architecture

ContractGuardAI follows a modular full-stack architecture with clearly separated frontend, backend, shared contracts, database, and testing layers.

### High-Level Architecture

```mermaid
flowchart TB
    U["👤 User"] --> FE["React 19 Frontend"]
    FE --> API["Express + TypeScript API"]

    API --> AUTH["Authentication & Validation"]
    AUTH --> DOC["Document Processing"]
    DOC --> ORCH["AI Orchestration Engine"]

    ORCH --> GW["Centralized AI Gateway"]

    GW --> GEM["Google Gemini"]
    GW --> GROQ["Groq"]
    GW --> OR["OpenRouter"]
    GW --> OLL["Ollama"]

    GEM --> VERIFY["Multi-Model Verification"]
    GROQ --> VERIFY
    OR --> VERIFY
    OLL --> VERIFY

    VERIFY --> RESULT["Structured Analysis Results"]

    RESULT --> DB[("MongoDB")]
    RESULT --> FE

    SHARED["Shared TypeScript & Zod Schemas"] -.-> FE
    SHARED -.-> API

    style U fill:#172554,color:#fff
    style ORCH fill:#312e81,color:#fff
    style GW fill:#164e63,color:#fff
    style VERIFY fill:#14532d,color:#fff
    style DB fill:#713f12,color:#fff
```

### 🔬 Analysis Pipeline

The conceptual analysis workflow:

```mermaid
flowchart TD
    A["Upload Contract"] --> B["Document Processing"]
    B --> C["Clause Extraction"]
    C --> D["AI Analysis"]
    D --> E["Risk Detection"]
    E --> F["Obligation Identification"]
    F --> G["Multi-Model Verification"]
    G --> H["Structured Results"]
    H --> I["Contract Intelligence Dashboard"]
```

*Note: These diagrams describe the system's architectural responsibilities and analysis flow, not a guarantee that every stage executes in precisely this order for every request.*

---

## 💻 Technology Stack

### Frontend

| Technology | Purpose |
|---|---|
| React 19 | Component-based user interface |
| TypeScript | Type safety |
| Vite | Development and build tooling |
| Tailwind CSS v4 | UI styling |
| React Router | Application routing |
| TanStack Query | Server-state management |
| Framer Motion ecosystem | UI animations |
| Recharts | Data visualization |
| Lucide React | Icons |

### Backend

| Technology | Purpose |
|---|---|
| Node.js | JavaScript runtime |
| Express.js | REST API framework |
| TypeScript | Backend type safety |
| Mongoose | MongoDB object modeling |
| Zod | Runtime schema validation |
| JWT | Authentication tokens |
| bcryptjs | Password hashing |
| Multer | File upload handling |
| Helmet | HTTP security headers |
| Express Rate Limit | API rate limiting |

### AI & LLM Infrastructure

| Technology | Purpose |
|---|---|
| Google Gemini | Generative AI |
| Groq | LLM inference |
| OpenRouter | Multi-model access |
| Ollama | Local model execution |
| AI Gateway | Centralized model integration |
| Multi-Stage Orchestration | Coordinated analysis |
| Multi-Model Verification | Independent model-assisted validation |

### Database & Testing

| Technology | Purpose |
|---|---|
| MongoDB | Persistent data storage |
| Vitest | Automated testing |
| Supertest | HTTP integration testing |
| TypeScript Compiler | Static type checking |
| GitHub Actions | CI workflow |

---

## 📂 Project Structure

```text
ContractGuard_AI/
│
├── frontend/
│   └── src/
│       ├── components/
│       ├── pages/
│       ├── hooks/
│       ├── services/
│       └── ...
│
├── backend/
│   └── src/
│       ├── api/
│       ├── ai/
│       ├── services/
│       ├── middleware/
│       ├── models/
│       ├── repositories/
│       └── ...
│
├── shared/
│   ├── schemas/
│   ├── types/
│   ├── enums/
│   └── constants/
│
├── database/
│   └── Database documentation and snapshots
│
├── docs/
│   ├── Architecture documentation
│   ├── AI orchestration documentation
│   ├── Verification documentation
│   └── Deployment guides
│
├── tests/
│   ├── backend/
│   ├── frontend/
│   └── architecture/
│
├── scripts/
│   ├── Setup scripts
│   ├── Environment verification
│   ├── Database seeding
│   └── Maintenance scripts
│
├── .github/
│   └── workflows/
│
├── .env.example
├── .gitignore
├── package.json
├── bun.lock
├── server.ts
├── tsconfig.json
├── vite.config.ts
└── vitest.config.ts
```

---

## ⚙️ Getting Started

Follow these instructions to run ContractGuardAI locally.

### Prerequisites

Install the following:

- Node.js (compatible with Vite 8).
- Bun package manager.
- MongoDB instance (local or cloud).
- Git.
- At least one configured AI provider.

### 1. Clone the Repository

```bash
git clone https://github.com/vishnuk885/ContractGuard_AI.git

cd ContractGuard_AI
```

### 2. Install Dependencies

This repository includes a Bun lockfile.

```bash
bun install
```

### 3. Configure Environment Variables

Create a `.env` file in the project root.

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

### 4. Configure Environment

Update the `.env` file with your configuration.

```env
# Application
NODE_ENV=development
PORT=3000

# Database
MONGODB_URI=mongodb://127.0.0.1:27017/contractguard

# Authentication
JWT_SECRET=replace_with_a_strong_random_secret
JWT_EXPIRES_IN=1d

# CORS
CORS_ORIGIN=http://localhost:5173

# Google Gemini
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-4-hydrogen

# Groq
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=llama-3.3-70b-versatile

# OpenRouter
OPENROUTER_API_KEY=your_openrouter_api_key
OPENROUTER_MODEL=openai/gpt-4o-mini

# Ollama
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=llama3.1:8b

# AI Configuration
AI_DEFAULT_MODE=auto
AI_ROUTING_POLICY=balanced
AI_FALLBACK_ENABLED=true
AI_MAX_RETRIES=2
AI_TIMEOUT_MS=60000
MAX_LLM_CONCURRENCY=3

# AI Budget
DEFAULT_MONTHLY_AI_BUDGET=50

# Document Upload
UPLOAD_MAX_SIZE_MB=20
UPLOAD_DIR=uploads

# Frontend API
VITE_API_URL=/api
```

**Important:**

- Configure only the AI providers you intend to use.
- Verify that the selected model identifiers are supported by their respective providers.
- Keep all API keys and credentials private.
- Never commit your actual `.env` file.
- Use a strong, randomly generated JWT secret.

### 5. Start the Application

Run the development environment:

```bash
bun run dev
```

Alternatively, run frontend and backend separately.

**Frontend:**

```bash
bun run dev:frontend
```

**Backend:**

```bash
bun run dev:backend
```

The frontend development server is configured for port `5173`.

### 6. Build the Application

```bash
bun run build
```

### 7. Run Static Checks

```bash
bun run lint
```

---

## 🧪 Testing

ContractGuardAI includes an automated testing structure for frontend, backend, and architecture integration.

Run the complete test suite:

```bash
bun run test
```

Run backend tests:

```bash
bun run test:backend
```

Run frontend tests:

```bash
bun run test:frontend
```

The project uses Vitest for test execution and Supertest for HTTP testing.

---

## 🔐 Security Considerations

Contract documents can contain confidential business and personal information.

ContractGuardAI is designed with security-related controls as part of its application architecture.

Important considerations:

- Protect API credentials using environment variables.
- Never expose provider API keys in frontend code.
- Validate uploaded files and enforce upload limits.
- Restrict database access.
- Apply authentication and authorization checks to protected resources.
- Configure production CORS origins.
- Use HTTPS in production.
- Avoid logging sensitive contract contents.
- Review third-party AI provider data-retention policies before processing confidential documents.

**Privacy note:** Using a cloud AI provider may transmit contract content to that provider. Local inference through Ollama can provide an alternative, depending on your configuration.

---

## 🗺️ Development Roadmap

The following roadmap represents areas for continued development.

- [x] React + TypeScript frontend foundation
- [x] Node.js + Express backend foundation
- [x] Shared TypeScript contracts and Zod schemas
- [x] Multi-provider AI integration foundation
- [x] AI orchestration and verification architecture
- [x] MongoDB integration foundation
- [ ] Expand contract-type coverage
- [ ] Improve clause extraction accuracy
- [ ] Build comprehensive evaluation datasets
- [ ] Benchmark AI provider performance
- [ ] Strengthen adversarial document handling
- [ ] Expand automated integration testing
- [ ] Production deployment and monitoring
- [ ] Comprehensive API documentation

*Update the checklist as features are implemented and verified.*

---

## 💡 Why ContractGuardAI?

| Traditional Contract Review | ContractGuardAI |
|---|---|
| Manual document inspection | AI-assisted document analysis |
| Time-consuming clause identification | Structured clause extraction |
| Manual risk interpretation | AI-assisted risk detection |
| Separate analysis tools | Unified analysis architecture |
| Single-model dependency | Multiple AI provider integrations |
| Manual verification | Multi-model verification architecture |

---

## 🎯 Intended Applications

ContractGuardAI can support analysis workflows involving:

- Employment agreements.
- Non-disclosure agreements (NDAs).
- Service agreements.
- Business partnership agreements.
- Vendor and supplier contracts.
- Freelance agreements.
- Commercial agreements.

Supported document types and actual analysis quality depend on the implemented document-processing pipeline.

---

## 🤝 Contributing

Contributions, suggestions, and improvements are welcome.

1. Fork this repository.
2. Create a feature branch.

```bash
git checkout -b feature/your-feature-name
```

3. Implement your changes.
4. Run the available checks.

```bash
bun run lint
bun run test
```

5. Commit your changes.

```bash
git commit -m "feat: add your feature"
```

6. Push your branch.

```bash
git push origin feature/your-feature-name
```

7. Open a Pull Request describing your changes.

---

## ⚠️ Disclaimer

ContractGuardAI is an AI-assisted contract analysis project intended for informational and educational purposes.

It does not provide professional legal advice, guarantee legal compliance, or replace consultation with a qualified legal professional.

AI-generated interpretations and risk assessments may contain errors or omissions. Important contractual decisions should always be reviewed by an appropriately qualified professional.

---

## 👨‍💻 Author

**Pagadala Vishnu Kumar**

GitHub: [@vishnuk885](https://github.com/vishnuk885)

Project: [ContractGuardAI](https://github.com/vishnuk885/ContractGuard_AI)

---

<p align="center">
  <img src="https://img.shields.io/badge/Built%20with-AI%20%2B%20Engineering-8B5CF6?style=for-the-badge" />
</p>

<h3 align="center">🛡️ ContractGuardAI</h3>

<p align="center">
  <b>From complex contracts to clearer decisions.</b>
</p>

<p align="center">
  ⭐ If you find this project interesting, consider giving it a star!
</p>
