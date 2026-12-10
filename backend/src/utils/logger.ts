const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk-[A-Za-z0-9\-_]{16,}/g,
  /gsk_[A-Za-z0-9\-_]{16,}/g,
  /rzp_(live|test)_[A-Za-z0-9]{10,}/gi,
  /Bearer\s+[A-Za-z0-9\-_\.]{16,}/gi,
  /mongodb(\+srv)?:\/\/[^@\s]+@/gi,
  /eyJ[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}/g,
];

const SENSITIVE_META_KEY_RE =
  /^(password|passwordHash|newPassword|currentPassword|token|accessToken|refreshToken|secret|jwtSecret|apiKey|geminiApiKey|groqApiKey|openrouterApiKey|authorization|cookie|razorpay_signature|signature|rawBody|extractedText)$/i;

export function redactSecrets(input: string): string {
  let output = input;
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, '[REDACTED]');
  }
  return output;
}

export function sanitizeLogMeta(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactSecrets(value);
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitizeLogMeta(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_META_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeLogMeta(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export const logger = {
  info(message: string, meta?: Record<string, unknown>) {
    const safeMeta = meta ? redactSecrets(JSON.stringify(sanitizeLogMeta(meta))) : '';
    console.log(`[INFO] ${new Date().toISOString()} ${redactSecrets(message)} ${safeMeta}`.trim());
  },
  warn(message: string, meta?: Record<string, unknown>) {
    const safeMeta = meta ? redactSecrets(JSON.stringify(sanitizeLogMeta(meta))) : '';
    console.warn(`[WARN] ${new Date().toISOString()} ${redactSecrets(message)} ${safeMeta}`.trim());
  },
  error(message: string, meta?: Record<string, unknown>) {
    const safeMeta = meta ? redactSecrets(JSON.stringify(sanitizeLogMeta(meta))) : '';
    console.error(`[ERROR] ${new Date().toISOString()} ${redactSecrets(message)} ${safeMeta}`.trim());
  },
};

