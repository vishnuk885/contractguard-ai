#!/usr/bin/env node
import fs from 'fs';
import path from 'path';

const requiredDirs = ['uploads', 'backend/uploads', 'backend/logs', '.data'];
for (const dir of requiredDirs) {
  const abs = path.resolve(process.cwd(), dir);
  if (!fs.existsSync(abs)) {
    fs.mkdirSync(abs, { recursive: true });
    console.log(`Created directory: ${dir}`);
  }
}
console.log('ContractGuardAI workspace directories verified.');
