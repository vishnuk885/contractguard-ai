#!/usr/bin/env node
import fs from 'fs';
import path from 'path';

const dbFile = path.resolve(process.cwd(), '.data/contractguard-db.json');
if (!fs.existsSync(dbFile)) {
  console.log('No local repository snapshot found at .data/contractguard-db.json.');
  process.exit(0);
}

const outDir = path.resolve(process.cwd(), '.data/backups');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dest = path.join(outDir, `contractguard-db-${stamp}.json`);
fs.copyFileSync(dbFile, dest);
console.log(`Backup written to ${dest}`);
