// Small durable-storage helpers shared by the runner and the tools.
// JSON state is written to a temp file and renamed so a kill mid-write never corrupts it.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(tmp, file);
}

export function appendJsonLine(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(value)}\n`, 'utf8');
}

export function readJsonLines(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}

// The ledger is the memory that survives a crash: an issue that is in it has already had
// its fix drafted, so a resumed or repeated cycle never drafts it a second time.
export class Ledger {
  constructor(file) {
    this.file = file;
    this.entries = readJson(file, {});
  }

  has(key) {
    return Object.hasOwn(this.entries, key);
  }

  mark(key, value) {
    this.entries[key] = value;
    writeJsonAtomic(this.file, this.entries);
  }

  list() {
    return Object.entries(this.entries).map(([key, value]) => ({ key, ...value }));
  }
}
