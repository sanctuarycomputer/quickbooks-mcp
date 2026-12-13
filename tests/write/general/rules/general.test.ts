// Sanctuary Computer (quickbooks-mcp-442): general.cases.ts through every judge.
import { describe, it } from '@jest/globals';
import { CASES, LOOKUPS } from './general.cases.js';
import { check, checkLookup } from './rig.js';

describe('the rules about the record itself (442)', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => check(c));
  it.each(LOOKUPS.map((l) => [l.name, l] as const))('unread: %s', (_name, l) => checkLookup(l));
});
