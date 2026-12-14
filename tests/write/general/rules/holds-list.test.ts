// Sanctuary Computer (quickbooks-mcp-442): holds-list.cases.ts through every judge.
import { describe, it } from '@jest/globals';
import { CASES, LOOKUPS } from './holds-list.cases.js';
import { check, checkLookup } from './rig.js';

describe('the Stacks holds on list records (442)', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => check(c));
  it.each(LOOKUPS.map((l) => [l.name, l] as const))('lookup: %s', (_name, l) => checkLookup(l));
});
