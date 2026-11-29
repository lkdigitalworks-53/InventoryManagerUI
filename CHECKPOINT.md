# CHECKPOINT: 2026-11-29 picker roadmap close-out check (docs only) - resume here

**Branch:** `docs/2026-11-29-picker-roadmap-closeout` (rebased on `main` @ `ab6b944`, #222 NO3c merged). Docs only: this file + the archived previous checkpoint. No code, no tests changed, nothing built or run.
**Ask (2026-11-29):** "PR #221 merged, device test completed. Take the next task from the product picker roadmap. Check done / open / next. Design in-session, then implement if ready. Keep scope; document out-of-scope finds. Robustness first. Show done / next at the end." Skills read: brainstorming, ponytail (qt-qml, qt-ui-design not needed: no UI work taken).
**Commit rule (owner, 2026-11-29):** commit message carries `taher.lkdw@gmail.com` (older addresses in older checkpoints are history).
**Rules in force:** no build or run; no Qt in the sandbox (CI is the oracle); always a branch; push without asking (PAT per command, never stored in `.git/config`); tests + test plan for every code change; scope sized for one chat turn so another account can resume from the remote branch.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-11-29-pr222-merged-prev-CHECKPOINT.md` (the NO3c session's own checkpoint, as it stood on `main`).

## Finding (read from the repo and the GitHub API, 2026-11-29)
- **Picker v2 roadmap is CLOSED.** S1 to S5g all merged (#185 to #221). `S5e-4` (final device pass F1..F20) is DONE, PASS, owner-reported 2026-11-26 (test plan row S5e-4, KI 29 and 164 closed by owner decision). Docs already say so; nothing stale to fix.
- **No unclaimed picker code task exists.** The design's "Not in v1" list (sorting, barcode scan, weight/length quantities, "set the total" mode, remove lines from the picker) was never planned or scheduled: those are product decisions, not roadmap rows. Inventing one = scope creep.
- **The slice the old checkpoint named as next (NO3c) is DONE and MERGED:** PR #222 (`ab6b944`), 8 commits, two review sweeps, CI green on `b3d0904` before merge. It was merged while this session ran (the rebase found it). Device check 21 of its test plan: result not seen by this session.
- **Open PRs:** #223 (this docs branch), #211 (CA-QUESTIONS docs), #178 (Dependabot), #39, #29 (old, stale).

## Open, picker side (all low, none blocks anything)
KI 144 / 159 (contrast tokens `textMuted` 2.56:1, `danger` 3.76:1; owner design call, one token each), KI 145 (two 48 dp rows with unwrapped text, device only), KI 147 (photo sheet at system font, device only), KI 148 (dead-code scanner limits), KI 149 (16 style findings in `PhotoSourceSheet.qml`), KI 162 (two entries numbered 29). KI 143 colour literals: WON'T FIX (owner 2026-11-26, no second theme).

## Candidate next tasks (NOT started, waiting for the owner's pick)
| # | Task | Why | Against | Gate |
|---|---|---|---|---|
| A | ~~Merge #222~~ DONE | gate for B and E is cleared | none | done |
| B | `_tryAdjustOrder` as one atomic operation (Q-NO3-1) | last big non-atomic stock-touching client write; arc order says first of the stock-touching paths | F9 PASSED (edit finished on airplane mode), so there is NO device evidence of order/stock disagreement; the urgency case rests on design consistency only. Multi-slice (server op, client, e2e), needs rulings | design + rulings; can start now (#222 merged) |
| C | P1 register follow-ons (S2e-2 reason on delete-with-stock, S4c register export) | CA answers recorded 2026-11-13..16 unblock layout, cost value, reasons, periods | S4c export format/retention still "research and decide" (needs CA-QUESTIONS #211 reviewed first) | owner |
| D | Picker v1.1 feature (pick one of the "Not in v1" list) | only if a shop owner asks | each is a product decision; barcode needs camera + Qt multimedia | owner need |
| E | KI 149 + DEL-1 lint tidy (OrderDetailDialog, PhotoSourceSheet) | hygiene | no user value; DEL-1 NOT folded into #222 (0 `required property` in the file) | none, can start |

## Steps
- [x] 0. Cloned repo (PAT stripped from remote URL), read memory, `CHECKPOINT.md`, picker plans, audit slice table, KNOWN-ISSUES 143 to 164.
- [x] 1. Checked `origin` branches and open PRs; found #222 (NO3c) built, CI green, clean. Later in the session #222 merged.
- [x] 2. Checked picker docs for stale status: none stale.
- [x] 3. This checkpoint + archive of the previous one, pushed on the branch above (PR #223).
- [x] 3b. Owner asked to rebase on `main`. Only `CHECKPOINT.md` conflicted: kept this one, archived main's (#222) checkpoint, corrected the #222 facts above.
- [x] 4. OWNER answered (2026-11-29): (1) `_tryAdjustOrder` atomic work is ALREADY STARTED in another session, do NOT duplicate; (2) after F9 order and stock AGREED (so no device evidence of disagreement); (3) no customer asked for any picker "Not in v1" feature, so D stays closed. At answer time `origin` had NO branch or PR for it yet (checked via `git fetch` + pulls API).
- [ ] 5. This session takes NO further task unless the owner names one. The other session owns B. Remaining free options: C (P1 follow-ons, needs #211 review for S4c) and E (lint tidy, low value).

## If this session is cut off
Nothing is half done. Resume at step 5; before touching `_tryAdjustOrder` look for the other session's branch on `origin`. Always branch from current `main` (#222 is in it).
