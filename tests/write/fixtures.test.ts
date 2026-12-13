// Sanctuary Computer (quickbooks-mcp-294): spec A3.1. 292's tool-calls/, tool-results/, receipt-cmd/ and sweep-stamp/ are copied whole
// from Stacksbot's docs/contracts/quickbooks/ and never edited: tests/fakes/manifest.json names every file with the SHA-256 of its text,
// CRLF made LF (a Windows checkout writes CRLF; plan ruling d-20261127-044022509). The byte-for-byte check is verification.md's diff -r.
// quickbooks-mcp-403: contract 1.3 (scripts-355) adds five tool-results/ files and boundaries.json, and three pairs to name-fold.json;
// the manifest names the two copied files too, and its source is the home commit they were copied from.
// quickbooks-mcp-445: contract 1.4's fixtures (scripts-431), docs/contracts/quickbooks-general/ whole, are general/ here (GD5).
import { createHash } from 'crypto';
import { readdirSync, readFileSync, statSync } from 'fs';
import { fileURLToPath } from 'url';

const FAKES = fileURLToPath(new URL('../fakes/', import.meta.url));
const DIRS = ['tool-calls', 'tool-results', 'receipt-cmd', 'sweep-stamp', 'general'];
const FILES = ['name-fold.json', 'boundaries.json'];
const V13 = [
  'tool-results/search_accounts/truncated-rows.json',
  'tool-results/search_purchases/empty.json',
  'tool-results/search_purchases/http-500-warning.json',
  'tool-results/search_purchases/ok-warning.json',
  'tool-results/search_purchases/warning-cut.json',
  'boundaries.json',
];

const lfHash = (file: string): string => createHash('sha256').update(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), 'utf8').digest('hex');

/** Every file under `dir`, as `dir/rel` with `/` separators, sorted. */
function walk(dir: string): string[] {
  const out: string[] = [];
  const go = (rel: string): void => {
    for (const name of readdirSync(FAKES + rel)) {
      const child = `${rel}/${name}`;
      if (statSync(FAKES + child).isDirectory()) go(child);
      else out.push(child);
    }
  };
  go(dir);
  return out.sort();
}

describe('A3.1: the copied fixtures', () => {
  const manifest: { source: string; files: Record<string, string> } = JSON.parse(readFileSync(FAKES + 'manifest.json', 'utf8'));

  it('names the five directories and the two copied files and nothing else', () => {
    expect([...new Set(Object.keys(manifest.files).map((rel) => rel.split('/')[0]))].sort()).toEqual([...DIRS, ...FILES].sort());
    expect(manifest.source).toMatch(/^[0-9a-f]{40}$/);
  });

  it.each(DIRS)('%s/ holds exactly the manifest’s files', (dir) => {
    expect(walk(dir)).toEqual(Object.keys(manifest.files).filter((rel) => rel.startsWith(`${dir}/`)).sort());
  });

  it.each(DIRS)('%s/ files have the manifest’s hashes', (dir) => {
    for (const rel of walk(dir)) expect([rel, lfHash(FAKES + rel)]).toEqual([rel, manifest.files[rel]]);
  });

  it.each(FILES)('%s has the manifest’s hash', (file) => {
    expect([file, statSync(FAKES + file, { throwIfNoEntry: false })?.isFile() ? lfHash(FAKES + file) : 'missing']).toEqual([file, manifest.files[file]]);
  });

  it('holds 292’s receipt vectors and sweep stamps', () => {
    expect(walk('receipt-cmd').length).toBeGreaterThan(0);
    expect(walk('sweep-stamp')).toContain('sweep-stamp/clean.json');
  });

  it('holds contract 1.3’s new files (scripts-355)', () => {
    expect(V13.filter((rel) => !(rel in manifest.files))).toEqual([]);
  });
});
