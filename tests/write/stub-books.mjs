// Sanctuary Computer (quickbooks-mcp-298): preload for a spawned write server (spec D9): replaces https.request and https.get before the
// server loads, as tests/fakes/stub-network.ts does in process, so the real guard and backstop wrap it; no socket is opened. QuickBooks
// GETs are answered from the books file QBO_TEST_BOOKS names, by the path under the realm (`purchase/1001`, `preferences`,
// `companyinfo/<realm>`) or, for a query, `query:<entity>` from its decoded statement; a POST from its `post` entry. An entry is a body
// (200), `{ "answer": { status, headers?, body? } }`, or a list of these taken in turn (the last kept). Anything not in the books is
// 404 with get-missing.json's body; a POST with no `post` entry answers 500, so no unscripted send can pass for a sent one. The Stacks token
// GET (STACKS_QBO_URL's host, /api/qbo/access_token) is answered from stacks-token/200-<key>.json, its expires_at an hour from now in whole
// seconds, unless the books' `stacks` entry answers it. Any other host fails the request, as an unreachable one would. Each call is appended
// as one JSON line to QBO_TEST_CALLS.
import { appendFileSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';

const QBO_HOST = 'quickbooks.api.intuit.com';
const FAKES = new URL('../fakes/', import.meta.url);
const books = JSON.parse(readFileSync(process.env.QBO_TEST_BOOKS, 'utf8'));
const callsFile = process.env.QBO_TEST_CALLS;
const taken = new Map();
const json = (name) => JSON.parse(readFileSync(new URL(name, FAKES), 'utf8'));

/** The entry's answer for this use: a list's next item (its last kept), a whole answer, or a body at 200. */
function answerOf(key, entry) {
  let item = entry;
  if (Array.isArray(entry)) {
    const n = taken.get(key) ?? 0;
    taken.set(key, n + 1);
    item = entry[Math.min(n, entry.length - 1)];
  }
  if (item !== null && typeof item === 'object' && 'answer' in item) {
    const a = item.answer;
    return { status: a.status, headers: a.headers ?? {}, body: typeof a.body === 'string' ? a.body : JSON.stringify(a.body ?? {}) };
  }
  return { status: 200, headers: {}, body: JSON.stringify(item) };
}

function stacksToken(path) {
  const key = new URL(path, 'https://stacks.invalid').searchParams.get('enterprise');
  if (books.stacks?.[key] !== undefined) return answerOf(`stacks:${key}`, books.stacks[key]);
  let file;
  try {
    file = json(`stacks-token/200-${key}.json`);
  } catch {
    return { status: 404, headers: {}, body: '{}' };
  }
  const expires = new Date(Math.floor(Date.now() / 1000) * 1000 + 3600_000).toISOString().replace('.000Z', 'Z');
  return { status: file.status, headers: file.headers, body: JSON.stringify({ ...file.body, expires_at: expires }) };
}

const STACKS_HOST = new URL(process.env.STACKS_QBO_URL).hostname;

/** The call's answer, or null for a host the books don't stand for. */
function answer(call) {
  if (call.hostname === STACKS_HOST && (call.path ?? '').startsWith('/api/qbo/access_token?')) return stacksToken(call.path);
  if (call.hostname !== QBO_HOST) return null;
  if (call.method === 'POST') return books.post === undefined ? { status: 500, headers: {}, body: '{}' } : answerOf('post', books.post);
  const url = new URL(call.path ?? '', `https://${QBO_HOST}`);
  const rest = /^\/v3\/company\/[0-9]+\/(.*)$/.exec(url.pathname)?.[1] ?? '';
  const key = rest === 'query' ? `query:${/\bfrom\s+([A-Za-z]+)/i.exec(url.searchParams.get('query') ?? '')?.[1] ?? ''}` : rest;
  const entry = books.qbo?.[key];
  if (entry === undefined) return { status: 404, headers: {}, body: JSON.stringify(json('transactions/faults/get-missing.json')) };
  return answerOf(key, entry);
}

class FakeRequest extends EventEmitter {
  destroyed = false;
  ended = false;
  constructor(call, onResponse) {
    super();
    this.call = call;
    if (onResponse) this.once('response', onResponse);
  }
  setTimeout() {
    return this;
  }
  setNoDelay() {}
  setSocketKeepAlive() {}
  write(chunk) {
    if (chunk !== undefined && chunk !== null) this.call.body += String(chunk);
    return true;
  }
  end(chunk) {
    if (this.ended) return this;
    if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') this.call.body += String(chunk);
    this.ended = true;
    Promise.resolve().then(() => {
      if (this.destroyed) return;
      const a = answer(this.call);
      appendFileSync(callsFile, JSON.stringify({ method: this.call.method, hostname: this.call.hostname, path: this.call.path, body: this.call.body, status: a?.status ?? null }) + '\n');
      if (a === null) return this.emit('error', Object.assign(new Error(`stub-books: no stand-in for ${this.call.hostname}`), { code: 'ECONNREFUSED' }));
      const res = new PassThrough();
      const headers = { 'content-type': 'application/json' };
      for (const [k, v] of Object.entries(a.headers ?? {})) headers[k.toLowerCase()] = v;
      Object.assign(res, { statusCode: a.status, statusMessage: String(a.status), headers, req: this });
      this.emit('response', res);
      res.end(a.body);
    });
    return this;
  }
  destroy(err) {
    this.destroyed = true;
    if (err) this.emit('error', err);
    return this;
  }
  abort() {
    this.destroyed = true;
  }
}

function request(...args) {
  let options = {};
  let cb;
  for (const a of args) {
    if (typeof a === 'function') cb = a;
    else if (typeof a === 'string' || a instanceof URL) {
      const u = new URL(String(a));
      options = { ...options, hostname: u.hostname, port: u.port, path: u.pathname + u.search };
    } else if (a && typeof a === 'object') options = { ...options, ...a };
  }
  const call = { method: options.method ?? 'GET', hostname: options.hostname ?? options.host, path: options.path, body: '' };
  return new FakeRequest(call, cb);
}
https.request = request;
https.get = (...args) => request(...args).end();
http.request = request;
http.get = (...args) => request(...args).end();
syncBuiltinESMExports();
