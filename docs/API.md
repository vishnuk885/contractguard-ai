# ContractGuardAI REST API Specification

All endpoints are hosted under `/api/*` (with authentication routes under `/api/auth/*` and root-mounted aliases under `/auth/*`).

---

## 1. Authentication & Security

- **Authentication Scheme:** `Bearer <JWT_TOKEN>` in `Authorization` header, or `cg_token` HttpOnly cookie.
- **Session Expiration:** Standard 7 days; revoked immediately upon password reset or role change.
- **Rate Limits:**
  - `POST /auth/login`: 60 requests per 15 minutes.
  - `POST /api/analysis/stream`: 20 requests per minute.
- **Standard Error Format:**
  ```json
  {
    "errorCode": "PERMISSION_DENIED",
    "error": "You do not have permission to perform this action."
  }
  ```

---

## 2. Authentication Endpoints

### `POST /auth/register`
Creates a new user account. Public registration creates `STANDARD_USER` accounts only.

- **Request Body:**
  ```json
  {
    "name": "Alex Vance",
    "email": "alex@example.com",
    "password": "SecurePassword123!",
    "uiLanguage": "en"
  }
  ```
- **Response (201 Created):**
  ```json
  {
    "token": "eyJhbGciOi...",
    "user": {
      "id": "usr-123",
      "name": "Alex Vance",
      "email": "alex@example.com",
      "role": "STANDARD_USER",
      "canonicalRole": "STANDARD_USER",
      "organizationId": "org-default"
    }
  }
  ```

### `POST /auth/login`
Authenticates a user. Supports role validation when called from dedicated portals.

- **Request Body:**
  ```json
  {
    "email": "counsel@firm.com",
    "password": "SecretPassword123!",
    "expectedRole": "LEGAL_REVIEWER"
  }
  ```
- **Response (200 OK):**
  ```json
  {
    "token": "eyJhbGciOi...",
    "user": {
      "id": "usr-456",
      "email": "counsel@firm.com",
      "role": "LEGAL_REVIEWER"
    }
  }
  ```
- **Error Response (403 Forbidden - Role Mismatch):**
  ```json
  {
    "errorCode": "ROLE_MISMATCH",
    "error": "Access denied. This login portal is strictly reserved for LEGAL REVIEWER accounts. Your account is registered as STANDARD USER.",
    "expectedRole": "LEGAL_REVIEWER",
    "assignedRole": "STANDARD_USER"
  }
  ```

---

## 3. Contracts & Document Ingestion

### `GET /api/contracts`
Lists contracts accessible to the authenticated user (scoped to own contracts for Standard Users, assigned for Reviewers, org-wide for Admins).

- **Query Parameters:** `q`, `category`, `risk`, `language`, `status`, `page`, `limit`.
- **Response (200 OK):**
  ```json
  {
    "contracts": [
      {
        "id": "doc-789",
        "originalName": "Master_Services_Agreement.pdf",
        "fileSizeBytes": 45210,
        "primaryLanguage": "en",
        "status": "ANALYZED",
        "riskBand": "MEDIUM",
        "createdAt": "2026-12-10T08:00:00Z"
      }
    ],
    "total": 1,
    "page": 1,
    "limit": 20
  }
  ```

### `POST /api/documents/upload`
Uploads a contract file (`multipart/form-data`).

- **Form Fields:**
  - `file`: PDF, DOCX, or TXT file.
  - `category`: Legal document type (e.g. `NON_DISCLOSURE_AGREEMENT`).
- **Response (201 Created):**
  ```json
  {
    "document": {
      "id": "doc-789",
      "originalName": "NDA_Vendor.pdf",
      "sha256": "8a3f...",
      "pageCount": 4
    }
  }
  ```

### `POST /api/documents/text`
Direct contract text ingestion.

- **Request Body:**
  ```json
  {
    "title": "Short Consulting Agreement",
    "content": "This Agreement is entered into between...",
    "category": "CONSULTING_AGREEMENT"
  }
  ```
- **Response (201 Created):** Returns document object.

---

## 4. Contract Analysis & Multi-Model Verification

### `POST /api/analysis/stream`
Triggers multi-stage AI analysis with Server-Sent Events (SSE) streaming progress.

- **Request Body:**
  ```json
  {
    "documentId": "doc-789",
    "routingPolicy": "balanced",
    "aiMode": "standard"
  }
  ```
- **SSE Stream Events:**
  - `event: workflow`: Pipeline stage progression (Stage 1 to 13).
  - `event: token`: Incremental token stream.
  - `event: completed`: Full analysis result payload.

### `GET /api/verification/:analysisId`
Retrieves independent second-model verification logs and agreement scoring.

- **Response (200 OK):**
  ```json
  {
    "analysisId": "an-123",
    "primaryModel": "groq/llama-3.1-8b-instant",
    "verifierModel": "openrouter/anthropic/claude-3.5-haiku",
    "overallAgreementScore": 0.92,
    "verifiedFindings": 8,
    "unsupportedFindings": 0
  }
  ```

---

## 5. RAG ContractGuard AI Assistant

### `POST /api/assistant/chat`
Answers questions about contracts or general legal concepts. Classifies query into `GENERAL_KNOWLEDGE` vs `SELECTED_CONTRACT` vs `PORTFOLIO`.

- **Request Body:**
  ```json
  {
    "conversationId": "conv-101",
    "message": "What is AI?",
    "contractId": null,
    "preferredLanguage": "es"
  }
  ```
- **Response (200 OK):**
  ```json
  {
    "message": {
      "id": "msg-202",
      "role": "assistant",
      "content": "La inteligencia artificial (IA) es el campo de la informática...",
      "responseLanguage": "es",
      "citations": [],
      "suggestedFollowUps": ["¿Cuáles son los riesgos legales de la IA?"]
    }
  }
  ```

---

## 6. Review & Approvals Governance

### `POST /api/review/decision`
Records a formal legal review decision with Separation-of-Duties enforcement.

- **Request Body:**
  ```json
  {
    "analysisId": "an-123",
    "findingId": "find-5",
    "decision": "APPROVED",
    "notes": "Verified source clause in Section 14. Limitation of liability accepted.",
    "modifiedSeverity": null
  }
  ```
- **Response (200 OK):** Returns updated finding and review decision record.

---

## 7. Member Administration & Roles (Admin Only)

### `GET /api/admin/users`
Lists organization members. Requires `members.view` permission.

### `POST /api/admin/users`
Invites or provisions a new user with a specific role (`STANDARD_USER`, `LEGAL_REVIEWER`, or `ORGANIZATION_ADMIN`). Requires `members.invite`.

### `PATCH /api/admin/users/:id/role`
Updates a member's role. Enforces organization boundary and blocks privilege escalation to `SUPER_ADMIN`.
