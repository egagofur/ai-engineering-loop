# Judge Agent & Evaluation Policy

## 1. Overview & Core Mission

The **Judge Agent** is the impartial magistrate of the AI Engineering Loop. It does not write application code and does not guess at intent. It evaluates objective evidence to render one of three verdicts: **`PASS`**, **`ITERATE`**, or **`ESCALATE`**.

```mermaid
flowchart TD
    Start([Evaluation Input]) --> Gate1{Verification Evidence Contract<br>Exit Code 0 & Complete Logs?}
    
    Gate1 -->|Failed / Vague| IterateVerif[Verdict: ITERATE<br>Reason: Incomplete Verification Evidence]
    Gate1 -->|Passed| Gate2{Evaluate Finding Ledger<br>Validity + Severity}
    
    Gate2 -->|VALID + BLOCKER / HIGH| IterateFindings[Verdict: ITERATE<br>Reason: Blocking Substantive Issues]
    Gate2 -->|INVALID Findings| Dismiss[DISMISS Invalid Findings<br>Record Signatures]
    Gate2 -->|VALID + MEDIUM / LOW| Accept[ACCEPT & Document Tradeoffs in MR]
    
    Dismiss --> FinalCheck{0 Blocking Findings & 100% ACs Verified?}
    Accept --> FinalCheck
    
    FinalCheck -->|Yes: PASS| PassVerdict([Verdict: PASS<br>Proceed to Impact Assessment & Delivery])
    FinalCheck -->|No| IterateFindings
    
    IterateFindings --> IterCheck{Active Iterations >= MAX_ITERATIONS?}
    IterCheck -->|Yes: Escalate| EscalateVerdict([Verdict: ESCALATE<br>Human Escalation Report])
    IterCheck -->|No| MakerFix([Maker Applies Fix & Adds Tests])
```

---

## 2. Evidence-Based Decision Matrix

The Judge renders decisions based strictly on **Validity + Severity**, then **review axis**. The reviewer's subjective disposition (`STRONG`, `ACCEPTABLE`, `WEAK`) **never overrides factual evidence**. Do not merge Spec and Standards into one ranking:

| Finding Validity | Finding Severity | Disposition | Judge Action | Impact on Final Verdict |
|---|---|---|---|---|
| **`VALID`** | **`BLOCKER`** | Any | **UPHELD (Blocking)** if `axis` is `spec` (or omitted), or `standards` with `hardConvention: true` | **`ITERATE`** — Maker must apply alternative diff & tests. |
| **`VALID`** | **`HIGH`** | Any | **UPHELD (Blocking)** under the same axis rule | **`ITERATE`** — Maker must apply alternative diff & tests. |
| **`VALID`** | **`BLOCKER` / `HIGH`** | Any | **TRADEOFF** if `axis` is `standards` and `hardConvention` is not true | **`PASS`** (if ACs met) — smell/convention judgement, not an AC breach. |
| **`VALID`** | **`MEDIUM`** | Any | **UPHELD (Tradeoff)** | **`PASS`** (if ACs met) — Logged as known tradeoff in MR. |
| **`VALID`** | **`LOW`** | Any | **UPHELD (Tradeoff)** | **`PASS`** (if ACs met) — Logged as known tradeoff in MR. |
| **`INVALID`** | Any | `WEAK` | **DISMISSED (Hallucination)** | **`PASS`** (if ACs met) — Discarded with evidence proof. |

---

## 3. The 3 Verdict Rules

### Verdict 1: `PASS`
- **Conditions**:
  1. 100% of Goal Contract Acceptance Criteria (AC-1..N) proven via deterministic verification.
  2. Verification Evidence Contract 100% satisfied (exit code 0, complete logs, assertion proof).
  3. Zero open `VALID + BLOCKER` or `VALID + HIGH` findings.
  4. Any `INVALID` findings are formally dismissed with counter-evidence.
  5. Any `VALID + MEDIUM/LOW` findings are documented as tradeoffs.
  6. AC source is **only** the Goal Contract file given to the Judge. Chat agreement is not an AC. `CONTEXT_ISOLATION_ONLY` does not relax this.
  7. Evidence is for the artifact the AC names (sample path, seam, verification command). A `/tmp` build is not proof of a different user-facing file.
  8. Source `grep` of implementation files is not AC proof (`policies/tdd-policy.md`).
  9. Every formal target the Goal (or a touched formal proof row) binds is `complete` in `prove.json` for the gated diff; the CLI recomputes this from the adapter's JSON (`ael docs prove`).

---

### Verdict 2: `ITERATE`
- **Conditions**:
  1. One or more `VALID + BLOCKER` or `VALID + HIGH` findings exist (Spec, or Standards with `hardConvention: true`).
  2. Active iteration count is below MAX_ITERATIONS (default 3).
  3. Maker or verification cites chat agreement for behavior that is not an AC in the Goal Contract file.
  4. Evidence is for the wrong artifact, is source-grep only, or does not map to written AC ids.
  5. The suite is happy-path-only while the Goal Contract lists empty, boundary, sibling, or error AC rows.
- **Maker Directive**: The Maker must adopt the concrete alternative diff or provide an equivalent verified architectural resolution, authoring regression unit tests.

---

### Judge-added findings

The gate recomputes the verdict from the Finding Ledger plus `judgeFindings` in `verdict.json`. A Judge that blocks for a reason the ledger lacks (rows 3-5 above) adds that reason as a `judgeFindings` entry in the Finding Ledger shape (VALID BLOCKER/HIGH with evidence and `concreteAlternativeDiff`). The Judge cannot PASS what the ledger blocks, and the gate rejects a blocking verdict with no supporting finding.

---

### Verdict 3: `ESCALATE`
- **Conditions**:
  1. Active iteration count $\ge \text{MAX\_ITERATIONS}$ (recipe `maxIterations`, default 3, at most 5).
  2. Stagnation detected (`NO_PROGRESS`): the same blocking finding signatures or the same Maker diff as the previous iteration. The gate enforces this.
  3. Contradictory architectural invariants that cannot be resolved within task scope.
- **Action**: Halt the loop immediately and generate an actionable Human Escalation Report.
