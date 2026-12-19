// Every channel the preloads use must have exactly one handler in the main process, and the other way round
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const electronDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../electron');
const PRELOADS = new Set(['preload.cjs', 'webview-preload.cjs']);
const files = fs.readdirSync(electronDir, { recursive: true }).map(String).filter((name) => name.endsWith('.cjs'));
const read = (name) => fs.readFileSync(path.join(electronDir, name), 'utf8');
const find = (names, regex) => names.flatMap((name) => [...read(name).matchAll(regex)].map((m) => m[1])).sort();
const mainFiles = files.filter((name) => !PRELOADS.has(name));

test('invoke channels match their handlers', () => {
  const invoked = [...new Set(find([...PRELOADS], /ipcRenderer\.invoke\(\s*'([^']+)'/g))];
  const handled = find(mainFiles, /handleUi\(\s*'([^']+)'/g);
  assert.ok(invoked.length > 60, `found only ${invoked.length} channels`);
  assert.deepEqual(handled.filter((c, i) => handled.indexOf(c) !== i), [], 'handled twice');
  assert.deepEqual(invoked.filter((c) => !handled.includes(c)), [], 'called, but no handler');
  assert.deepEqual(handled.filter((c) => !invoked.includes(c)), [], 'handled, but never called');
});

test('page preload messages have listeners', () => {
  const sent = [...new Set(find([...PRELOADS], /ipcRenderer\.send(?:Sync)?\(\s*'([^']+)'/g))];
  assert.ok(sent.length > 0);
  assert.deepEqual(sent, [...new Set(find(mainFiles, /ipcMain\.on\(\s*'([^']+)'/g))]);
});

test('only handleUi registers invoke handlers', () => {
  assert.equal(mainFiles.flatMap((name) => [...read(name).matchAll(/ipcMain\.handle\(/g)]).length, 1);
});
