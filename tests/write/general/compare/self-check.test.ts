// Sanctuary Computer (quickbooks-mcp-446): the self-check of a built update, contract 1.4 §24 step 8 (design §6.2 step 8).
import { describe, it, expect } from '@jest/globals';
import { updateBody } from '../../../../src/write/general/compare/form.js';
import { CLEAR, type Changes, type UpdateForm } from '../../../../src/write/general/compare/record.js';
import { selfCheck } from '../../../../src/write/general/compare/self-check.js';

const fetched = () => ({
  Id: '6101',
  SyncToken: '5',
  sparse: false,
  TxnDate: '2026-11-10',
  PrivateNote: 'n',
  AccountRef: { value: '36', name: 'Studio Card' },
  Line: [{ Id: '1', Amount: 100 }, { Id: '2', Amount: 20 }],
});
const SAME = { same: true };
const diff = (...fields: string[]) => ({ same: false, fields });
const check = (body: Record<string, unknown>, changes: Changes, form: UpdateForm) => selfCheck({ body, fetched: fetched(), changes, form });

const FULL = () => ({ ...fetched(), PrivateNote: 'new' });
const SPARSE = { Id: '6101', SyncToken: '5', sparse: true, PrivateNote: 'new' };
const NOTE = { PrivateNote: 'new' };
const without = (record: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

describe("446: a body updateBody builds passes its own self-check", () => {
  it.each<[string, Changes, UpdateForm]>([
    ['sparse', NOTE, 'sparse'],
    ['full record', NOTE, 'full-record'],
    ['a clearing update of a sparse entity', { PrivateNote: CLEAR }, 'sparse'],
    ['a clearing update of a full-record entity', { PrivateNote: CLEAR }, 'full-record'],
    ['no change, sparse entity', {}, 'sparse'],
    ['no change, full-record entity', {}, 'full-record'],
  ])('%s', (_case, changes, form) => {
    const built = updateBody({ fetched: fetched(), changes, form, unchanged: 'full-record' });
    expect(built.ok && check(built.body as Record<string, unknown>, built.changes, form)).toStrictEqual(SAME);
  });

  it('keys in another order are the same', () => {
    expect(check({ ...FULL(), AccountRef: { name: 'Studio Card', value: '36' } }, NOTE, 'full-record')).toStrictEqual(SAME);
  });
});

describe('446: the full-record body differs outside the changes', () => {
  it.each<[string, Record<string, unknown>, string]>([
    ['a value changed', { ...FULL(), TxnDate: '2026-11-11' }, 'TxnDate'],
    ['a nested value changed', { ...FULL(), AccountRef: { value: '35', name: 'Studio Card' } }, 'AccountRef'],
    ['a nested key dropped', { ...FULL(), AccountRef: { value: '36' } }, 'AccountRef'],
    ['a nested key renamed', { ...FULL(), AccountRef: { value: '36', nam: 'Studio Card' } }, 'AccountRef'],
    ['a line dropped', { ...FULL(), Line: [{ Id: '1', Amount: 100 }] }, 'Line'],
    ['two lines swapped', { ...FULL(), Line: [{ Id: '2', Amount: 20 }, { Id: '1', Amount: 100 }] }, 'Line'],
    ['a field dropped', without(FULL(), 'TxnDate'), 'TxnDate'],
    ['a nested key added', { ...FULL(), AccountRef: { value: '36', name: 'Studio Card', type: 'x' } }, 'AccountRef'],
    ['a field added', { ...FULL(), Credit: true }, 'Credit'],
    ['the change not made', fetched(), 'PrivateNote'],
    ['the changed field gone', without(FULL(), 'PrivateNote'), 'PrivateNote'],
    ['a field named as a method of Object added', { ...FULL(), toString: 'x' }, 'toString'],
    ['another Id', { ...FULL(), Id: '1' }, 'Id'],
    ['another SyncToken', { ...FULL(), SyncToken: '6' }, 'SyncToken'],
    ['sparse true', { ...FULL(), sparse: true }, 'sparse'],
    ['no sparse', without(FULL(), 'sparse'), 'sparse'],
  ])('%s', (_case, body, field) => {
    expect(check(body, NOTE, 'full-record')).toStrictEqual(diff(field));
  });
});

describe('446: the sparse body differs outside the changes', () => {
  it.each<[string, Record<string, unknown>, string]>([
    ['another field sent, changed', { ...SPARSE, TxnDate: '2026-11-11' }, 'TxnDate'],
    ['another field sent that the record lacks', { ...SPARSE, Credit: true }, 'Credit'],
    ['the change made otherwise', { ...SPARSE, PrivateNote: 'other' }, 'PrivateNote'],
    ['the change left out', without(SPARSE, 'PrivateNote'), 'PrivateNote'],
    ['another Id', { ...SPARSE, Id: '1' }, 'Id'],
    ['no Id', without(SPARSE, 'Id'), 'Id'],
    ['another SyncToken', { ...SPARSE, SyncToken: '6' }, 'SyncToken'],
    ['no SyncToken', without(SPARSE, 'SyncToken'), 'SyncToken'],
  ])('%s', (_case, body, field) => {
    expect(check(body, NOTE, 'sparse')).toStrictEqual(diff(field));
  });

  it('a clearing update sent sparse, which would leave the field as it is', () => {
    const answer = check({ Id: '6101', SyncToken: '5', sparse: true }, { PrivateNote: CLEAR }, 'sparse');
    expect(answer.same ? [] : answer.fields).toContain('sparse');
  });
});

it('446: Id and SyncToken must be in every body, even when the fetched record lacks them (T2-1)', () => {
  for (const key of ['Id', 'SyncToken']) {
    const plain = without(fetched(), key);
    expect(selfCheck({ body: without(FULL(), key), fetched: plain, changes: { PrivateNote: 'new' }, form: 'full-record' })).toStrictEqual(diff(key));
    expect(selfCheck({ body: without(SPARSE, key), fetched: plain, changes: { PrivateNote: 'new' }, form: 'sparse' })).toStrictEqual(diff(key));
    expect(selfCheck({ body: plain, fetched: plain, changes: {}, form: 'full-record' })).toStrictEqual(diff(key));
    expect(selfCheck({ body: plain, fetched: plain, changes: {}, form: 'sparse' })).toStrictEqual(diff(key));
  }
});

it('446: an Id or SyncToken that is undefined is none, as JSON drops it, in the body updateBody builds (T22-1)', () => {
  for (const key of ['Id', 'SyncToken']) {
    const plain = without(fetched(), key);
    for (const form of ['sparse', 'full-record'] as const) {
      const built = updateBody({ fetched: plain, changes: { PrivateNote: 'new' }, form });
      expect(built.ok && selfCheck({ body: built.body, fetched: plain, changes: built.changes, form })).toStrictEqual(diff(key));
    }
    expect(selfCheck({ body: { ...without(FULL(), key), [key]: undefined }, fetched: plain, changes: { PrivateNote: 'new' }, form: 'full-record' })).toStrictEqual(diff(key));
  }
});

it('446: an Id or SyncToken only inherited is none, as JSON leaves it out (T23-1)', () => {
  for (const key of ['Id', 'SyncToken']) {
    const body = Object.assign(Object.create({ [key]: SPARSE[key as 'Id'] }) as Record<string, unknown>, without(SPARSE, key));
    expect(selfCheck({ body, fetched: without(fetched(), key), changes: { PrivateNote: 'new' }, form: 'sparse' })).toStrictEqual(diff(key));
  }
});

it('446: only sparse: true is sparse, not a value that is merely truthy (T2-4)', () => {
  expect(check({ ...SPARSE, sparse: 1 }, { PrivateNote: 'new' }, 'sparse')).toEqual({ same: false, fields: expect.arrayContaining(['sparse']) });
});

it('446: a key is looked up as the record\'s own, never through Object\'s prototype (T2-5)', () => {
  expect(check({ ...FULL(), ...JSON.parse('{"__proto__": {}}') }, { PrivateNote: 'new' }, 'full-record')).toStrictEqual(diff('__proto__'));
  const own = { ...fetched(), toString: 'x' };
  expect(selfCheck({ body: without(own, 'toString'), fetched: own, changes: { toString: CLEAR }, form: 'full-record' })).toStrictEqual(SAME);
});

it('446: a cleared field still in the body is named', () => {
  expect(check(fetched(), { PrivateNote: CLEAR }, 'full-record')).toStrictEqual(diff('PrivateNote'));
});

it('446: an undefined value is no change, so its field must be the fetched one', () => {
  expect(check({ ...FULL(), TxnDate: 'x' }, { ...NOTE, TxnDate: undefined }, 'full-record')).toStrictEqual(diff('TxnDate'));
  expect(check(SPARSE, { ...NOTE, TxnDate: undefined, sparse: undefined }, 'sparse')).toStrictEqual(SAME);
});

it('446: a change naming Id, SyncToken or sparse is refused, whatever the form', () => {
  for (const [change, value] of [['Id', '1'], ['SyncToken', '9'], ['sparse', 'x'], ['sparse', true]] as const) {
    for (const form of ['sparse', 'full-record'] as const) {
      const built = updateBody({ fetched: fetched(), changes: { [change]: value }, form });
      const answer = check((built as { body: Record<string, unknown> }).body, (built as { changes: Changes }).changes, form);
      expect([change, form, answer.same ? [] : answer.fields]).toEqual([change, form, expect.arrayContaining([change])]);
    }
  }
});

it('446: a change naming sparse is refused where the fetched record says nothing of it', () => {
  const plain = without(fetched(), 'sparse');
  const built = updateBody({ fetched: plain, changes: { sparse: false }, form: 'full-record' });
  expect(built.ok && selfCheck({ body: built.body, fetched: plain, changes: built.changes, form: 'full-record' })).toStrictEqual(diff('sparse'));
});

it('446: every field that differs is named, sorted by code unit', () => {
  expect(check({ ...FULL(), TxnDate: 'x', Line: [], b: 1, B: 1 }, NOTE, 'full-record')).toStrictEqual(diff('B', 'Line', 'TxnDate', 'b'));
});
