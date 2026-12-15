# Board — ai-engineering-loop

| Task name | Owner | Stage | PR/MR | Agent | Last commit (UTC tip) |
|---|---|---|---|---|---|
| Studio workspace W-01..W-08 (phase 1) | Engineer Bot | Done | egagofur/ai-engineering-loop#185 merged | Claude | 7a6302f |
| Studio workspace W-09 specbook + W-13..W-18 (phase 2) | Engineer Bot | Done | egagofur/ai-engineering-loop#186 merged | Claude | e006b24 |
| Studio workspace W-10 audit + reports (phase 3) | Engineer Bot | Done | egagofur/ai-engineering-loop#187 merged | Claude | 65e47bf |
| Studio workspace W-11 timeline (phase 4) | Engineer Bot | Done | egagofur/ai-engineering-loop#188 merged | Claude | ff8d41b |
| Studio workspace W-12 diagrams (phase 5) | Engineer Bot | Done | egagofur/ai-engineering-loop#189 (DA: 5 found, 5 fixed; Judge PASS) | Claude | fe237e5 |
| Skill telemetry S-01..S-02 (token usage from transcripts, captured at judge/delivery and by a SubagentStop hook) | Engineer Bot | Done (v4.0.0) | egagofur/ai-engineering-loop#207 merged | Claude | 0f82e58 |
| Skill telemetry S-03 (cost per Run and role in calibrate and Studio Reports; `ael stats` already shows the verification share) | — | Todo | egagofur/ai-engineering-loop#239 | — | — |
| Skill ablation S-04..S-06 (bench `--without-section`, sweep, static atom audit) | Engineer Bot | Done (v4.4.0) | egagofur/ai-engineering-loop#236 merged | Claude | 6930164 |
| Agent-native A-01..A-03, A-05, A-06 (proposal feed, follow-ups, auto outcomes, lean-profile proposal, prompt-first README) | Engineer Bot | Done (v4.0.0) | egagofur/ai-engineering-loop#207 merged | Claude | 0f82e58 |
| Agent-native A-04 (bench scenario on a repo without `init`; the `init` proposal itself shipped) | — | Todo | egagofur/ai-engineering-loop#239 | — | — |
| Goal depth G-01..G-05 (depth bench, goal probe, goal critic, model profile) | Engineer Bot | Done (v4.0.0) | egagofur/ai-engineering-loop#207 merged | Claude | 0f82e58 |
| Retro improvements R-01, R-02, R-04..R-09 (gate-failure log, `ael step`, strict Run dir, cancel reasons, drift at Deliver, visible states, freeze list, loop-skill-only install) | Engineer Bot | Done (v4.0.0) | egagofur/ai-engineering-loop#207 merged | Claude | 0f82e58 |
| Retro improvements R-03 (deep skill cut around `step`; waits for live bench numbers) | — | Todo | egagofur/ai-engineering-loop#239 | — | — |
| Retro improvements R-10 (split `bin`: router and six command modules done, `bin` still ~6.4k lines) | — | In progress | egagofur/ai-engineering-loop#239 | — | — |
| Proof ledger P-01..P-06 (`proofs` ledger in git, stale proofs block PASS, `verify mutate`, fail-once gate, bench control arm + headline) | Engineer Bot | Done (v4.1.0) | egagofur/ai-engineering-loop#210 merged | Claude | 52f36ad |
| Trust gaps and candidates (#213-#219: contract seal, tracked proofs, AC binding, weakened tests, ambiguous Goal wording, corrections log, skill ablation) | Engineer Bot | Done (v4.4.0) | PRs #229-#232, #234-#236 merged (epic #228) | Claude | 6930164 |
| Strategy roadmap (#220-#224, #226, #227: token receipt, public bench, `ael try`, host certification, property checks, README, this board) | Engineer Bot | Done (v4.4.0) | PRs #237, #238, #240-#244 merged (epic #228) | Claude | — |
| Frozen features decision (#225: keep, plugin, or remove in 5.0) | — | Todo (needs owner decision) | egagofur/ai-engineering-loop#225 | — | — |

Finished work (C-01..C-56, v2.14.0 and earlier): `docs/archive/board-2026-11.md`. GitHub issues are the source of truth for new work; epic #228 lists the current series. `docs/cards/` keeps the design notes behind older card IDs.
