// Sanctuary Computer (quickbooks-mcp-433): the general path has one door to the receipt command, 445's, whose code this ticket changes
// nothing of (A8.1), and a list of five of the largest intents the path asks for still passes through it (AN6b, spec D9).
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createHash } from 'crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import ts from 'typescript';
import { askPending } from '../../../src/write/general-receipt.js';
import { intentFits, intentFor, PENDING_ITEM_MAX } from '../../../src/write/general/path.js';
import { RECEIPT_MAX_BYTES } from '../../../src/write/receipt-cmd.js';
import { doorTo } from './receipt-rig.js';

// Each call runs the receipt command as a child process, slow on a loaded machine.
jest.setTimeout(30000);

const SRC = new URL('../../../src/write/', import.meta.url);
const sourceOf = (file: string): string => readFileSync(new URL(file, SRC), 'utf8');

describe('one door (A8.1)', () => {
  /** What a file imports, each name with the module it comes from; a module loaded whole, or at run time, as `*`. */
  function imports(text: string): [string, string][] {
    const out: [string, string][] = [];
    const visit = (node: ts.Node): void => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined) {
        const from = (node.moduleSpecifier as ts.StringLiteral).text;
        const named = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
        const names = named !== undefined && (ts.isNamedImports(named) || ts.isNamedExports(named)) ? named.elements.map((one) => (one.propertyName ?? one.name).text) : ['*'];
        out.push(...names.map((name): [string, string] => [name, from]));
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) out.push(['*', node.arguments[0].getText()]);
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true));
    return out;
  }
  const ASKS = /^(runReceipt|spawn|ask[A-Z]\w*)$/;
  const DOOR = '../general-receipt.js';
  /** What asks the receipt command by any other way. */
  const others = (text: string): string[] =>
    imports(text)
      .filter(([name, from]) => from !== DOOR && (ASKS.test(name) || /(receipt-cmd|answers|child_process)/.test(from)))
      .map(([name, from]) => `${name} from ${from}`);
  const FILES = readdirSync(new URL('general/', SRC)).filter((name) => name.endsWith('.ts') && name !== 'guard.ts');

  it('the path’s files ask for receipts through it alone', () => {
    expect(FILES).toEqual(expect.arrayContaining(['path.ts', 'reads.ts', 'send.ts', 'settle.ts']));
    expect(FILES.flatMap((file) => others(sourceOf(`general/${file}`)).map((found) => `${file}: ${found}`))).toEqual([]);
    expect(FILES.filter((file) => imports(sourceOf(`general/${file}`)).some(([, from]) => from === DOOR))).toEqual(expect.arrayContaining(['path.ts', 'reads.ts', 'send.ts', 'settle.ts']));
  });

  it('the check sees another way in', () => {
    expect(others('import { runReceipt } from "../receipt-cmd.js";')).toEqual(['runReceipt from ../receipt-cmd.js']);
    expect(others('import { askPending as p } from "./x.js";')).toEqual(['askPending from ./x.js']);
    expect(others('import * as r from "../receipt-cmd.js"; const a = await import("../answers.js");')).toEqual(['* from ../receipt-cmd.js', '* from "../answers.js"']);
    expect(others('import { askPending } from "../general-receipt.js"; import { own } from "./rules/record.js";')).toEqual([]);
  });

  it.each([
    ['general-receipt.ts', '7c363875c8724b1f7784972e755d5ca113fe2225ff1409788c06964929d683a7'],
    ['receipt-cmd.ts', '5dd68e0c203a3a912e76c6428f06484069ec24741e922f3337e9079c6b297d5b'],
    ['answers.ts', '26406a1d45cca911d8b3f98343d8edb055d8400b66e422f4e356dfe298846ec5'],
  ])('%s is as 433 found it', (file, sha) => {
    expect(createHash('sha256').update(sourceOf(file).replace(/\r\n/g, '\n'), 'utf8').digest('hex')).toBe(sha);
  });
});

describe('five pending items at the bound (AN6b)', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  });

  it('are listed whole', async () => {
    const company = 'sanctuary-computer';
    const keyOf = (n: string): string => `quickbooks-write:${company}:g:vendorcredit:new:0:${n}`;
    const longest = keyOf('9'.repeat(16));
    const intentOf = (size: number) => intentFor('create', 'VendorCredit', null, null, null, { PrivateNote: 'x'.repeat(size) }, 'r');
    // The largest that fits, by halves.
    let [size, over] = [0, PENDING_ITEM_MAX];
    while (over - size > 1) {
      const half = Math.floor((size + over) / 2);
      if (intentFits(company, intentOf(half), longest)) size = half;
      else over = half;
    }
    const items = [999_995, 999_996, 999_997, 999_998, 999_999].map((n) => ({
      intent: { v: '1.4', kind: 'intent', family: 'general', key: keyOf(String(n)), n, at: '2026-12-14T00:00:00.000Z', company, ...intentOf(size) },
      result: 'unknown',
      id_after: '9'.repeat(20),
      sync_token_after: '9'.repeat(20),
      settled_by: 'read',
    }));
    const answer = `${JSON.stringify({ ok: true, intents: items })}\n`;
    // Each item is near its share, so the sum is worth checking.
    expect(Buffer.byteLength(answer)).toBeGreaterThan(5 * (PENDING_ITEM_MAX - 1024));
    expect(Buffer.byteLength(answer)).toBeLessThanOrEqual(RECEIPT_MAX_BYTES);
    dir = mkdtempSync(join(tmpdir(), 'qbo-receipt-door-'));
    writeFileSync(join(dir, 'answer.json'), answer);
    writeFileSync(join(dir, 'cmd.mjs'), 'import { createReadStream } from "node:fs";\nprocess.stdin.resume();\ncreateReadStream(process.argv[2]).pipe(process.stdout);\nprocess.stdin.on("end", () => undefined);\n');
    expect(await askPending(doorTo({ cmd: `${process.execPath} ${join(dir, 'cmd.mjs')} ${join(dir, 'answer.json')}` }), company)).toEqual({ ok: true, intents: items });
  });

  it('the bound is a fifth of what the runner takes', () => {
    expect(PENDING_ITEM_MAX).toBe(Math.floor((RECEIPT_MAX_BYTES - 64) / 5));
  });
});
