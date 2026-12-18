// Append-only, timestamped log for the night shift.
// Every line looks like: 2026-12-19T01:02:03.004Z [INFO] message {"k":"v"}
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function formatLine(level, message, meta, now = new Date()) {
  const stamp = now.toISOString();
  const tail = meta === undefined ? '' : ` ${JSON.stringify(meta)}`;
  return `${stamp} [${level}] ${message}${tail}`;
}

export function createLogger(logFile, { echo = true, clock = () => new Date() } = {}) {
  if (logFile) mkdirSync(dirname(logFile), { recursive: true });

  function write(level, message, meta) {
    const line = formatLine(level, message, meta, clock());
    if (logFile) appendFileSync(logFile, `${line}\n`, 'utf8');
    if (echo) process.stdout.write(`${line}\n`);
    return line;
  }

  return {
    info: (message, meta) => write('INFO', message, meta),
    warn: (message, meta) => write('WARN', message, meta),
    error: (message, meta) => write('ERROR', message, meta),
  };
}
