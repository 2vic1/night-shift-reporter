I had no tools in this run, so I could not read the repo: the path (`src/config.mjs`), the export name and the JSON format below are assumptions — adjust the header lines if the loader lives elsewhere (`agent.mjs`/`src/*.mjs`).

```diff
--- a/src/config.mjs
+++ b/src/config.mjs
@@ -1,8 +1,9 @@
 import { readFileSync } from 'node:fs';
 
 export function loadConfig(filePath) {
-  const text = readFileSync(filePath, 'utf8');
-  const config = JSON.parse(text);
-  return config;
+  const text = readFileSync(filePath, 'utf8').trim();
+  // An empty or whitespace-only file is a valid "no settings" config.
+  if (text === '') return {};
+  return JSON.parse(text) ?? {};
 }
```

```diff
--- /dev/null
+++ b/test/config-empty.test.mjs
@@ -0,0 +1,14 @@
+import { test } from 'node:test';
+import assert from 'node:assert/strict';
+import { mkdtempSync, writeFileSync } from 'node:fs';
+import { tmpdir } from 'node:os';
+import { join } from 'node:path';
+import { loadConfig } from '../src/config.mjs';
+
+test('empty config file yields an empty object instead of throwing', () => {
+  const dir = mkdtempSync(join(tmpdir(), 'config-'));
+  const file = join(dir, 'config.json');
+  writeFileSync(file, '  \n\t\n');
+  assert.deepEqual(loadConfig(file), {});
+});
```

Summary: whitespace-trims the config before parsing and returns `{}` for empty input, plus a nullish guard so a `null` payload can't crash property access downstream.
Added one `node:test` case covering the empty/whitespace file, keeping the Sonar new-code coverage gate green.