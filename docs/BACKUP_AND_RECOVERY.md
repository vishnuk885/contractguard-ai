# Backup and Recovery Strategy — ContractGuardAI

ContractGuardAI supports two operational persistence modes via `backend/src/db/store.ts`:
1. **MongoDB (`MONGODB_URI` configured):** Primary production store backed by Mongoose schemas in `backend/src/models/mongooseModels.ts`.
2. **Local Persistent Repository (`.data/contractguard-db.json`):** Automatic fallback when `MONGODB_URI` is unset or unreachable, paired with uploaded binary storage in `uploads/`.

> **Important:** Docker named volumes (`mongodb_data`, `app_uploads`, `app_data`) provide container restart durability, **not** off-host disaster backups. Store encrypted backups outside the runtime host.

---

## 1. Retention & Backup Schedule

| Data Asset | Source Location | Recommended Frequency | Retention Window | Encryption |
|---|---|---|---|---|
| MongoDB Collections (31 collections) | MongoDB Atlas / `mongodb` container | Automated daily snapshot + hourly oplog/PITR | 30 days daily, 12 monthly | AES-256 at rest + TLS in transit |
| Local JSON Store (fallback mode) | `.data/contractguard-db.json` | Before every upgrade + daily cron | 14 rolling snapshots | Encrypted archive storage |
| Uploaded Contract Files | `uploads/` (`UPLOAD_DIR`) | Daily incremental sync (`rsync` / object store) | Match org `retentionDays` (default 365 days) | Encrypted volume / S3 SSE |
| Environment & Secrets | Deployment secret manager | Versioned per rotation | Previous 2 versions audited | Secret Vault / KMS |

---

## 2. Creating Backups

### MongoDB Backup (`mongodump`)
```bash
# Containerized MongoDB dump
docker compose exec -T mongodb mongodump \
  --db=contractguard \
  --archive \
  --gzip > "backup-contractguard-$(date +%Y%m%d-%H%M%S).archive.gz"
```

### Local JSON Repository Snapshot
ContractGuardAI includes `scripts/backup-database.js`, which copies `.data/contractguard-db.json` into timestamped snapshots under `.data/backups/`:
```bash
node scripts/backup-database.js
```

### Uploaded Contract Files Backup
```bash
tar -czf "uploads-backup-$(date +%Y%m%d-%H%M%S).tar.gz" uploads/
```

---

## 3. Restoration Procedures

### Restoring MongoDB
```bash
docker compose stop app
docker compose exec -T mongodb mongorestore \
  --drop \
  --archive \
  --gzip < backup-contractguard-YYYYMMDD-HHMMSS.archive.gz
docker compose start app
curl -fsS http://localhost:3000/api/health/ready
```

### Restoring Local Persistent Fallback Store
1. Gracefully stop the application (`SIGTERM` flushes pending writes via `db.close()` in `server.ts`).
2. Restore the snapshot file atomically:
   ```bash
   cp .data/backups/contractguard-db-YYYY-MM-DDTHH-MM-SS-SSSZ.json .data/contractguard-db.json
   ```
3. Restore matching `uploads/` files if contract binaries are referenced by `storagePath`.
4. Start the server (`npm run start`) and verify `GET /api/health/ready`.

---

## 4. Secret Rotation & Key Compromise Recovery

1. **JWT Secret Rotation (`JWT_SECRET`):**
   - Updating `JWT_SECRET` invalidates all existing session tokens cleanly on next verification without deleting user accounts, contracts, or audit logs.
2. **AI Provider Keys (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`):**
   - Replace compromised keys in runtime secret manager and restart the app. Inspect `auditLogs` and `usage` tables for unauthorized spikes.
3. **Razorpay Credentials (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`):**
   - Rotate keys in Razorpay Dashboard and backend env simultaneously so HMAC-SHA256 verification stays synchronized.

---

## 5. Graceful Shutdown & Crash Recovery

- **HTTP & DB Shutdown (`server.ts`, `backend/src/db/store.ts`):** Handles `SIGTERM` and `SIGINT` by closing incoming HTTP sockets, closing Vite dev middlewares if active, flushing any dirty JSON state synchronously (`flushSync()`), and disconnecting Mongoose cleanly before exiting.
- **Interrupted AI Workflows:** Long-running analyses update `analyses.status` and `workflows.overallStatus` per stage; failed or aborted runs are persisted without corrupting previously completed analyses or uploaded contracts.
- **Idempotency:** Payment capture (`verifyPaymentAndActivateSubscription`) and webhook processing (`processRazorpayWebhook`) guard against duplicate invoicing or double subscription activation using `payment.status === 'CAPTURED'` and `webhookEvents.eventKey` checks.

---

## 6. Recovery Testing Cadence

- Verify quarterly restoration into an isolated staging environment by restoring a `.archive.gz` or `.json` snapshot, confirming user login, contract download, existing analyses, and `/api/health/ready` HTTP `200`.
