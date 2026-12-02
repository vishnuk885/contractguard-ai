#!/usr/bin/env node
import { execSync } from 'child_process';

execSync('npx tsx backend/src/seed.ts', { stdio: 'inherit' });
