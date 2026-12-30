# CHECKPOINT: PR #245 review (node-forge 1.4.4 to 1.6.0 in `functions/`), session of 2026-12-30

**Branch:** `dependabot/npm_and_yarn/functions/node-forge-1.6.0` (`main` @ `07ac62c`, after #243, merged in; no force-push).
**Previous checkpoint:** `docs/superpowers/specs/2026-12-30-pr243-merged-prev-CHECKPOINT.md`.

## Steps
- [x] 1. Cloned; diff is 3 lockfile lines. No QML, so the QML review has no files.
- [x] 2. Supply chain: integrity, no install scripts, publisher, tarball `lib/` equals tag `v1.6.0`. Changelog 1.4.5 to 1.6.0 read; source diff read on the parse path (pem, jsbn, rsa, asn1, decode64), not the whole diff (TLS, x509, PKCS are unused here).
- [x] 3. Consumer: only `firebase-admin` `cert()`. Differential test clean.
- [x] 4. Fixes: `nodeForgeCredential.test.js`, floor raised to 1.6.0. Functions 2922/2922, scripts 1262/1262 (after merging `main`).
- [x] 5. Docs: test plan, README, AGENTS, Skill 214, KNOWN-ISSUES 289.
- [x] 6. Pushed. CI all green on `555e79c` (QML, Functions, Rules, E2E); PR mergeable. Verdict: merge.

## Next
- Owner: merge #245, approve deploy, run the on-device plan.
- KNOWN-ISSUES 289: separate `npm audit fix` PR (no `--force`).
- Still pending from before (see previous checkpoint): owner device steps for #243, then `_reverseCompletedOrder`, `completeImportedOrder`, import chunking; P1 F4b.
