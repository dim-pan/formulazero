import { defineConfig } from 'vitest/config';

// Runs the calibration scripts: npm run fit
export default defineConfig({ test: { include: ['scripts/**/*.fit.ts'], testTimeout: 600000 } });
