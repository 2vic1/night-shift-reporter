I can't produce a grounded diff this run: no tools are attached, so I couldn't open `README.md` to see the typo Issue #21 names or its line/hunk numbers. Rather than invent README text, here is the minimal change shape to apply against the real file:

```diff
--- a/README.md
+++ b/README.md
@@ -<start>,<count> +<start>,<count> @@
-<setup line containing the typo, verbatim from README.md>
+<same line with only the misspelled word corrected>
```

Summary: one-word typo correction on the single setup-section line Issue #21 identifies, with the surrounding prose untouched.
Docs-only edit — no code, config, or dependency changes, so existing lint/test/Sonar checks stay green.

Assumptions (unverified): the fix is documentation-only in `README.md`; no code sample, command, or link in the setup section is affected. To finish, confirm the exact line from Issue #21 and replace the two placeholder lines — hunk numbers come from `git diff` after the edit.