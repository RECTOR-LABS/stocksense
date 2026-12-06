/**
 * Region policy configuration (Task 26; SPEC-BE §4.1, ADR-005): the
 * prohibited-region codes answered with `REGION_DISABLED` when the region
 * policy is `gating`. The list is EMPTY until Task 58 — with the ratified
 * `proposed_no_gate` default the declared region is never read at all, and
 * the educational comparison stays available in every `REGION_DISABLED`
 * case (preview disabled; comparison remains).
 */

/** Prohibited declared-region codes (`x-region` values); empty until Task 58. */
export const REGION_PROHIBITED_CODES: readonly string[] = Object.freeze([]);

export type RegionPolicy = "proposed_no_gate" | "gating";

/**
 * Whether `REGION_DISABLED` applies: only when the policy is `gating` AND
 * the declared region is absent (`null` — unknown ⇒ disabled) or listed in
 * the prohibited codes.
 */
export function isRegionDisabled(
  policy: RegionPolicy,
  declaredRegion: string | null,
  prohibitedRegions: readonly string[] = REGION_PROHIBITED_CODES,
): boolean {
  return (
    policy === "gating" && (declaredRegion === null || prohibitedRegions.includes(declaredRegion))
  );
}
