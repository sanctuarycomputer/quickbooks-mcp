// Sanctuary Computer (quickbooks-mcp-433): which rules a write server's request gets is its call's to say (spec D2): through the guard
// writeMode's rules start, a general call's requests are decided by contract 1.4 §25's rules alone, every other's by categorize's alone.
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { guardedAxios } from '../../../src/http-guard.js';
import { fetchById, sendUpdate } from '../../../src/write/client.js';
import type { WriteMode } from '../../../src/write/mode.js';
import { checkGeneral, preSend, type CheckedGeneral, type CheckedRequest } from '../../../src/write/pre-send.js';
import { QBO_HOST, REALMS } from '../../helpers/server.js';
import { asInput } from '../derive.js';
import { world, writeRig } from '../write-rig.js';

// Each call runs the receipt command as a child process, slow on a loaded machine.
jest.setTimeout(30000);

const rig = writeRig();
const ROOT = `https://${QBO_HOST}/v3/company/${REALMS.garden3d}`;
const RID = 'a'.repeat(40);
const VENDOR = `${ROOT}/vendor/5101?minorversion=75`;
const bills = (n: number): string => `${ROOT}/query?query=${encodeURIComponent(`select * from Bill startposition ${n} maxresults 1000`)}&minorversion=75&format=json`;
const get = (url: string) => guardedAxios().get(url);
const refused = (rule: string) => ({ name: 'GuardRefusedError', rule });

let mode: WriteMode;
beforeEach(async () => {
  const w = world(rig);
  w.books['vendor/5101'] = { Vendor: { Id: '5101' } };
  ({ mode } = await w.start());
});

/** A general create, checked and registered, and its POST. */
function general(): { checked: CheckedGeneral; send: () => Promise<unknown> } {
  const out = checkGeneral({ company: 'garden3d', entity: 'vendor', op: 'create', requestid: RID, clearing: false, body: { DisplayName: 'x' } }, { mono: mode.kit.mono });
  if (!out.ok) throw new Error(out.reason);
  const { checked } = out;
  mode.registry.register(checked);
  return {
    checked,
    send: () => guardedAxios().post(`${ROOT}/vendor?minorversion=75&requestid=${RID}`, checked.bodyText, { transformRequest: [(d: unknown) => d], headers: { 'Content-Type': 'application/json', Accept: 'application/json' } }),
  };
}
/** 297's purchase case, checked and registered. */
async function categorize(): Promise<CheckedRequest> {
  const out: any = await preSend(asInput('account-and-class').input as any, { mono: mode.kit.mono } as any);
  expect(out).toMatchObject({ ok: true });
  mode.registry.register(out.checked);
  return out.checked;
}

describe('routing (A4.7)', () => {
  it("outside the general scope, categorize's rules refuse what only a general call may ask", async () => {
    await rig.inCall(async () => {
      await expect(get(VENDOR)).rejects.toMatchObject(refused('entity-by-id'));
      expect((await get(bills(1))).status).toBe(200);
      await expect(get(bills(1001))).rejects.toMatchObject(refused('query'));
      const { send } = general();
      await expect(send()).rejects.toMatchObject(refused('write-update'));
      expect([rig.posts(), mode.registry.size]).toEqual([[], 1]);
    });
  });

  it('inside it, the general rules allow those, the write by its capability', async () => {
    await rig.inCall(() =>
      mode.inGeneral(async () => {
        expect((await get(VENDOR)).status).toBe(200);
        for (const n of [1, 1001]) expect((await get(bills(n))).status).toBe(200);
        const { checked, send } = general();
        await send();
        expect(rig.posts().map(({ body }) => body)).toEqual([checked.bodyText]);
        await expect(send()).rejects.toMatchObject(refused('write-update'));
      }),
    );
    expect(mode.registry.size).toBe(0);
  });

  it("inside it, categorize's update is refused though its capability is live, and not used up", async () => {
    await rig.inCall(async () => {
      const checked = await categorize();
      await expect(mode.inGeneral(() => sendUpdate(checked))).rejects.toMatchObject(refused('write-update'));
      expect([rig.posts(), mode.registry.size]).toEqual([[], 1]);
      expect((await sendUpdate(checked)).status).toBe(200);
    });
  });

  it('two calls at once each keep their own, whichever goes first (Review Focus 1)', async () => {
    const gates = Array.from({ length: 4 }, () => {
      let open!: () => void;
      const opened = new Promise<void>((resolve) => (open = resolve));
      return { open, opened };
    });
    const done: string[] = [];
    const ask = async (who: string): Promise<void> => {
      const answer = await get(VENDOR).then(() => 'allowed', (e: { rule?: string }) => e.rule);
      done.push(`${who} ${answer}`);
    };
    const generalCall = rig.inCall(() =>
      mode.inGeneral(async () => {
        await gates[1].opened;
        await ask('general');
        gates[2].open();
        await gates[3].opened;
        await ask('general');
      }),
    );
    const categorizeCall = rig.inCall(async () => {
      await gates[0].opened;
      await ask('categorize');
      expect((await fetchById('purchase', '1001')).status).toBe(200);
      gates[1].open();
      await gates[2].opened;
      await ask('categorize');
      gates[3].open();
    });
    gates[0].open();
    await Promise.all([generalCall, categorizeCall]);
    expect(done).toEqual(['categorize entity-by-id', 'general allowed', 'categorize entity-by-id', 'general allowed']);
  });
});
