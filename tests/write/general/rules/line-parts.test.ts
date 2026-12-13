// Sanctuary Computer (quickbooks-mcp-442): line-parts.cases.ts through every judge.
import { describe, it } from '@jest/globals';
import { CASES, DETAILS, LOOKUPS } from './line-parts.cases.js';
import { check, checkLookup } from './rig.js';

describe('the parts of a stored line, and the size bound (442)', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => check(c));
  it.each(DETAILS.map((l) => [l.name, l] as const))('detail: %s', (_name, l) => checkLookup(l));
  it.each(LOOKUPS.map((l) => [l.name, l] as const))('unread: %s', (_name, l) => checkLookup(l));
});
