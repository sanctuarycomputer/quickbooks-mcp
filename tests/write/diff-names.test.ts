// Sanctuary Computer (quickbooks-mcp-391): cutDiff's table, moved from general/settle.test.ts with the function; every row as it was, and a line's part.
import { describe, expect, it } from '@jest/globals';
import { cutDiff } from '../../src/write/diff-names.js';

describe('cutDiff (433 D8)', () => {
  it.each<[string[], string[]]>([
    [['Line.Amount', 'DocNumber'], ['DocNumber', 'Line.Amount']],
    [['B', 'A', 'B'], ['A', 'B']],
    [[`Line.${'x'.repeat(60)}`], ['Line', 'diff:cut']],
    [['Line.a[b', 'Line.c d'], ['Line', 'diff:cut']],
    [['a[b.c'], ['diff:cut', 'field']],
    [['y'.repeat(65)], ['diff:cut', 'field']],
    [['y'.repeat(64)], ['y'.repeat(64)]],
    [[''], ['diff:cut', 'field']],
    [['Line:1.AccountRef', 'TotalAmt'], ['Line:1.AccountRef', 'TotalAmt']],
  ])('%j is %j', (names, cut) => expect(cutDiff(names)).toEqual(cut));
});
