// Sanctuary Computer (quickbooks-mcp-298): the ledger-backed fake receipt command as a test drives it (spec D9). Each fake gets its own
// temp directory holding its script, log, ledger and marker, removed after the test; `cmd` is the QBO_WRITE_RECEIPT_CMD value that runs it,
// node's own path first, and `env` the QBO_WRITE_LEDGER it reads.
import { afterEach } from '@jest/globals';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';

export type LedgerStep = { answer: unknown } | null;
export type LedgerScript = {
  /** The `at` of every line the fake appends. */
  now?: string;
  answers?: Partial<Record<'pending' | 'ping' | 'outcome', LedgerStep[]>>;
  /** Marks the Nth `outcome`: it appends, writes the marker, and never answers. */
  holdOutcome?: number;
};

export const LEDGER_FAKE_PATH = fileURLToPath(new URL('../fakes/receipt-ledger.mjs', import.meta.url));

const live = new Set<{ done(): void }>();
afterEach(() => {
  for (const fake of [...live]) fake.done();
});

/** A ledger fake over `lines` (or text, for a torn or malformed ledger). */
export function ledgerFake(lines: readonly unknown[] | string = [], opts: LedgerScript = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'qbo-receipt-ledger-'));
  const log = join(dir, 'log.jsonl');
  const ledger = join(dir, 'writes.jsonl');
  const marker = join(dir, 'held.json');
  const scriptPath = join(dir, 'script.json');
  const text = typeof lines === 'string' ? lines : lines.map((l) => `${JSON.stringify(l)}\n`).join('');
  if (text !== '') writeFileSync(ledger, text);
  const script = {
    log,
    now: opts.now ?? '2026-11-18T15:00:00.000Z',
    answers: opts.answers ?? {},
    ...(opts.holdOutcome === undefined ? {} : { hold: { outcome: opts.holdOutcome, marker } }),
  };
  writeFileSync(scriptPath, JSON.stringify(script));
  const fake = {
    dir,
    ledger,
    marker,
    cmd: `${process.execPath} ${LEDGER_FAKE_PATH} ${scriptPath}`,
    argv: [process.execPath, LEDGER_FAKE_PATH, scriptPath],
    env: { QBO_WRITE_LEDGER: ledger },
    /** The ledger's lines now. */
    lines: (): Array<Record<string, any>> =>
      existsSync(ledger) ? readFileSync(ledger, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l)) : [],
    requests: (): unknown[] => {
      try {
        return readFileSync(log, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l).request);
      } catch {
        return [];
      }
    },
    /** The held run's pid, once its marker is whole; null before. */
    heldPid: (): number | null => (existsSync(marker) ? (JSON.parse(readFileSync(marker, 'utf8')).pid as number) : null),
    done(): void {
      live.delete(fake);
      rmSync(dir, { recursive: true, force: true });
    },
  };
  live.add(fake);
  return fake;
}
