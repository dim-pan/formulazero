import { fileURLToPath } from 'node:url';

// Tests read public/ and scripts/ data and write reports/ by repo-relative path, wherever vitest was started.
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
