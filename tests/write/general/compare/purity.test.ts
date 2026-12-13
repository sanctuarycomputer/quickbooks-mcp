// Sanctuary Computer (quickbooks-mcp-446): nothing in src/write/general/compare sends, reads or registers. Each module
// imports its own folder only, and names none of the runtime's ways out. Read from the syntax tree, so comments never count.
import { describe, it, expect } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import { ROOT } from '../../../helpers/server.js';

const DIR = path.join(ROOT, 'src/write/general/compare');
const OUT = ['fetch', 'WebSocket', 'XMLHttpRequest', 'EventSource', 'process', 'globalThis', 'global', 'require', 'eval', 'Function', 'setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask', 'console', 'Date', 'performance', 'random', 'crypto'];

/** What a module reaches outside its folder: each import or re-export from elsewhere, each `import()`, each name in `OUT`. */
function reaches(text: string): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && !/^\.\/[a-z-]+\.js$/.test(n.moduleSpecifier.text)) out.push(n.moduleSpecifier.text);
    if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && ts.isStringLiteral(n.moduleReference.expression)) out.push(n.moduleReference.expression.text);
    if (n.kind === ts.SyntaxKind.ImportKeyword && ts.isCallExpression(n.parent)) out.push('import()');
    if (ts.isIdentifier(n) && OUT.includes(n.text)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true));
  return out;
}

describe('446: the forms, the self-check and the compare are pure', () => {
  it('the folder holds the four modules, and none reaches outside it', () => {
    const files = fs.readdirSync(DIR).sort();
    expect(files).toEqual(['compare.ts', 'form.ts', 'record.ts', 'self-check.ts']);
    expect(files.flatMap((f) => reaches(fs.readFileSync(path.join(DIR, f), 'utf8')))).toEqual([]);
  });

  it('the scan finds each way out', () => {
    const text = 'import a from "fs";\nimport b from "../../client.js";\nexport * from "node:http";\nawait import("./x.js");\nfetch(process.env.X);\nnew WebSocket(u);\nglobal["x"];\nMath.random();\n// require';
    expect(reaches(text)).toEqual(['fs', '../../client.js', 'node:http', 'import()', 'fetch', 'process', 'WebSocket', 'global', 'random']);
  });

  it.each(OUT)('the scan finds %s on its own', (name) => {
    expect(reaches(`${name};`)).toEqual([name]);
  });

  it('the scan finds an import = require, and a path that leaves the folder however it is spelled (T4-1, T4-2)', () => {
    expect(reaches('import fs = require("fs");')).toEqual(['fs']);
    expect(reaches('import a from "./../client.js";\nimport b from "./x/y.js";\nimport c from "./form.ts";')).toEqual(['./../client.js', './x/y.js', './form.ts']);
    expect(reaches('import { a } from "./record.js";\nexport { b } from "./self-check.js";')).toEqual([]);
  });
});
