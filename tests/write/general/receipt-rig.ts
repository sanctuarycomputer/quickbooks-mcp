// Sanctuary Computer (quickbooks-mcp-445): the general fake receipt command as a test drives it, for this ticket's tests and those of the
// general path, settling and undo (433, 443, 444), as receipt-fake.ts is for the categorize fake. Each fake has its own temp directory,
// holding its script and log, removed after the test that made it (the afterEach below registers in each file that imports this one).
// `cmd` is the QBO_WRITE_RECEIPT_CMD value that runs it, with node's own path first, so nothing rests on PATH.
import { afterEach } from '@jest/globals';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import type { WriteConfig } from '../../../src/clients/config.js';
import type { ReceiptDoor } from '../../../src/write/general-receipt.js';
import { createKit } from '../../../src/write/kit.js';

/** A step: a general/receipt-cmd/ vector's file name, an answer, or what the run prints and its exit code. */
export type GeneralStep = string | { answer: unknown } | { raw: string; exit?: number };
export type GeneralScript = Partial<
  Record<'pending' | 'lookup' | 'created' | 'intent' | 'undone' | 'outcome' | 'categorize ping' | 'categorize pending', GeneralStep[]>
>;
export type GeneralLogged = { run: string; request: unknown; refused: boolean };

const FAKE = fileURLToPath(new URL('../../fakes/receipt-cmd-general.mjs', import.meta.url));
const VECTORS = fileURLToPath(new URL('../../fakes/general/receipt-cmd/', import.meta.url));

const live = new Set<string>();
afterEach(() => {
  for (const dir of live) rmSync(dir, { recursive: true, force: true });
  live.clear();
});

/** Every general receipt vector's file name, sorted. */
export const generalVectors = (): string[] => readdirSync(VECTORS).sort();
/** A general receipt vector, parsed. */
export const generalVector = (name: string): Record<string, any> => JSON.parse(readFileSync(join(VECTORS, name), 'utf8'));

/**
 * A fake answering `answers`, step by step for each request; `requests()` is what it was asked, in order. With `meet`, each run waits
 * (up to 10 s) until that many runs are logged before taking its step, so a test's runs overlap for certain.
 */
export function generalFake(answers: GeneralScript = {}, { meet }: { meet?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'qbo-general-fake-'));
  live.add(dir);
  const log = join(dir, 'log.jsonl');
  const script = join(dir, 'script.json');
  writeFileSync(log, '');
  writeFileSync(script, JSON.stringify({ log, answers, meet }));
  const read = (): GeneralLogged[] =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as GeneralLogged);
  return {
    cmd: `${process.execPath} ${FAKE} ${script}`,
    argv: [process.execPath, FAKE, script],
    log: read,
    requests: (): unknown[] => read().map((entry) => entry.request),
  };
}

/** The door to `fake`: a write config running it, and the kit's own spawn. Only the fields the runner reads matter. */
export const doorTo = (fake: { cmd: string }): ReceiptDoor => ({
  cfg: { receiptCmd: fake.cmd, writeLedger: '/ledger/writes.jsonl' } as WriteConfig,
  kit: createKit(),
});
