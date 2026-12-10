import crypto from 'crypto';
import path from 'path';
import dotenv from 'dotenv';
import { z } from 'zod';
import { RoutingPolicy, SelectionMode } from '../../../shared/types.ts';

dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  MONGODB_URI: z.string().optional().default(''),
  JWT_SECRET: z.string().optional().default(''),
  JWT_EXPIRES_IN: z.string().default('1d'),
  ADMIN_REGISTRATION_CODE: z.string().optional().default(''),
  REVIEWER_REGISTRATION_CODE: z.string().optional().default(''),
  CORS_ORIGIN: z.string().optional().default(''),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().optional().default('gemini-2.5-flash'),
  GROQ_API_KEY: z.string().optional().default(''),
  GROQ_MODEL: z.string().optional().default('openai/gpt-oss-120b'),
  OPENROUTER_API_KEY: z.string().optional().default(''),
  OPENROUTER_MODEL: z.string().optional().default('openai/gpt-4o-mini'),
  OLLAMA_BASE_URL: z.string().optional().default(''),
  OLLAMA_MODEL: z.string().optional().default('llama3.1:8b'),
  DEFAULT_ROUTING_MODE: z.enum(['AUTO', 'MANUAL', 'auto', 'manual']).default('AUTO').transform((v) => v.toUpperCase() as 'AUTO' | 'MANUAL'),
  AI_DEFAULT_MODE: z.enum(['auto', 'manual', 'AUTO', 'MANUAL']).default('auto').transform((v) => v.toLowerCase() as SelectionMode),
  AI_ROUTING_POLICY: z
    .enum(['balanced', 'accuracy_optimized', 'cost_optimized', 'privacy_optimized'])
    .default('balanced'),
  AI_FALLBACK_ENABLED: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? process.env.NODE_ENV !== 'test' : v === 'true'))
    .default(process.env.NODE_ENV !== 'test'),
  COMPLEXITY_LOW_MAX: z.coerce.number().int().min(10).max(60).default(35),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  AI_TIMEOUT_MS: z.coerce.number().int().min(5000).max(180000).default(45000),
  MAX_LLM_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(5),
  DEFAULT_MONTHLY_AI_BUDGET: z.coerce.number().min(0).default(50),
  NLP_SERVICE_URL: z.string().optional().default('http://127.0.0.1:8001'),
  EMBEDDING_MODEL: z.string().optional().default('gemini-embedding-2'),
  UPLOAD_MAX_SIZE_MB: z.coerce.number().min(1).max(50).default(20),
  UPLOAD_DIR: z.string().default('uploads'),
  RAZORPAY_KEY_ID: z.string().optional().default(''),
  RAZORPAY_KEY_SECRET: z.string().optional().default(''),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(''),
  PAYMENT_MODE: z.enum(['test', 'live', 'TEST', 'LIVE']).default('test').transform((v) => v.toLowerCase() as 'test' | 'live'),
  APP_URL: z.string().optional().default(''),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Environment validation warning:', parsed.error.flatten().fieldErrors);
}

const rawEnv = parsed.success ? parsed.data : EnvSchema.parse({});

// Ephemeral in-memory fallback JWT secret when JWT_SECRET is unset (never hardcoded)
const runtimeJwtSecret =
  rawEnv.JWT_SECRET && rawEnv.JWT_SECRET.trim().length >= 16
    ? rawEnv.JWT_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

export const env = {
  ...rawEnv,
  JWT_SECRET: runtimeJwtSecret,
  JWT_SECRET_IS_EPHEMERAL: !rawEnv.JWT_SECRET || rawEnv.JWT_SECRET.trim().length < 16,
  UPLOAD_DIR_ABS: path.resolve(process.cwd(), rawEnv.UPLOAD_DIR || 'uploads'),
  DATA_DIR_ABS: path.resolve(process.cwd(), '.data'),
  DEFAULT_ROUTING_POLICY: rawEnv.AI_ROUTING_POLICY as RoutingPolicy,
  DEFAULT_AI_MODE: rawEnv.AI_DEFAULT_MODE as SelectionMode,
};

export function getProviderConfigStatus() {
  return {
    gemini: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0),
    groq: Boolean(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim().length > 0),
    openrouter: Boolean(
      process.env.OPENROUTER_API_KEY && process.env.OPENROUTER_API_KEY.trim().length > 0
    ),
    ollama: Boolean(process.env.OLLAMA_BASE_URL && process.env.OLLAMA_BASE_URL.trim().length > 0),
  };
}

export function getRegistrationPolicy() {
  return {
    requiresAdminCode: Boolean(process.env.ADMIN_REGISTRATION_CODE?.trim()),
    requiresReviewerCode: Boolean(process.env.REVIEWER_REGISTRATION_CODE?.trim()),
  };
}
