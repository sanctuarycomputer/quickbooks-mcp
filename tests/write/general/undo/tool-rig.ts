// Sanctuary Computer (quickbooks-mcp-443): `qbo_undo_write` called by a client of the started write server, over undo-rig.ts's attempts and
// books. The money entities are the real ones, with their own build step; the list ones are contract 1.4's.
import { existsSync } from 'fs';
import type { GeneralFamilies } from '../../../../src/write/general/family.js';
import { ENTITIES } from '../../../../src/write/general/money/index.js';
import type { UndoParams } from '../../../../src/write/general/path.js';
import { REAL_FAMILIES } from '../../../../src/write/general/registry.js';
import type { Rec } from '../../../../src/write/general/rules/index.js';
import type { WriteKit } from '../../../../src/write/kit.js';
import { contractEntity, STAMP_NOW, testFamilies, type Rig, type WriteServer } from '../../write-rig.js';
import type { GeneralScript } from '../receipt-rig.js';
import { found, keyOf, paramsOf, taken, undoWorld } from '../settle/undo-rig.js';

export const LIST = ['Vendor', 'Customer', 'Account', 'Class', 'Item'];
/** The families as they ship but for the list entities, 434's, and any undo of a create a test gives. */
export function shipped(creates: { list?: GeneralFamilies['list']['undoCreate']; money?: GeneralFamilies['money']['undoCreate'] } = {}): GeneralFamilies {
  const { list } = testFamilies(...LIST.map((name) => contractEntity(name)));
  return { list: { ...list, undoCreate: creates.list }, money: { ...REAL_FAMILIES.money, undoCreate: creates.money }, undo: REAL_FAMILIES.undo };
}

type Attempt = Rec & { intent: Rec & { key: string } };
/** The undo of `attempt` asked as a session asks it. `next` is the undo's own receipt; `script` goes over what the receipt command answers. */
export function undoTool(rig: Rig, attempt: Attempt, next: string, script: GeneralScript = {}, families: GeneralFamilies = shipped()) {
  const g = undoWorld(rig, { lookup: [found(attempt)], created: [{ answer: { ok: true, created: true, settled_by: null } }], intent: [taken(next)], ...script }, ENTITIES);
  g.stores({ SyncToken: '7' });
  let server: Promise<WriteServer> | undefined;
  const start = (kit: Partial<WriteKit> = {}): Promise<WriteServer> => (server ??= rig.start({ env: g.env, kit: { wall: () => STAMP_NOW, ...kit }, families }));
  return {
    g,
    start,
    files: (): boolean[] => [g.switchPath, g.generalPath].map((path) => existsSync(path)),
    /** The body of the one POST. */
    body: (): Rec => JSON.parse(rig.posts()[0].body) as Rec,
    undo: async (over: Partial<UndoParams> = {}, company = 'garden3d'): Promise<any> => (await start()).client.callTool({ name: 'qbo_undo_write', arguments: { company, params: paramsOf(attempt, over) } }),
  };
}
export { keyOf };
