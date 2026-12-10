#!/usr/bin/env bash
# T60 Phase A — ten-run clean-run block against production (REGULAR session only).
# Paced >=60s apart (queue budget gates are per-minute). No retries, max 10 runs.
set -u
BASE="https://stocksense.rectorspace.com"
SMOKE="1nc1nerator11111111111111111111111111111111"
OUT="evidence/day-1/clean-run-2026-12-10"
mkdir -p "$(dirname "$OUT")"

echo "block start $(date -u +%FT%TZ)"
: > "$OUT.raw.jsonl"
i=0
while [ "$i" -lt 10 ]; do
  i=$((i+1))
  ts=$(date -u +%FT%TZ)
  c=$(curl -s --max-time 90 -w '\n%{http_code}' "$BASE/api/receipt?asset=NVDA&amountUsd=100&side=buy")
  ch=$(echo "$c" | tail -1); cb=$(echo "$c" | sed '$d')
  p=$(curl -s --max-time 90 -w '\n%{http_code}' "$BASE/api/receipt?asset=NVDA&amountUsd=100&side=buy&taker=$SMOKE")
  ph=$(echo "$p" | tail -1); pb=$(echo "$p" | sed '$d')
  python3 - "$i" "$ts" "$ch" "$ph" "$cb" "$pb" >> "$OUT.raw.jsonl" <<'PY'
import json,sys
i,ts,ch,ph,cb,pb=sys.argv[1:7]
def parse(h,b):
    try: body=json.loads(b)
    except Exception: body={"unparsable":b[:400]}
    return {"httpStatus":int(h),"body":body}
print(json.dumps({"index":int(i),"startedAtUtc":ts,
  "comparison":parse(ch,cb),
  "preflight":parse(ph,pb)}))
PY
  echo "run $i done $ts cmp=$ch pre=$ph"
  [ "$i" -lt 10 ] && sleep 65
done
echo "block end $(date -u +%FT%TZ)"
