import { defineConfig } from 'vitest/config';

// vitest.setup.ts runs every test from the repo root, so fixture paths like public/track/... resolve anywhere.
export default defineConfig({ test: { projects: ['apps/*', 'packages/*'] } });
