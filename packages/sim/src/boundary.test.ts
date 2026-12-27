// The sim runs headless (Node, the game server): no three.js or any other package, only its own files.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SRC = new URL('./', import.meta.url);
const IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g;

describe('sim package boundary', () => {
  it('imports only its own files (tests may also use node: builtins and vitest)', () => {
    const bad: string[] = [];
    for (const f of readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))) {
      const test = f.endsWith('.test.ts');
      for (const [, spec] of readFileSync(new URL(f, SRC), 'utf8').matchAll(IMPORT)) {
        if (spec.startsWith('.') || (test && (spec.startsWith('node:') || spec === 'vitest'))) continue;
        bad.push(`${f}: ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
