#!/usr/bin/env node
import fs from 'fs';
import path from 'path';

const targets = [
  path.resolve(process.cwd(), 'uploads'),
  path.resolve(process.cwd(), 'backend/uploads'),
];

let removed = 0;
for (const dir of targets) {
  if (!fs.existsSync(dir)) continue;
  for (const file of fs.readdirSync(dir)) {
    if (file === '.gitkeep') continue;
    fs.rmSync(path.join(dir, file), { recursive: true, force: true });
    removed += 1;
  }
}
console.log(`Cleaned ${removed} uploaded artifact(s).`);
