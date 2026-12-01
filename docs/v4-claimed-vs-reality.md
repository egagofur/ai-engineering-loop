# v4 claimed vs reality (release/v4)

Evidence for the 4.0 branch. Reality cells cite the test that proves the claim; every listed test passes in `npm test` (1010/1010 at the time of writing). L3 = a live run of a real host and model.

| AC | Claimed | Reality | Layer |
|---|---|---|---|
| AC-1 R-01 | Failed gates append gate/rule/host/model/attempt/fix(redacted) to `gate-failures.jsonl`; the gate's own error is kept | `tests/gate-failures.test.js` (CLI failing gate writes rows; no `.env`/home path stored; attempts reset, DA-06); `stats` groups by host+model | L2 |
| AC-2 R-09 | Only core installs; former defaults removed when unedited; 4.0 choices kept; `skills show` refuses files outside the catalog | `tests/sync-hosts.test.js` (default core, 3.x upgrade, `hostPacksVersion`), `tests/skills-catalog.test.js` (find ranking, `../../package.json` refused) | L2; bench L3 waived: host CLIs run with `--dangerously-skip-permissions` were refused by this session's permission classifier |
| AC-3 R-02 | One step per state; `ask_human` only for freeze, impact, drift, delivery; never UNATTENDED; human-only fixes never become agent work | `tests/step.test.js` (state table, ask_human set, UNATTENDED, DA-01..03, CLI parity with `run`/`gate` `next`) | L2 |
| AC-4 G-02/G-03 | Probe holds paths and one-line summaries only; `goal draft` refuses `PROBE_UNANSWERED` with why/fix | `tests/goal-probe.test.js` (sources, caps, no source excerpt, CLI refusal then pass) | L2 |
| AC-5 A-01/A-02 | Proposals from recorded data; human `--by` only; refused UNATTENDED; delivery needs follow-ups | `tests/proposals.test.js`, `tests/receipt-drift.test.js` (`followUpsStatus`), delivery tests updated with `--no-follow-ups` | L2 |
| AC-6 A-03 | Follow-up bugfix records one `bug` outcome per delivered Run within 14 days | `tests/auto-outcomes.test.js` | L2 |
| AC-7 S-01/S-02 | Transcript usage in Run window, deduped, hashed, adds only newer tokens; captured at judge/delivery and by a SubagentStop hook that never blocks | `tests/transcript-usage.test.js` (incl. DA-04, DA-05), `tests/usage-hook.test.js` | L2; live host transcript shape checked by reading local Claude/Codex files (fields only) |
| AC-8 Hard rules | `{ why, fix }` on new gate errors; package privacy; T1 budget | existing gate-error test; `npm run audit:package` passed; `npm run measure` T1 17815 <= 17859 | L1 |
| R-06 | Drift asked once at Deliver; accepted drift in the receipt | `tests/step.test.js` (R-06), `tests/receipt-drift.test.js` | L2 |

Deferred to later cards (not claimed here): S-03 Studio/calibrate cost view, S-04..S-06 skill-text ablation, A-04 bench scenario for a repo without init, R-10 full split of `bin` (router and three modules only), R-03 deep skill cut (waits for live bench numbers), live cheap-vs-strong bench.
