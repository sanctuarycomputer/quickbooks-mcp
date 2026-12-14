// Sanctuary Computer (quickbooks-mcp-442): holds-money.cases.ts through every judge.
import { describe, expect, it } from '@jest/globals';
import { GENERAL_RULES } from '../../../../src/write/general/rules/index.js';
import { CASES, LOOKUPS, NO_ASK } from './holds-money.cases.js';
import { allReads, check, checkLookup, type Reads } from './rig.js';

describe('the Stacks holds on money records (442)', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => check(c));
  it.each(LOOKUPS.map((l) => [l.name, l] as const))('lookup: %s', (_name, l) => checkLookup(l));
  it.each(NO_ASK.map((n) => [n.name, n] as const))('asks for no Stacks bills: %s', (_name, { write }) => {
    const reads: Reads = { ...allReads(write.entity), stacksBills: undefined };
    const holdCredits = GENERAL_RULES.find(({ name }) => name === 'holdCredits')?.judge;
    expect(holdCredits?.(write, reads)).toBeNull();
  });
});
