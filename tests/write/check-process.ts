// Sanctuary Computer (quickbooks-mcp-298): one tool call in a fresh write server process (spec D9): dist/index.js spawned in write mode
// under the no-network and stub-books preloads, with a world's env and books; it sends initialize and one tools/call, and answers the
// result, the calls the books answered, and the stderr. The server is killed at the answer, or at the limit.
import { spawn } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import { ROOT, startEnv } from '../e2e/helpers.js';

const ENTRY = path.join(ROOT, 'dist', 'index.js');
const preload = (dir: 'fixtures' | 'write', name: string) => ['--import', pathToFileURL(path.join(ROOT, 'tests', dir, name)).href];
const PRELOADS = [...preload('fixtures', 'no-network.mjs'), ...preload('write', 'stub-books.mjs')];

export type Books = { qbo?: Record<string, unknown>; post?: unknown; stacks?: Record<string, unknown> };
export type Call = { method: string; hostname: string; path: string; body: string; status: number };
export type ProcessRun = {
  /** The tools/call result; undefined when none came before the kill. */
  result: any;
  tools?: string[];
  calls: Call[];
  stdout: string;
  stderr: string;
  code: number | null;
  killed: boolean;
  /** `answer` (the result came), `limit`, or `killWhen` (SIGKILL); undefined when the server exited by itself. */
  killedBy?: 'answer' | 'limit' | 'killWhen';
};

const rpc = (id: number, method: string, params: object) => JSON.stringify({ jsonrpc: '2.0', id, method, params });

/**
 * Runs one call: `env` over the start keys and write mode (an undefined key left out), the books written to a temp file. `limitMs` ends
 * the run when no answer comes. `killWhen`, asked every 50 ms while the server runs, kills it with SIGKILL once it answers true, as a
 * server stopped mid-call would be (`killedBy` says which kill ended it).
 */
export async function runInProcess(opts: {
  env: Record<string, string | undefined>;
  books: Books;
  tool: string;
  args: object;
  list?: boolean;
  limitMs?: number;
  killWhen?: () => boolean;
}): Promise<ProcessRun> {
  const dir = mkdtempSync(path.join(tmpdir(), 'qbo-check-process-'));
  try {
    const booksPath = path.join(dir, 'books.json');
    const callsPath = path.join(dir, 'calls.jsonl');
    writeFileSync(booksPath, JSON.stringify(opts.books));
    writeFileSync(callsPath, '');
    const all: Record<string, string | undefined> = {
      PATH: process.env.PATH ?? '',
      SystemRoot: process.env.SystemRoot,
      ...startEnv(),
      QBO_MODE: 'write',
      ...opts.env,
      QBO_TEST_BOOKS: booksPath,
      QBO_TEST_CALLS: callsPath,
    };
    for (const k of Object.keys(all)) if (all[k] === undefined) delete all[k];
    const input = [
      rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check-process', version: '0.0.0' } }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      ...(opts.list === true ? [rpc(2, 'tools/list', {})] : []),
      rpc(3, 'tools/call', { name: opts.tool, arguments: opts.args }),
    ];
    const run = await new Promise<Omit<ProcessRun, 'calls' | 'result' | 'tools'>>((resolve, reject) => {
      const child = spawn(process.execPath, [...PRELOADS, ENTRY], { cwd: ROOT, env: all as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'pipe'] });
      const r = { stdout: '', stderr: '', code: null as number | null, killed: false, killedBy: undefined as ProcessRun['killedBy'] };
      const kill = (by: NonNullable<ProcessRun['killedBy']>) => {
        if (!r.killed && child.exitCode === null) {
          r.killed = true;
          r.killedBy = by;
          child.kill(by === 'killWhen' ? 'SIGKILL' : 'SIGTERM');
        }
      };
      const timer = setTimeout(() => kill('limit'), opts.limitMs ?? 45000);
      const poll = opts.killWhen === undefined ? undefined : setInterval(() => opts.killWhen!() && kill('killWhen'), 50);
      child.stdout.on('data', (d) => {
        r.stdout += d;
        if (lines(r.stdout).some((l) => l.includes('"id":3'))) kill('answer');
      });
      child.stderr.on('data', (d) => (r.stderr += d));
      child.stdin.on('error', () => {});
      child.stdin.write(input.join('\n') + '\n');
      child.on('error', reject);
      child.on('close', (code) => {
        clearTimeout(timer);
        if (poll !== undefined) clearInterval(poll);
        resolve({ ...r, code });
      });
    });
    const messages = lines(run.stdout).flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
    const calls = existsSync(callsPath) ? lines(readFileSync(callsPath, 'utf8')).map((l) => JSON.parse(l) as Call) : [];
    return {
      ...run,
      result: messages.find((m) => m.id === 3)?.result,
      tools: messages.find((m) => m.id === 2)?.result?.tools?.map((t: any) => t.name),
      calls,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const lines = (s: string) => s.split(/\r?\n/).filter((l) => l !== '');

/** A QuickBooks call as `METHOD path`, the realm and query left out (a query as `GET query:<entity>`). */
export const qboOf = (c: Call): string => {
  const url = new URL(c.path, 'https://quickbooks.api.intuit.com');
  const rest = /^\/v3\/company\/[0-9]+\/(.*)$/.exec(url.pathname)?.[1] ?? '';
  if (rest === 'query') return `GET query:${/\bfrom\s+([A-Za-z]+)/i.exec(url.searchParams.get('query') ?? '')?.[1] ?? ''}`;
  return `${c.method} ${rest}`;
};
