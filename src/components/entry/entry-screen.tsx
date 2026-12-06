import { CardSelector } from "@/components/entry/card-selector";
import { StageSection } from "@/components/shell/stage-section";
import { loadSupportedAssets } from "@/lib/config/catalogue";
import type { SupportedAsset } from "@/lib/config/evidence.generated";
import { UI_STRINGS } from "@/lib/copy/deck";

export interface EntryScreenProps {
  /** Test seam: defaults to the server-loaded admitted catalogue. */
  assets?: SupportedAsset[];
}

/**
 * `/` entry screen (SPEC-FE §2 route 1, SPEC-UIUX §2/§13): the display-face
 * headline, the catalogue card switcher over the admitted assets, and the
 * one-sentence issuer explanation — all copy verbatim from the deck. The
 * non-advisory footer notice comes from the persistent shell.
 */
export function EntryScreen({ assets }: EntryScreenProps) {
  const admitted = assets ?? loadSupportedAssets();
  return (
    <>
      <StageSection area="header">
        <h1
          id="entry-headline"
          className="font-display text-3xl font-semibold tracking-tight text-content-emphasis sm:text-4xl"
        >
          {UI_STRINGS.entryHeadline}
        </h1>
      </StageSection>
      <StageSection area="switcher">
        <CardSelector assets={admitted} labelId="entry-headline" />
      </StageSection>
      <StageSection area="explain">
        <p className="max-w-prose text-sm leading-relaxed text-content-default">
          {UI_STRINGS.issuerExplanation}
        </p>
      </StageSection>
    </>
  );
}
