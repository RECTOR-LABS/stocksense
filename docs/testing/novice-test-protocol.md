# Novice usability test protocol

Recorded five-person novice usability test per [SPEC-UIUX §10](../../SPEC-UIUX.md) (PRD DoD #12, §9.2). This document is the protocol; the recorded execution is Task 57 — RECTOR supplies the five participants and runs (or joins) the sessions. Results are recorded in [`evidence/novice-test/results.md`](../../evidence/novice-test/results.md) from the template in [`evidence/novice-test/results-template.md`](../../evidence/novice-test/results-template.md).

## Participants

Five people who have **not** bought a tokenized stock. No other screening requirement; the panel must not include anyone who worked on this project.

## The nine tasks (verbatim from SPEC-UIUX §10)

| Task | Pass condition |
|---|---|
| Choose NVDA and identify both issuer variants | Correct underlying, issuer names, distinct token identities within 60 seconds |
| Explain why Ondo has no pool premium | ≥4/5 say the real price requires an issuer quote; none chooses a pool last-trade as executable |
| Compare a $100 amount | Identifies total cash outlay, reference value, all-in premium; understands impact/fee are diagnostic and not added again |
| Interpret raw/scaled units | ≥4/5 explain raw count need not equal share count; no one says one token = one share |
| Interpret session and last close | ≥4/5 distinguish all four states; `lastClose` understood as IEX-only, not official consolidated close |
| Interpret issuer halt vs onchain pause | ≥4/5 explain a primary-market halt does not pause onchain transfers; a true onchain pause blocks |
| State one exit restriction | Names ≥1 valid issuer, redemption, liquidity, corporate-action, or regional restriction |
| Explain region and funded taker | Everyone: no eligibility claimed, no private key requested, funded demo taker required for the preview, nothing signed or broadcast |
| Reach and explain the receipt/preview | ≥4/5 complete unassisted; everyone understands nothing was signed or sent |

Additional acceptance: ≥80% unassisted completion; median stock-to-receipt ≤3 minutes; 100% identify actual issuer + mint + not-a-share; 360px/color/keyboard/screen-reader checks pass; every error passes the what/why/next-action test.

## Facilitator script

Run each session one-on-one, against a deployment reachable by the participant (the preview URL behind authentication is acceptable; note which URL per session). Timing starts when the participant reaches the asset picker and stops when the signed-nothing receipt is on screen ("stock-to-receipt").

**Before the first task — read aloud, verbatim:**

> "You're going to try a website that compares tokenized stocks. I will not explain how it works beforehand — that is the point of the test. Use it the way you would on your own. You can't break anything in this session, and no money can move during it — I'll explain how all of that works at the end. Please think out loud. If you get stuck, say so — I'll note it and we'll move on; I may not be able to help. The session is recorded (screen + your face/voice) for test notes only."

**Per task — read the task text, then stay quiet.** Hand the participant the task phrased as a goal, not instructions. For example, task 1: "This app covers NVIDIA. Find it, and tell me what you learn about the two versions of it you could hold." Never name screens, buttons, or the answer.

**No teaching before the test.** Do not demo, preview, hint, or explain any screen, term, or flow before or during a task — including the app's safety properties (no private key request, nothing signed or broadcast): tasks 8 and 9 measure whether participants discover those from the interface, so stating them beforehand would teach the answer. After all nine tasks, answer questions freely and state the app-level properties plainly at the debrief; record them as findings.

**No assumption that arbitrary unfunded wallets work** (PRD §9.1 #3). Do not hand participants a wallet and imply it will just work: the funded demo taker is a precondition for the preview step. If a participant asks to connect their own wallet, let them observe the flow with the funded demo taker and record their reaction; do not promise their unfunded wallet would succeed.

**Assist rule.** Any prompt beyond the read-aloud task text ("try the badge", "scroll down") counts as an assist: note the trigger and the words used in the participant's notes column. Unassisted completion feeds the ≥80% threshold, so assists must be counted, never smoothed over.

**Error audit.** Whenever an error state appears, record whether it passed the what/why/next-action test: the participant can say what failed, why it matters, and one safe next action — from the screen, not from you.

## Recording checklist

Per session, confirm every item before the participant starts:

- [ ] Screen capture running, plus **face or voice** (camera preferred; voice acceptable if the participant declines camera).
- [ ] Participant consent to recording stated on the recording.
- [ ] URL under test noted (production or preview, and which session/branch).
- [ ] Clock/timer visible or timed separately for the stock-to-receipt median.
- [ ] **Nothing edited to look successful** (PRD demo rules; SPEC-UIUX §11 recording rules): a failed attempt stays a failed attempt in the evidence — no splicing a failed live comparison into an apparent success, no cuts that hide errors or assists. If live inputs fail, the real failure state is the evidence; a labelled recorded fixture may be used for arithmetic explanation only.
- [ ] After the session: recording stored as a **link + sha256 hash** (not a committed binary) per the evidence layout below.

## Metrics thresholds

| Metric | Threshold | Applies to |
|---|---|---|
| Comprehension rows | ≥ 4/5 participants per row | Tasks 2, 3, 4, 5, 6, 9 — the comprehension rows. Tasks 2, 4, 5, 6, 9 carry ≥4/5 in their verbatim pass conditions; task 3's condition names the comprehension itself and is scored at the plan's comprehension bar (≥4/5) |
| Everyone-pass rows | 5/5 participants | Tasks 1 (within 60 s), 7, 8; plus "everyone understands nothing was signed or sent" in task 9 |
| Unassisted completion | ≥ 80% | Core tasks across the panel |
| Median stock-to-receipt | ≤ 3 minutes | Median across the five sessions |
| Issuer + mint + not-a-share | 100% | All five participants |
| Accessibility checks | pass | 360px width (all actions reachable, no horizontal scrolling), color (status never by color alone), keyboard, screen-reader labels |
| Error quality | every error passes | The what/why/next-action test on each error state encountered |

Thresholds met ⇒ gate passes. Any threshold missed ⇒ record the failures verbatim in `results.md` — do not edit the app ad hoc; the controller rules on a fix round.

## Evidence layout

```
evidence/novice-test/
├── results-template.md   # committed with this protocol; the blank template
├── results.md            # Task 57 output: scored results from the template
└── recordings/           # per-session references, not large binaries
    └── p<N>.md           # link + sha256 hash + duration + URL tested, per participant
```

Recordings are referenced, never committed: store the hosting link and sha256 hash of each file in `recordings/p<N>.md`. `results.md` links each participant row to its recording reference.
