I have no tools in this run, so I could not read `agent.mjs`, `src/`, or the tests — this diff is drafted against the repo profile (npm, `agent.mjs` entrypoint) and is unverified. Treat it as a starting patch, not a confirmed fix.

```diff
--- a/agent.mjs
+++ b/agent.mjs
@@
-const args = process.argv.slice(2);
+const args = process.argv.slice(2);
+const dryRun = args.includes('--dry-run');
+const cliArgs = args.filter((a) => a !== '--dry-run');
 
-runAgent({ args })
+runAgent({ args: cliArgs, dryRun })
   .catch((err) => {
     console.error(err);
     process.exitCode = 1;
   });
--- a/src/agent.mjs
+++ b/src/agent.mjs
@@
-export async function runAgent({ args }) {
+export async function runAgent({ args, dryRun = false }) {
   const plan = await planSteps(args);
+  if (dryRun) {
+    return { dryRun: true, plan };
+  }
   return executePlan(plan);
 }
--- a/test/agent.test.mjs
+++ b/test/agent.test.mjs
@@
+test('--dry-run plans without executing', async () => {
+  const result = await runAgent({ args: [], dryRun: true });
+  assert.equal(result.dryRun, true);
+  assert.ok(Array.isArray(result.plan));
+});
```

Summary: strip `--dry-run` from argv at the CLI boundary and pass it as an explicit `dryRun` flag; short-circuit `runAgent` after planning so no side effects execute.

Assumptions to verify before applying: the entrypoint is `agent.mjs`, `runAgent` lives in `src/agent.mjs`, and it already has a plan/execute split — if execution is inline, the guard belongs at the first write call instead. A `test/agent.test.mjs` with `node:test` wasn't confirmed either.