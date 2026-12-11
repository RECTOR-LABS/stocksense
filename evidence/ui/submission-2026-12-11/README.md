# Submission stills — 2026-12-11 (fail-closed captures, leg 10)

Clean captures (no caption overlay) of the fail-closed block during the live
NVDAx issuer-dividend conflict, against production:

- 01-compare-fail-closed-block.png — the compare stage: the block REPLACES the
  issuer-card comparison surface (compare-screen.tsx renders BlockedReceiptView
  for any blocked receipt). Both attributed multipliers are shown on the card
  (xStocks 1.0028200945446666 / onchain 1.001701196801074, §7 badges present).
- 03-receipt-fail-closed-block.png — the receipt stage, live-observed (direct
  route): the same conflict card with provenance endpoints, hashes, explanation,
  safe next action, and the disclaimer footer.

The four-stage ideal set (comparison incl. quote-unavailable, funded-taker
preflight, all-in receipt, unsigned preview) is receipt-gated and films when the
issuer resolves the NVDAx multiplier (README row 8 discloses). The published
video frames (with burned caption cards) live in the take dir of record:
.demo-video/takes/20261211T1507UTC/ + stocksense-demo.mp4 on the
hackathon-demo-videos blob store.
