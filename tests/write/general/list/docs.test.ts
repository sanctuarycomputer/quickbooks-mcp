// Sanctuary Computer (quickbooks-mcp-434): README and ARCHITECTURE say what the list family holds once it holds it (C4.3; 433's docs test
// holds README's family row, this the other sentences that said it was empty).
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'fs';

const ROOT = new URL('../../../../', import.meta.url);
const read = (file: string): string => readFileSync(new URL(file, ROOT), 'utf8').replace(/\r\n/g, '\n');

describe('the docs on the list family (C4.3)', () => {
  const [readme, architecture] = [read('README.md'), read('docs/ARCHITECTURE.md')];
  it('README says the five are built, and a list create is undone by inactive', () => {
    expect(readme).toContain('It is registered because entities are built for it: the five list records and the seven money records.');
    expect(readme).toContain('The list family has that undo; QuickBooks renames an inactive record with the suffix ` (deleted)`');
  });
  it('ARCHITECTURE says the list family holds its five and exports its undo', () => {
    expect(architecture).toContain('the list family holds its five');
    expect(architecture).toContain('Only `list/index.ts` exports one');
    expect(architecture).toContain('# The list entities and their undo of a create');
  });
  it.each(['no list record yet', 'creates no list record yet', 'the list family is empty today', 'Neither file exports one yet', 'The list entities (empty today)'])(
    'neither says "%s"',
    (phrase) => {
      expect([readme.includes(phrase), architecture.includes(phrase)]).toEqual([false, false]);
    },
  );
});
