const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk-[A-Za-z0-9\-_]{16,}/g,
  /gsk_[A-Za-z0-9\-_]{16,}/g,
  /Bearer\s+[A-Za-z0-9\-_\.]{16,}/gi,
  /mongodb(\+srv)?:\/\/[^@\s]+@/gi,
];

export function redactSecrets(input: string): string {
  let output = input;
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, '[REDACTED]');
  }
  return output;
}

export const logger = {
  info(message: string, meta?: Record<string, unknown>) {
    const safeMeta = meta ? redactSecrets(JSON.stringify(meta)) : '';
    console.log(`[INFO] ${new Date().toISOString()} ${redactSecrets(message)} ${safeMeta}`.trim());
  },
  warn(message: string, meta?: Record<string, unknown>) {
    const safeMeta = meta ? redactSecrets(JSON.stringify(meta)) : '';
    console.warn(`[WARN] ${new Date().toISOString()} ${redactSecrets(message)} ${safeMeta}`.trim());
  },
  error(message: string, meta?: Record<string, unknown>) {
    const safeMeta = meta ? redactSecrets(JSON.stringify(meta)) : '';
    console.error(`[ERROR] ${new Date().toISOString()} ${redactSecrets(message)} ${safeMeta}`.trim());
  },
};
