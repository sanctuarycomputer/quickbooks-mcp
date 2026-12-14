// Sanctuary Computer (quickbooks-mcp-442): what 433 calls (spec A1.1, A1.6), and what the folder may name (A1.2, read from each module's
// syntax tree, so a comment never counts). A1.4, nothing given is changed, is the rig's: every case runs on frozen input.
import { describe, expect, it } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import * as rules from '../../../../src/write/general/rules/index.js';
import { ROOT } from '../../../helpers/server.js';
import * as general from './general.cases.js';
import * as list from './holds-list.cases.js';
import * as money from './holds-money.cases.js';
import * as parts from './line-parts.cases.js';
import { allReads, createWhole, expense, pays, stored, update, type Case, type GeneralWrite, type Reads } from './rig.js';

const { GENERAL_RULES, firstRefusal, missingReads } = rules;

describe('A1.1: the index', () => {
  const NAMES = [
    'judgeEntity',
    'judgeField',
    'judgeClosed',
    'judgeInactive',
    'judgeAccountType',
    'judgeItemAccounts',
    'judgeMasked',
    'judgeLineParts',
    'judgeSize',
    'holdMoney',
    'holdBill',
    'holdCredits',
    'holdVendor',
    'holdAccount',
    'holdCustomer',
    'holdItem',
    'holdDeposit',
  ];
  it('names the seventeen judges in order, each exported by its name, and exports only functions beside the list', () => {
    expect(GENERAL_RULES.map(({ name }) => name)).toEqual(NAMES);
    const exported: Record<string, unknown> = { ...rules };
    for (const { name, judge } of GENERAL_RULES) expect(exported[name]).toBe(judge);
    expect(Object.keys(exported).sort()).toEqual([...NAMES, 'GENERAL_RULES', 'afterWrite', 'byId', 'firstRefusal', 'missingReads'].sort());
    for (const [name, value] of Object.entries(exported)) if (name !== 'GENERAL_RULES') expect(typeof value).toBe('function');
  });

  it('firstRefusal answers the earlier of two refusals, and null for none', () => {
    const write = createWhole('Bill', { void: true, DocNumber: 'Stacks_12' });
    expect(firstRefusal(write, allReads('Bill'))).toEqual({ reason: 'write:field', detail: { case: 'field', field: 'void' } });
    expect(firstRefusal(createWhole('Bill'), allReads('Bill'))).toBeNull();
  });
});

const FOLDER = path.join(ROOT, 'src/write/general/rules');
const MODULES = fs.readdirSync(FOLDER).sort();
const ALLOWED = [...MODULES.map((name) => `./${name.replace(/\.ts$/, '.js')}`), '../../rules.js', '../../canonical.js', '../../../helpers/name-fold.js'];
const BANNED = ['Date', 'process', 'globalThis', 'fetch', 'require'];

/** What a module may not name: a load of anything outside `ALLOWED`, a clock, the process, the network, and `Math` but for `Math.round`. */
function finds(source: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!ALLOWED.includes(node.moduleSpecifier.text)) found.push(`loads ${node.moduleSpecifier.text}`);
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) {
      if (!ALLOWED.includes(node.moduleReference.expression.text)) found.push(`loads ${node.moduleReference.expression.text}`);
    }
    if (node.kind === ts.SyntaxKind.ImportKeyword && ts.isCallExpression(node.parent)) found.push('loads at run time');
    if (ts.isIdentifier(node) && BANNED.includes(node.text)) found.push(node.text);
    if (ts.isIdentifier(node) && node.text === 'Math' && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name.text === 'round')) found.push('Math');
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('module.ts', source, ts.ScriptTarget.Latest, true));
  return found;
}

describe('A1.2: the folder loads and names only what a pure rule needs', () => {
  it.each(MODULES)('%s', (name) => expect(finds(fs.readFileSync(path.join(FOLDER, name), 'utf8'))).toEqual([]));
  it.each([
    ['an import of the client', 'import { client } from "../../client.js";', ['loads ../../client.js']],
    ['an import at run time', 'const c = await import("./types.js");', ['loads at run time']],
    ['a new Date()', 'const now = new Date();', ['Date']],
    ['a Math.random()', 'const r = Math.random();', ['Math']],
    ['a globalThis.fetch', 'globalThis.fetch("x");', ['globalThis', 'fetch']],
    ['a process.env', 'const x = process.env.X;', ['process']],
    ['a require()', 'const f = require("fs");', ['require']],
    ['an import-equals', 'import f = require("fs");', ['loads fs']],
    ['a Math.round, which passes', 'const r = Math.round(1.5);', []],
  ])('finds %s', (_name, source, expected) => expect(finds(source)).toEqual(expected));
});

const BY_ID = ['accounts', 'linkedBills', 'stacksBills'];

/** 433's loop: start with the caller's own `confirmed`, and give only what `missingReads` lists until it lists nothing. */
function fed(write: GeneralWrite, all: Reads): { reads: Reads; asked: string[] } {
  let reads: Reads = all.confirmed === undefined ? {} : { confirmed: all.confirmed };
  const asked: string[] = [];
  for (let turn = 0; turn < 10; turn += 1) {
    const missing = missingReads(write, reads);
    if (missing.length === 0) return { reads, asked };
    for (const { read, ids } of missing) {
      asked.push(...(BY_ID.includes(read) ? ids.map((id) => `${read} ${id}`) : [read]));
      const source: unknown = all[read];
      if (source instanceof Map) {
        for (const id of ids) expect(source.has(id)).toBe(true);
        const held = reads[read] as ReadonlyMap<string, unknown> | undefined;
        reads = { ...reads, [read]: new Map<string, unknown>([...(held ?? []), ...ids.map((id): [string, unknown] => [id, source.get(id)])]) };
      } else {
        expect(ids).toEqual([]);
        expect(source).toBeDefined();
        reads = { ...reads, [read]: source };
      }
    }
  }
  // Ten turns and still asking: an assertion, so a loop that never ends fails as one and not as a crash.
  expect({ stillAsking: missingReads(write, reads), asked }).toEqual({ stillAsking: [], asked });
  return { reads, asked };
}

const TABLES = [general, parts, money, list];
type Given = [string, GeneralWrite, Partial<Reads> | undefined];
/** A case, and its clean twin when it has one. */
const both = (c: Case): Given[] => [[c.name, c.write, c.reads], ...(c.clean === undefined ? [] : [[`${c.name}, its clean twin`, c.clean.write, c.clean.reads] as Given])];
const GIVEN: Given[] = [
  ...TABLES.flatMap(({ CASES }) => CASES.flatMap(both)),
  ...TABLES.flatMap(({ LOOKUPS }) => LOOKUPS.filter(({ detail }) => detail.case !== 'unread').map((l): Given => [l.name, l.write, l.reads])),
];

describe('A1.6: missingReads lists all a write needs, and ends', () => {
  it.each(GIVEN)('%s', (_name, write, over) => {
    const all = allReads(write.entity, over);
    expect(firstRefusal(write, fed(write, all).reads)).toEqual(firstRefusal(write, all));
  });

  it('an account QuickBooks has none of is listed once, then refused as missing', () => {
    const write = createWhole('Purchase', { Line: [expense('99'), expense('099')] });
    const { reads, asked } = fed(write, allReads('Purchase'));
    expect(asked).toEqual(['accountingInfoPrefs', 'accounts 10', 'accounts 99']);
    expect(firstRefusal(write, reads)).toEqual({ reason: 'write:stacks-synced', detail: { case: 'missing' } });
  });

  it('a reference that is no id is never listed', () => {
    const write = createWhole('BillPayment', { Line: [pays(100, ['Bill', 'x1'])] });
    const { reads, asked } = fed(write, allReads('BillPayment'));
    expect(asked).toEqual(['accountingInfoPrefs', 'accounts 10']);
    expect(firstRefusal(write, reads)).toEqual({ reason: 'write:stacks-synced', detail: { case: 'reference' } });
  });

  it('a write judgeField refuses lists nothing to read: missingReads stops at a real refusal', () => {
    expect(missingReads(createWhole('Bill', { void: true }), {})).toEqual([]);
  });

  it('a rename of a customer not made asks created, never invoices (T4-11)', () => {
    const write = update('Customer', stored('Customer'), { DisplayName: 'Beta Studio' });
    const { asked } = fed(write, { ...allReads('Customer'), created: { created: false, settled_by: null } });
    expect(asked).toContain('created');
    expect(asked.filter((read) => read.startsWith('invoices'))).toEqual([]);
  });

  it("a phone edit of a customer asks for nothing but the company's close date", () => {
    const write = update('Customer', stored('Customer'), { PrimaryPhone: { FreeFormNumber: '555' } });
    expect(fed(write, allReads('Customer')).asked).toEqual(['accountingInfoPrefs']);
  });
});
