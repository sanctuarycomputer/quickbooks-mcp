// Sanctuary Computer (quickbooks-mcp-436): the reversal holds no state (GC5): each module-level name in `money/reverse/` is a function, or a
// table or refusal frozen when the module loads; nothing a call could write to and a later call read.
import { expect, it } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import { CUSTOMER_LINE, LINKED, MALFORMED, NARROWED } from '../../../../../src/write/general/money/reverse/rows.js';
import { ROOT } from '../../../../helpers/server.js';

const FOLDER = 'src/write/general/money/reverse';

/** `refuse(…)`, which returns a frozen refusal (the frozen check below). */
const isRefusal = (init: ts.Expression, sf: ts.SourceFile): boolean => ts.isCallExpression(init) && init.expression.getText(sf) === 'refuse';
/**
 * `Object.freeze(…)` of an object or array literal whose values are no `new`, no call and no literal of their own: a frozen `Map`, or a
 * literal nested unfrozen, can still be written.
 */
function isFrozenLiteral(init: ts.Expression, sf: ts.SourceFile): boolean {
  if (!ts.isCallExpression(init) || init.expression.getText(sf) !== 'Object.freeze' || init.arguments.length !== 1) return false;
  const [arg] = init.arguments;
  if (!ts.isObjectLiteralExpression(arg) && !ts.isArrayLiteralExpression(arg)) return false;
  let made = false;
  const visit = (n: ts.Node): void => {
    if (ts.isNewExpression(n) || ts.isCallExpression(n) || ts.isObjectLiteralExpression(n) || ts.isArrayLiteralExpression(n)) made = true;
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(arg, visit);
  return !made;
}

/** Each module-level declaration that isn't a function, a frozen value or a refusal made frozen, as `<file>: <text>`. */
function containers(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  for (const statement of sf.statements) {
    // Only these hold no state of their own; a variable statement is read below, any other statement (a class, a re-export, a bare call) is refused.
    if (ts.isImportDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isFunctionDeclaration(statement)) continue;
    if (!ts.isVariableStatement(statement)) {
      out.push(`${file}: ${statement.getText(sf).slice(0, 60)}`);
      continue;
    }
    const kind = statement.declarationList.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const);
    for (const declaration of statement.declarationList.declarations) {
      const init = declaration.initializer;
      const allowed =
        kind === ts.NodeFlags.Const &&
        init !== undefined &&
        (ts.isArrowFunction(init) || ts.isFunctionExpression(init) || isRefusal(init, sf) || isFrozenLiteral(init, sf));
      if (!allowed) out.push(`${file}: ${declaration.getText(sf).slice(0, 60)}`);
    }
  }
  return out;
}

it('no module-level container in money/reverse: only functions and frozen values', () => {
  const files = fs.readdirSync(path.join(ROOT, FOLDER)).filter((name) => name.endsWith('.ts'));
  expect(files.sort()).toEqual(['index.ts', 'rows.ts']);
  expect(files.flatMap((name) => containers(`${FOLDER}/${name}`, fs.readFileSync(path.join(ROOT, FOLDER, name), 'utf8')))).toEqual([]);
});

it('the scan finds a let, a var, a Map and an unfrozen object', () => {
  expect(containers('x.ts', 'let a = 1; var b = 2; const c = new Map(); const d = {}; const e = Object.freeze({}); const f = () => 1; const g = Object.freeze(new Map()); const h = Object.freeze({ m: new Set() }); const i = Object.freeze([make()]); const j = Object.freeze({ m: {} }); const k = Object.freeze([[]]);')).toEqual([
    'x.ts: a = 1',
    'x.ts: b = 2',
    'x.ts: c = new Map()',
    'x.ts: d = {}',
    'x.ts: g = Object.freeze(new Map())',
    'x.ts: h = Object.freeze({ m: new Set() })',
    'x.ts: i = Object.freeze([make()])',
    'x.ts: j = Object.freeze({ m: {} })',
    'x.ts: k = Object.freeze([[]])',
  ]);
});

it('the shared refusals are frozen, their detail too', () => {
  for (const refusal of [NARROWED, CUSTOMER_LINE, MALFORMED, LINKED]) expect([Object.isFrozen(refusal), Object.isFrozen(refusal.detail)]).toEqual([true, true]);
});

it('the scan finds a class with a static list, and passes imports, types and functions (S26)', () => {
  expect(containers('x.ts', "export { a } from './a.js'; export * as all from './b.js';")).toEqual(["x.ts: export { a } from './a.js';", "x.ts: export * as all from './b.js';"]);
  expect(containers('x.ts', 'export class Seen { static list: string[] = []; }')).toEqual(['x.ts: export class Seen { static list: string[] = []; }']);
  expect(containers('x.ts', "import { a } from './a.js'; export type T = number; interface I { a: number } export function f(): number { return 1; }")).toEqual([]);
});
