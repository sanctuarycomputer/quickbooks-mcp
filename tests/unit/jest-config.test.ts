// Sanctuary Computer (quickbooks-mcp-405): Jest never starts watchman. On the shared box,
// /usr/bin/watchman watched whole trees with node_modules and filled the inotify limit,
// so other processes' file watchers failed with ENOSPC.
import { describe, it, expect } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts as Record<
  string,
  string
>;

// The scripts that start Jest: each must load jest.config.js and must not turn watchman back on.
const JEST_SCRIPTS = ['test', 'test:watch', 'test:coverage'];

describe('405: Jest runs without watchman', () => {
  it('jest.config.js sets watchman: false', async () => {
    const config = (await import(pathToFileURL(path.join(ROOT, 'jest.config.js')).href)).default;
    expect(config.watchman).toBe(false);
  });

  it.each(JEST_SCRIPTS)('npm run %s starts Jest with the root config and no --watchman', (name) => {
    const cmd = scripts[name];
    expect(cmd).toContain('node_modules/jest/bin/jest.js');
    // --config / -c would load another config file; --watchman (or --watchman=…) overrides the config.
    expect(cmd.split(/\s+/).filter((arg) => /^(--config|-c)(=|$)|^--watchman(=|$)/.test(arg))).toEqual([]);
  });
});
