import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { env } from '../config/env.ts';
import { logger } from '../utils/logger.ts';
import { MongooseModels } from '../models/mongooseModels.ts';
import {
  AIWorkflowRecord,
  AuditLogRecord,
  ContractAnalysisRecord,
  DisagreementRecord,
  DocumentRecord,
  EvaluationScenarioResult,
  PricingModelConfig,
  ProviderId,
  ReviewRecord,
  RoutingDecisionRecord,
  RoutingPolicy,
  SelectionMode,
  UsageRecord,
  UserDTO,
  VerificationResultRecord,
} from '../../../shared/types.ts';
import { getDefaultPricingEntries, resetRuntimePricing } from '../ai/usage/pricingConfig.ts';

export interface StoredUser extends UserDTO {
  passwordHash: string;
}

export interface AIExecutionRecord {
  id: string;
  workflowId?: string | null;
  analysisId?: string | null;
  provider: ProviderId;
  model: string;
  operation: string;
  role: 'PRIMARY' | 'VERIFIER' | 'ADJUDICATOR' | 'COMPARE' | 'EVAL';
  status: 'SUCCESS' | 'FAILED' | 'TIMEOUT' | 'VALIDATION_FAILED';
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  estimatedCostUsd: number | null;
  retryCount: number;
  errorCode?: string | null;
  errorMessage?: string | null;
  isEvaluation?: boolean;
  createdAt: string;
}

export interface ReportRecord {
  id: string;
  analysisId: string;
  documentId: string;
  ownerId: string;
  reportType: string;
  title: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface EvaluationRunRecord {
  id: string;
  runByUserId: string;
  scenarios: EvaluationScenarioResult[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    notRun: number;
  };
  createdAt: string;
}

export interface ModelComparisonRecord {
  id: string;
  userId: string;
  promptExcerpt: string;
  results: Array<{
    provider: ProviderId;
    model: string;
    status: string;
    latencyMs: number;
    output: string | null;
    error?: string | null;
    inputTokens: number | null;
    outputTokens: number | null;
    estimatedCostUsd: number | null;
  }>;
  createdAt: string;
}

export interface PromptVersionRecord {
  id: string;
  promptKey: string;
  version: string;
  sha256: string;
  systemTemplate: string;
  createdAt: string;
}

export interface CacheEntryRecord {
  id: string;
  cacheKey: string;
  value: unknown;
  expiresAt: string;
  createdAt: string;
}

export interface SystemConfigRecord {
  id: string;
  defaultAiMode: SelectionMode;
  defaultRoutingPolicy: RoutingPolicy;
  monthlyBudgetUsd: number;
  fallbackEnabled: boolean;
  fallbackConfiguredByUser?: boolean;
  maxRetries: number;
  idempotencyKeys: Record<string, string>;
  updatedAt: string;
}

interface DBShape {
  users: StoredUser[];
  documents: DocumentRecord[];
  analyses: ContractAnalysisRecord[];
  workflows: AIWorkflowRecord[];
  executions: AIExecutionRecord[];
  verifications: VerificationResultRecord[];
  disagreements: DisagreementRecord[];
  reviews: ReviewRecord[];
  reports: ReportRecord[];
  usage: UsageRecord[];
  auditLogs: AuditLogRecord[];
  evaluationRuns: EvaluationRunRecord[];
  modelComparisons: ModelComparisonRecord[];
  promptVersions: PromptVersionRecord[];
  cacheEntries: CacheEntryRecord[];
  routingDecisions: RoutingDecisionRecord[];
  pricingConfigs: PricingModelConfig[];
  systemConfig: SystemConfigRecord;
}

const DEFAULT_DB: DBShape = {
  users: [],
  documents: [],
  analyses: [],
  workflows: [],
  executions: [],
  verifications: [],
  disagreements: [],
  reviews: [],
  reports: [],
  usage: [],
  auditLogs: [],
  evaluationRuns: [],
  modelComparisons: [],
  promptVersions: [],
  cacheEntries: [],
  routingDecisions: [],
  pricingConfigs: getDefaultPricingEntries(),
  systemConfig: {
    id: 'global',
    defaultAiMode: env.DEFAULT_AI_MODE,
    defaultRoutingPolicy: env.DEFAULT_ROUTING_POLICY,
    monthlyBudgetUsd: env.DEFAULT_MONTHLY_AI_BUDGET,
    fallbackEnabled: env.AI_FALLBACK_ENABLED,
    maxRetries: env.AI_MAX_RETRIES,
    idempotencyKeys: {},
    updatedAt: new Date().toISOString(),
  },
};

export type CollectionName = Exclude<keyof DBShape, 'systemConfig'>;

const MONGO_MODEL_MAP: Record<CollectionName, mongoose.Model<any>> = {
  users: MongooseModels.User,
  documents: MongooseModels.Document,
  analyses: MongooseModels.ContractAnalysis,
  workflows: MongooseModels.AIWorkflow,
  executions: MongooseModels.AIExecution,
  verifications: MongooseModels.VerificationResult,
  disagreements: MongooseModels.Disagreement,
  reviews: MongooseModels.Review,
  reports: MongooseModels.Report,
  usage: MongooseModels.Usage,
  auditLogs: MongooseModels.AuditLog,
  evaluationRuns: MongooseModels.EvaluationRun,
  modelComparisons: MongooseModels.ModelComparison,
  promptVersions: MongooseModels.PromptVersion,
  cacheEntries: MongooseModels.CacheEntry,
  routingDecisions: MongooseModels.RoutingDecision,
  pricingConfigs: MongooseModels.PricingConfig,
};

class PersistenceStore {
  private mode: 'mongodb' | 'local-persistent' | 'memory' = 'local-persistent';
  private mongodbStatus: 'CONNECTED' | 'NOT_CONFIGURED' | 'CONNECTION_ERROR' = 'NOT_CONFIGURED';
  private mongodbError: string | null = null;
  private dbFilePath: string;
  private data: DBShape;
  private initialized = false;
  private flushTimer: NodeJS.Timeout | null = null;
  private dirty = false;

  constructor() {
    this.dbFilePath = path.join(env.DATA_DIR_ABS, 'contractguard-db.json');
    this.data = structuredClone(DEFAULT_DB);
    if (typeof process !== 'undefined' && typeof process.once === 'function') {
      process.once('beforeExit', () => this.flushSync());
    }
  }

  async init(options?: { inMemoryOnly?: boolean }) {
    if (this.initialized) return;

    if (options?.inMemoryOnly || process.env.NODE_ENV === 'test') {
      this.mode = 'memory';
      this.mongodbStatus = env.MONGODB_URI ? 'CONNECTION_ERROR' : 'NOT_CONFIGURED';
      this.data = structuredClone(DEFAULT_DB);
      this.initialized = true;
      return;
    }

    const mongoUri = process.env.MONGODB_URI?.trim() || env.MONGODB_URI?.trim() || '';
    if (mongoUri.length > 0) {
      try {
        await mongoose.connect(mongoUri, {
          serverSelectionTimeoutMS: 5000,
        });
        this.mode = 'mongodb';
        this.mongodbStatus = 'CONNECTED';
        this.mongodbError = null;
        this.initialized = true;
        logger.info('Connected to MongoDB via Mongoose');
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'MongoDB connection error';
        this.mongodbStatus = 'CONNECTION_ERROR';
        this.mongodbError = msg;
        logger.info('MongoDB unavailable; using persistent local repository fallback', {
          status: 'CONNECTION_ERROR',
        });
      }
    } else {
      this.mongodbStatus = 'NOT_CONFIGURED';
    }

    this.mode = 'local-persistent';
    this.ensureLocalFile();
    this.initialized = true;
  }

  private ensureLocalFile() {
    if (!fs.existsSync(env.DATA_DIR_ABS)) {
      fs.mkdirSync(env.DATA_DIR_ABS, { recursive: true });
    }
    if (fs.existsSync(this.dbFilePath)) {
      try {
        const raw = fs.readFileSync(this.dbFilePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<DBShape>;
        const parsedConfig = parsed.systemConfig || ({} as Partial<SystemConfigRecord>);
        this.data = {
          ...structuredClone(DEFAULT_DB),
          ...parsed,
          systemConfig: {
            ...structuredClone(DEFAULT_DB.systemConfig),
            ...parsedConfig,
            fallbackEnabled: parsedConfig.fallbackConfiguredByUser
              ? Boolean(parsedConfig.fallbackEnabled)
              : env.AI_FALLBACK_ENABLED,
          },
        };
      } catch {
        this.data = structuredClone(DEFAULT_DB);
        this.flushSync();
      }
    } else {
      this.flushSync();
    }
  }

  flushSync() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.mode !== 'local-persistent') return;
    this.dirty = false;
    const tmpPath = `${this.dbFilePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.data), 'utf-8');
    fs.renameSync(tmpPath, this.dbFilePath);
  }

  private flush() {
    if (this.mode !== 'local-persistent') return;
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.dirty) this.flushSync();
    }, 50);
    this.flushTimer.unref?.();
  }

  resetForTest() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.dirty = false;
    this.data = structuredClone(DEFAULT_DB);
    this.mode = 'memory';
    this.initialized = true;
  }

  getDatabaseStatus() {
    const uri = process.env.MONGODB_URI?.trim() || env.MONGODB_URI?.trim() || '';
    return {
      mode: this.mode,
      mongodbConfigured: Boolean(uri.length > 0),
      mongodbStatus: this.mongodbStatus,
      mongodbError: this.mongodbError,
    };
  }

  async reconnectMongoDB() {
    const uri = process.env.MONGODB_URI?.trim() || env.MONGODB_URI?.trim() || '';
    if (!uri) {
      this.mongodbStatus = 'NOT_CONFIGURED';
      this.mongodbError = 'MONGODB_URI is not set.';
      return this.getDatabaseStatus();
    }
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      this.mode = 'mongodb';
      this.mongodbStatus = 'CONNECTED';
      this.mongodbError = null;
      logger.info('Reconnected to MongoDB via Mongoose');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MongoDB connection error';
      this.mongodbStatus = 'CONNECTION_ERROR';
      this.mongodbError = msg;
    }
    return this.getDatabaseStatus();
  }

  newId(): string {
    return crypto.randomUUID();
  }

  private normalizeDoc<T>(doc: any): T {
    if (!doc) return doc;
    const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
    if (obj._id && !obj.id) {
      obj.id = String(obj._id);
    }
    delete obj._id;
    delete obj.__v;
    if (obj.createdAt instanceof Date) obj.createdAt = obj.createdAt.toISOString();
    if (obj.updatedAt instanceof Date) obj.updatedAt = obj.updatedAt.toISOString();
    return obj as T;
  }

  async findAll<K extends CollectionName>(
    collection: K,
    filter?: (item: DBShape[K][number]) => boolean
  ): Promise<DBShape[K]> {
    if (this.mode === 'mongodb') {
      const docs = await MONGO_MODEL_MAP[collection].find({}).sort({ createdAt: -1 }).lean();
      const normalized = docs.map((d) => this.normalizeDoc<DBShape[K][number]>(d));
      return (filter ? normalized.filter(filter) : normalized) as DBShape[K];
    }
    const list = [...this.data[collection]].sort((a: any, b: any) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
    return (filter ? list.filter(filter) : list) as DBShape[K];
  }

  async findById<K extends CollectionName>(
    collection: K,
    id: string
  ): Promise<DBShape[K][number] | null> {
    if (this.mode === 'mongodb') {
      const doc = await MONGO_MODEL_MAP[collection].findById(id).lean();
      return doc ? this.normalizeDoc<DBShape[K][number]>(doc) : null;
    }
    const found = (this.data[collection] as any[]).find((item) => item.id === id);
    return found ? structuredClone(found) : null;
  }

  async findOne<K extends CollectionName>(
    collection: K,
    predicate: (item: DBShape[K][number]) => boolean
  ): Promise<DBShape[K][number] | null> {
    const all = await this.findAll(collection, predicate);
    return all[0] ?? null;
  }

  async insert<K extends CollectionName>(
    collection: K,
    item: Omit<DBShape[K][number], 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: string;
      updatedAt?: string;
    }
  ): Promise<DBShape[K][number]> {
    const now = new Date().toISOString();
    const id = item.id || this.newId();
    const fullItem = {
      ...item,
      id,
      createdAt: item.createdAt || now,
      updatedAt: item.updatedAt || now,
    } as DBShape[K][number];

    if (this.mode === 'mongodb') {
      const created = await MONGO_MODEL_MAP[collection].create({
        ...fullItem,
        _id: id,
      });
      return this.normalizeDoc<DBShape[K][number]>(created);
    }

    (this.data[collection] as any[]).push(structuredClone(fullItem));
    this.flush();
    return structuredClone(fullItem);
  }

  async updateById<K extends CollectionName>(
    collection: K,
    id: string,
    patch: Partial<DBShape[K][number]>
  ): Promise<DBShape[K][number] | null> {
    const updatedAt = new Date().toISOString();
    if (this.mode === 'mongodb') {
      const doc = await MONGO_MODEL_MAP[collection]
        .findByIdAndUpdate(id, { ...patch, updatedAt }, { new: true })
        .lean();
      return doc ? this.normalizeDoc<DBShape[K][number]>(doc) : null;
    }

    const list = this.data[collection] as any[];
    const idx = list.findIndex((item) => item.id === id);
    if (idx === -1) return null;
    list[idx] = { ...list[idx], ...patch, updatedAt };
    this.flush();
    return structuredClone(list[idx]);
  }

  async deleteById<K extends CollectionName>(collection: K, id: string): Promise<boolean> {
    if (this.mode === 'mongodb') {
      const res = await MONGO_MODEL_MAP[collection].deleteOne({ _id: id });
      return res.deletedCount > 0;
    }
    const list = this.data[collection] as any[];
    const idx = list.findIndex((item) => item.id === id);
    if (idx === -1) return false;
    list.splice(idx, 1);
    this.flush();
    return true;
  }

  getSystemConfig(): SystemConfigRecord {
    return structuredClone(this.data.systemConfig);
  }

  updateSystemConfig(patch: Partial<SystemConfigRecord>): SystemConfigRecord {
    this.data.systemConfig = {
      ...this.data.systemConfig,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.flush();
    return structuredClone(this.data.systemConfig);
  }
}

export const db = new PersistenceStore();
