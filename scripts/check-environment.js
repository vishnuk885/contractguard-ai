#!/usr/bin/env node
const keys = [
  'NODE_ENV',
  'PORT',
  'MONGODB_URI',
  'JWT_SECRET',
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'OPENROUTER_API_KEY',
  'OLLAMA_BASE_URL',
];

console.log('Environment readiness summary (keys masked):');
for (const key of keys) {
  const val = process.env[key];
  const state = val && val.trim().length > 0 ? 'CONFIGURED' : 'NOT_SET';
  console.log(`  ${key}: ${state}`);
}
