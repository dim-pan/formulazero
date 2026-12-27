import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { name: 'server', include: ['src/**/*.test.ts', 'netbench/**/*.test.ts'], setupFiles: ['../../vitest.setup.ts'] } });
