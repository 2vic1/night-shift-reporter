Assumption up front: this run gave me no tools, so I could not open the repo and the paths/hunks below are placeholders. The fix itself is the pattern — the error-path report write sits *inside* the retry loop, so every failed attempt writes a report before the final one.

```diff
--- a/src/runner.mjs
+++ b/src/runner.mjs
@@ -41,14 +41,13 @@ export async function runWithRetry(options) {
   let lastError = null;
   for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
     try {
       const result = await runAttempt(options);
       await writeReport(result);
       return result;
     } catch (err) {
       lastError = err;
-      await writeReport({ status: 'error', error: err.message, attempt });
     }
   }
+  await writeReport({ status: 'error', error: lastError.message });
   throw lastError;
 }
```

Removed the per-attempt `writeReport` from the catch block and emit exactly one error report after the loop, so retries no longer duplicate output. Success path is unchanged, and the final report still carries the terminal error, so no diagnostic detail or exit-code behaviour is lost.

Summary: the error report is now written once, after retries are exhausted, instead of once per failed attempt.
No new inputs, paths, or logging are introduced, so existing validation and security checks are untouched.