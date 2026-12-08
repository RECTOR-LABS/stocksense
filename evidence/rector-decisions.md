
## Decision #2 — Region policy (Gate F, ADR-005 / PRD §12 #2)

- **Decided:** 2026-12-09, RECTOR blanket approval ("go on all of it") on the leg-14 consolidated ask.
- **Chosen value:** `proposed_no_gate` (the plan's preselected option).
- **Basis:** educational comparison + non-broadcast simulation without asking region; issuer terms prominent; no eligibility claim; no acquisition path (per ADR-011 unsigned + ADR-005 no-acquisition posture).
- **US-judge implication:** the product makes no jurisdiction-specific eligibility representation and offers no acquisition path, so a US judge sees an informational comparison surface, not a securities offer; region gating was the alternative (unknown/prohibited region disables preview) and was not selected.
- **Wiring:** `REGION_POLICY=proposed_no_gate` set in Vercel production + preview env; `src/lib/config/region.ts` constant stays at its Task 26 default (no-gate = no behavioral branch); region.spec.ts not created (no gating branch to test).
