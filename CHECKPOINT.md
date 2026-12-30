# CHECKPOINT: PR #245 review (node-forge 1.4.4 to 1.6.0 in `functions/`), session of 2026-12-30

**Branch:** `dependabot/npm_and_yarn/functions/node-forge-1.6.0` (base `main` @ `a8127e1`).
**Previous checkpoint:** `docs/superpowers/specs/2026-12-30-f4a-merged-prev-CHECKPOINT.md`.

## Steps
- [x] 1. Cloned; diff is 3 lockfile lines. No QML, so the QML review has no files.
- [x] 2. Supply chain: integrity, no install scripts, publisher, tarball `lib/` equals tag `v1.6.0`. Changelog 1.4.5 to 1.6.0 read; source diff read on the parse path (pem, jsbn, rsa, asn1, decode64), not the whole diff (TLS, x509, PKCS are unused here).
- [x] 3. Consumer: only `firebase-admin` `cert()`. Differential test clean.
- [x] 4. Fixes: `nodeForgeCredential.test.js`, floor raised to 1.6.0. Functions 2898/2898, scripts 1262/1262.
- [x] 5. Docs: test plan, README, AGENTS, Skill 212, KNOWN-ISSUES 280.
- [ ] 6. Push, CI green on the new head.

## Next
- Owner: merge #245, approve deploy, run the on-device plan.
- KNOWN-ISSUES 280: separate `npm audit fix` PR (no `--force`).
- Still pending from before: P1 F4b (F4a design section 6). See the previous checkpoint.
