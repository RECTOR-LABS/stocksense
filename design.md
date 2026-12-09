# StockSense — design.md

> **RECTOR-ratified 2026-12-09 — dub register, derived original, no cloned assets.**

**What this is:** the visual language of record for StockSense, derived from the
register of [dub.co](https://dub.co) (link management, the canonical
shadcn-era SaaS done at production polish). It supersedes the *visual* clauses of
[SPEC-UIUX §12–§15](docs/SPEC-UIUX.md) and the token/radius lines of
[SPEC-FE §1.1](docs/SPEC-FE.md). Those sections stay authoritative for everything
that is not visual.

**What this is not:** an information-design document. RECTOR opened a spec revamp
on 2026-12-09 because the front doors read as too technical (raw enum-first
presentation, internal vocabulary, telemetry on the front door). Information
architecture, copy decks, and what each surface says are the SPEC's to change.
This file rules how the product *looks* in every state, so the amended spec can
re-cut the content without re-cutting the language. Where a surface is named
below, its **treatment** is binding and its **content** is illustrative.

**Sources.** Reference study: `.long-tail-review/design-reference-dub.md`
(workspace, read 2026-12-09). Live probe of dub.co on 2026-12-09 (served HTML of
`/` and `/pricing`; `/help`). Current register of record: SPEC-UIUX §12/§12.1,
§17 (brand). Code baseline: `main` @ `6646c18`.

---

## 1. The register in one paragraph

**A receipt, printed.** Ink on paper. One emerald, and it means one thing:
*verified*. Everything a person must read — the plain sentence, the disclosure,
what failed and why — sits at reading size on white, in the darkest ink. Chrome is
black-and-white inversion (the one forward button per view is ink; everything
else is a hairline-bordered neutral of the same size). Surfaces are white panels
drawn with 1px hairlines, holding flat gray "ledger" insets for facts. Radii are
10px on controls and 16px on panels. Motion is a single spring ease: content
blurs in once per stage, a soft ring fades in around whatever the pointer rests
on, the receipt assembles itself, and the seal comes last. Dark is the same
receipt at night — a full theme, not an afterthought — but the default is day.

---

## 2. License discipline (binding)

| Source | License | What we take | What we never take |
|---|---|---|---|
| dub (`dubinc/dub`) | AGPL-3.0-or-later | Token *values* (the neutral ladder, easing, sizes), the semantic naming scheme, component APIs and patterns (button variants, modal→drawer, soft-ring hover, kbd chips, card-selector rows, status badge scale), UX conventions | Any TSX/TS/CSS source, a line-for-line `themes.css` port, the Satoshi font, dub's brand, logos, or copy |
| shadcn/ui, Radix UI | MIT | Copy-in components as we own them | — |
| Tremor Raw | Apache-2.0 | Recipes with `// Tremor …` headers retained | — |

Everything below is re-expressed in this repo's own `@theme` block and own
components. The ladder is cited by its sRGB values so a reviewer can check a
derivation; the declaration is OKLCH.

---

## 3. Rulings

Each ruling is final for this lane. "Why" is the part a future contributor needs.

### R1 — Default theme: light. Dark is a first-class theme, not the default.

- **Light is what every visitor sees on first load.** The app does not follow
  `prefers-color-scheme` and ships no theme toggle in this slice.
- **Dark reaches full parity at the token level.** Every token has a light/dark
  pair, every contrast floor is tested in both themes, and `.dark` on `<html>`
  flips the whole system (no component carries a `dark:` override for a semantic
  color). `color-scheme` follows the class so native controls and scrollbars
  match.
- **Flipping the default is a one-line change** (`class="dark"` on `<html>`); no
  asset other than the OG image and the manifest's `background_color` assumes
  light.

**Why.**

1. *The reference is not dark-by-default.* The live probe of 2026-12-09 shows the
   served `<html>` of dub.co `/` and `/pricing` carries no `dark` class; its docs
   ship a next-themes preference script offering system/light/dark. "Dark-first"
   describes dub's screenshots and its dashboard aesthetic, not a hard default.
   (The authenticated app surfaces were not probed.)
2. *This product is read, not watched.* Its value is that a novice actually reads
   the disclosure sentences. The reading evidence favors positive polarity — dark
   text on a light background — for sustained attention and proofreading
   ([NN/g, Budiu 2020](https://www.nngroup.com/articles/dark-mode/);
   [Piepenbrock et al., *Ergonomics* 2014](https://www.tandfonline.com/doi/full/10.1080/00140139.2014.948496)).
   Both were confirmed by title and abstract snippet on 2026-12-09; the full texts
   were not read for this ruling.
3. *The metaphor is paper.* The product's central artifact is a **decision
   receipt**; its mark is a receipt stub; SPEC-UIUX §17 pins the OG image "on the
   app's light background" and ships light and dark wordmark treatments. A receipt
   that some visitors see printed in white-on-black is a different artifact.
4. *A receipt should look the same for everyone.* Following the OS would make a
   judge's receipt differ from the demo's and from the one in a support
   screenshot. Deterministic presentation is part of the honesty doctrine.
5. *The slate stays differentiated.* TraceWhy and LPVerdict are dark-default. A
   third dark lane would collapse the cross-track register distinction that
   SPEC-UIUX §12 deliberately set.

### R2 — The emerald/teal accent survives, narrowed: it is evidence ink.

Emerald and teal are **demoted from chrome accent to evidence color**. They mark
exactly two things and nothing else:

1. **Verified facts.** "Verified onchain", a passed simulation — the `success`
   voice of the status scale, and that voice's hue *is* the brand emerald.
2. **Data marks.** Chart series and legend dots (`--chart-1` emerald, `--chart-2`
   teal, …).

Plus the brand assets, where the mark keeps its emerald in both themes.

The accent is **removed** from: the asset-selection ring (now ink + a check
indicator), the all-in premium badge (now an ink pill), the confirmation checkbox
(now ink), and text selection (now a neutral tint).

Token consequence — one name, one meaning:

- `--brand-text` and `--brand-subtle` are **deleted**. They were the `success`
  pair under a second name (identical values today), which is how a *cost* came
  to wear a *success* color.
- `--brand-strong` survives as the single brand token and is used by exactly one
  thing: the mark in `public/brand/`. No component class consumes it.

**Why.**

- *A green premium is a verdict.* The all-in premium is what you pay over the
  reference. Rendering `+1.60%` in emerald reads as "good", and `−1.60%` in the
  same emerald reads as equally good. SPEC-UIUX §1 bans verdicts and §9 requires
  the sign to carry the direction. An ink pill lets `+`/`−` be the whole message.
- *Green must stay rare to stay meaningful.* If green also means "selected" and
  "brand", a novice cannot tell decoration from verification. dub's own restraint
  (brand = black/white inversion; hue = status only) is the reason its status
  badges are trusted at a glance.
- *The cross-lane identity survives where it is honest:* the mark, the "verified"
  voice, and the data marks are still unmistakably emerald/teal.

### R3 — Type pairing: Inter (UI) + Bricolage Grotesque (display) + Geist Mono (machine strings).

| Role | Face | Used for | Never for |
|---|---|---|---|
| UI | **Inter** (`next/font/google`, already wired) | Every label, sentence, button, table, badge | — |
| Display | **Bricolage Grotesque** (`next/font/google`, already wired) | The entry headline; the wordmark in brand assets | Body, numbers, chrome |
| Mono | **Geist Mono** (`next/font/google`, **new**; falls back to `ui-monospace`) | The receipt headline, mints, pool keys, hashes, base-unit amounts, decoded instruction values, diagnostic ids | Prose, labels, buttons |

Scale and hierarchy (dub's principle: hierarchy comes from the content scale,
not from size inflation):

| Step | Size / weight | Color token | Used for |
|---|---|---|---|
| Display | 36px → 48px / 600 / −0.025em tracking | `content-emphasis` | Entry headline |
| Stage title | 24px / 600 / tight | `content-emphasis` | The stage `<h1>` |
| Panel title | 18px / 600 | `content-emphasis` | Panel `<h2>` |
| Reading | **16px** / 400 / relaxed | `content-emphasis` or `content-default` | Plain-language sentences that carry a decision or a disclosure |
| Body | 14px / 400 | `content-default` | Labels, values, controls, tables |
| Dense | 12px / 400–500 | `content-subtle` | Captions, attribution badges, tags, kbd chips |

Rules: `tabular-nums` on every number; values right-aligned, labels left;
**12px is the floor for any text that carries meaning** (attribution, the
app-calculated tag, evidence pointers move up from 10–11px); `content-muted` is
for disabled and decorative text only — it is 2.6:1 on white and fails AA.

**Why.**

- *The pairing follows the reference; the display face stays ours.* dub pairs a
  grotesque display face with Inter for UI and Geist Mono for machine text. The
  approved wordmark is cut from Bricolage Grotesque outlines; changing the display
  face would mean re-drawing an approved brand asset and would edge toward
  cloning dub's identity. Inter *is* the reference's UI face.
- *The signature number must render identically everywhere.* The receipt headline
  is the product's most important glyph run, and today it uses the platform mono
  stack — SF Mono on a Mac, Consolas on Windows, Liberation Mono in a Linux
  capture. Pinning Geist Mono makes the headline, the demo, and the screenshots
  agree, and gives the count-up stable tabular figures.
- *Reading size for reading.* The plain sentences are the product. Supporting
  text steps down; attribution at 10px was not honestly readable.

### R4 — Radii: 10px controls, 16px panels.

| Element | Radius |
|---|---|
| Buttons, inputs, tooltips, toasts, inset ledgers, banners, the seal strip | **10px** (`--radius`) |
| Panels, dialogs, command menu, the empty-state icon tile | **16px** |
| Drawer (top edge) | 10px |
| kbd chips, small tags | 6px |
| Pills (session, badges), the composition bar | full |

Derived in the theme: `sm = radius − 4px`, `md = radius − 2px`, `lg = radius`,
`xl = radius + 4px`; `2xl` stays 16px.

**Why.** dub's 10px control radius at a fixed 40px control height is the
clearest single tell of the register, and it is friendlier than shadcn's 6px
without reading as a toy. 16px panels are kept from the ratified spec (the
"friendly card" register, SPEC-UIUX §12.2), so the two radii stay visibly
different steps.

### R5 — Surfaces: hairline panels on paper, flat ledger insets.

| Surface | Treatment |
|---|---|
| Page | `bg-default` (white / pure black) |
| **Panel** (every card) | `bg-default`, 1px `border-subtle`, 16px radius, 24px padding, **no shadow** |
| **Ledger inset** (fact tables, logs, detail fields, integrity block) | `bg-subtle`, 10px radius, 16px padding — a flat tint, not a card; **no border** (a `border-muted` hairline is the same value as the fill and would draw nothing) |
| Banner | `bg-{hue}-subtle`, 10px radius, icon + text, no border |
| Popover, dialog, command menu | `bg-default`, 1px `border-default`, `shadow-xl` — the only shadow in the system |
| Drawer | `bg-default`, top hairline, visible grab handle (`4×48px`, `border-default`) |
| Overlay scrim | `--scrim` (ink at 55% on light; black at 70% in dark); **no backdrop blur** |

Rules: no panel inside a panel — nested detail is an accordion or a ledger inset;
no dashed borders (they read "drop zone"); no gradients; no filled gray cards
(today's `--card` is a gray fill — panels become border-defined white, which is
what makes the ledger insets visible for the first time).

**Why.** dub's app is white panels with hairlines on white; grouping comes from
the line, not from a fill. It is flatter and calmer, and it gives the product
three honest depths — page, panel, inset — where today panel and inset share one
gray and facts sit on nothing. The scrim stays unblurred on purpose: when a
person opens issuer terms, the numbers they are reading terms *about* should stay
dimmed but legible behind the dialog.

### R6 — Neutral ladder: the reference ladder, with AA overrides where the reference fails.

Declared in OKLCH; sRGB hex shown for traceability. "dub" marks an unmodified
reference value; "AA" marks an override.

| Token | Light | | Dark | | Note |
|---|---|---|---|---|---|
| `bg-default` | `oklch(1 0 0)` | `#ffffff` | `oklch(0 0 0)` | `#000000` | dub |
| `bg-muted` | `oklch(0.985 0 0)` | `#fafafa` | `oklch(0.21 0 0)` | `#181818` | dub — lightest tint (hover, secondary surfaces) |
| `bg-subtle` | `oklch(0.97 0 0)` | `#f5f5f5` | `oklch(0.253 0 0)` | `#222222` | dub — ledger insets |
| `bg-emphasis` | `oklch(0.923 0 0)` | `#e5e5e5` | `oklch(0.373 0 0)` | `#404040` | dub — skeleton blocks, progress track |
| `bg-inverted` | `oklch(0.21 0 0)` | `#181818` | `oklch(0.985 0 0)` | `#fafafa` | dub — the ink button, the seal |
| `content-emphasis` | `oklch(0.21 0 0)` | `#181818` | `oklch(0.985 0 0)` | `#fafafa` | dub — headings, primary text |
| `content-default` | `oklch(0.373 0 0)` | `#404040` | `oklch(0.871 0 0)` | `#d4d4d4` | dub — body |
| `content-subtle` | `oklch(0.54 0 0)` | `#6f6f6f` | `oklch(0.708 0 0)` | `#a1a1a1` | **AA** (light) — the lowest step text may take; 5.1:1 on white, 4.6:1 on the ledger fill |
| `content-muted` | `oklch(0.708 0 0)` | `#a1a1a1` | `oklch(0.444 0 0)` | `#535353` | dub — **disabled/decorative only** |
| `content-inverted` | `oklch(1 0 0)` | `#ffffff` | `oklch(0 0 0)` | `#000000` | dub |
| `border-muted` | `oklch(0.97 0 0)` | `#f5f5f5` | `oklch(0.253 0 0)` | `#222222` | dub — decorative hairline on `bg-default`/`bg-muted` only; same value as `bg-subtle` |
| `border-subtle` | `oklch(0.923 0 0)` | `#e5e5e5` | `oklch(0.373 0 0)` | `#404040` | dub — panel hairlines |
| `border-default` | `oklch(0.65 0 0)` | `#8f8f8f` | `oklch(0.49 0 0)` | `#606060` | **AA** — control boundaries, ≥3:1 |
| `border-emphasis` | `oklch(0.55 0 0)` | `#717171` | `oklch(0.62 0 0)` | `#868686` | **AA** — focus ring, open state |
| `scrim` | `oklch(0.21 0 0 / 0.55)` | | `oklch(0 0 0 / 0.7)` | | new — overlay scrim |

Two structural changes from today, both to match the reference and Tailwind's
own naming: **`bg-muted` becomes the lighter step and `bg-subtle` the darker one**
(today they are swapped), and **`bg-emphasis` becomes a light step** (today it is
ink, duplicating `bg-inverted`). `border-inverted` is deleted (unused, not in the
shared schema). shadcn base tokens remain mappings: `--card` and `--popover` now
resolve to `--bg-default`; `--primary` to `--bg-inverted` with
`--primary-foreground: var(--content-inverted)`; `--destructive` to
`--error-emphasis`; `--accent` stays the neutral hover surface `var(--bg-muted)`.

**Why.** The reference ladder is coherent, and its text steps pass AA on the
page (`content-subtle` is 4.8:1 on white; dark 8.1:1 on black). They stop
passing on its own ledger fill: the reference `content-subtle` measures 4.39:1 on
`bg-subtle`, where every fact-table label sits. Its *border* steps do not pass
either: `border-default` is 1.48:1 and `border-emphasis` 2.59:1 on white, below
the 3:1 that WCAG 1.4.11 asks of control boundaries and focus indicators. WCAG AA
in the default theme is binding, so three tokens keep AA-safe overrides — the
light `content-subtle` (one step darker, so it clears 4.5:1 on white, on
`bg-muted`, and on `bg-subtle`) and both border steps — and everything else takes
the reference value. The non-advisory footer notice — a required, verbatim
disclosure — currently renders in `content-muted` (2.6:1); it moves to
`content-subtle`.

### R7 — Status scale: five hues, four voices.

Hues follow the reference (blue / green / orange / yellow / red). Values are
this repo's own: the reference's emphasis-on-subtle pairs measure 2.7–4.2:1 and
fail AA, so every pair below is solved to **≥ 4.5:1 on both its tint and the page
background, in both themes** (computed with the same OKLab → WCAG math as
`src/app/globals.test.ts`; values anchored to Tailwind v4 palette coordinates).

| Voice | Hue | Light subtle | Light emphasis | Dark subtle | Dark emphasis |
|---|---|---|---|---|---|
| `success` | emerald 166° | `oklch(0.96 0.03 166)` | `oklch(0.508 0.118 165.612)` | `oklch(0.26 0.04 166)` | `oklch(0.765 0.177 163.2)` |
| `info` | blue 257° | `oklch(0.955 0.02 257)` | `oklch(0.488 0.243 257.1)` | `oklch(0.26 0.04 257)` | `oklch(0.707 0.165 254.6)` |
| `attention` | orange 45° | `oklch(0.965 0.025 45)` | `oklch(0.553 0.195 38.4)` | `oklch(0.26 0.04 45)` | `oklch(0.75 0.183 55.9)` |
| `warning` | yellow 85° | `oklch(0.975 0.04 85)` | `oklch(0.553 0.13 66.3)` | `oklch(0.26 0.04 85)` | `oklch(0.795 0.184 86)` |
| `error` | red 25° | `oklch(0.96 0.02 25)` | `oklch(0.505 0.213 27.5)` | `oklch(0.26 0.04 25)` | `oklch(0.704 0.191 22.2)` |

Renamed from today: `destructive` → `error`; `attention` was blue and becomes
orange; `info` is added. Every status is carried by **icon + text**; hue is never
the only carrier.

**Which voices the product uses — and for what:**

| State family | Voice | Surfaces |
|---|---|---|
| Context that qualifies how to read a number; nothing is wrong | **`info`** | Session banners (pre-market, after-hours, closed) |
| Degraded or action-needed, while the content stays readable | **`attention`** | Stale banner, expired banner, taker shortfall, issuer-halt warning, failed simulation, pending corporate action |
| Verified fact | **`success`** | "Verified onchain" badge, simulation passed |
| Validation failure on user input | **`error`** | Amount field `aria-invalid` + its message — the **only** red in the product |
| *(reserved, unused in this slice)* | `warning` | — |
| A block (any `BlockedReceipt`) | **neutral ink** | Full-stage block panel — calm, one safe next action, never red |
| Transport failure | **neutral ink** | Generic honest copy + Retry — carries no verdict about the asset |

**Why.**

- *Today every banner is the same yellow.* A closed market, a stale quote, and an
  unfunded taker currently look identical, so a novice cannot tell "context" from
  "act now". Three voices fix that without adding vocabulary.
- *A novice should never have to tell orange from yellow.* `warning` stays
  declared for slate parity and is deliberately unused.
- *An honest block is not an error.* SPEC-UIUX §14 rules a block an honest, calm
  outcome; red is reserved for the one case where the user's own input is wrong.
- Chart marks follow the same bar: `--chart-4` light moves from
  `oklch(0.68 0.13 80)` (2.9:1) to `oklch(0.62 0.13 80)` (3.7:1) so every data
  mark clears 3:1 against the page.

### R8 — Controls: two voices, one height.

| Voice | Rest | Hover | Where |
|---|---|---|---|
| **Ink** (`primary`) | `bg-inverted` + `content-inverted` text, 1px `border` same color | soft ring (4px `border-subtle`), fill unchanged | The single forward action of a view |
| **Bordered** (`outline`) | `bg-default`, 1px `border-default`, `content-emphasis` text | `bg-muted` + soft ring | Every other action, including "Do nothing" and "Review issuer terms" |

Both are **40px tall, 14px medium text, 10px radius** (a 32px `sm` size exists for
dense toolbar controls). The unused muted-fill `secondary` variant is removed; no
danger variant exists because the flow has no destructive action.

Per-control state matrix (applies to both voices and to selectable panels):

| State | Treatment |
|---|---|
| Rest | As above |
| Hover | Soft ring fades in (opacity); no fill animation |
| Focus-visible | **Solid** 2px `border-emphasis` ring with 2px offset — never alpha-blended |
| Active | 70% opacity |
| Disabled | 50% opacity, no hover ring, `cursor-not-allowed`; label unchanged |
| Invalid | `error` border + icon + message (never color alone) |
| Loading | Spinner replaces the leading icon; label stays; `aria-busy` |
| Selected | 2px ink ring + a check indicator; `aria-current` / `aria-pressed` |

**Why.** One ink button per view is the reference's discipline and the product's:
it mirrors "one forward action, everything else neutral", which keeps "Do nothing"
an equal citizen (SPEC-UIUX §1). The focus ring is solid because today's
50%-alpha ring blends to roughly 1.8:1 on white — below the 3:1 an indicator
needs; a 50% ring can never reach 3:1 on white at any base color. The selected
asset gets a check indicator so selection is not carried by a ring alone.

### R9 — Motion: one spring, entrances only.

- One easing everywhere: `cubic-bezier(0.16, 1, 0.3, 1)` (ease-out-expo); tween
  durations 150–400ms.
- Named vocabulary: `fade-in-blur` 500ms (stage-content entrances — **once per
  stage transition, on the content region, not on every panel**), `fade-in` 200ms
  (overlays, toasts), `scale-in` 200ms (dialogs, chips), `slide-{up,down,left,right}-fade`
  400ms with 2px offsets (tooltips, popovers, banners arriving), `pulse` on
  skeleton blocks, the 300ms grid morph (the one sanctioned layout animation).
- **Only `transform` and `opacity` animate.** `filter: blur()` appears in exactly
  one place — inside the `fade-in-blur` keyframe — and nowhere else. There is no
  `transition: all`, and no color, background, border, or shadow transitions:
  state changes snap, and the soft ring is a pre-drawn ring layer whose *opacity*
  fades.
- The receipt choreography (SPEC-UIUX §15) is unchanged: count-up, bar growth,
  chip pop, badge settle, row cascade, statement last. Any interaction completes
  it instantly.
- `prefers-reduced-motion: reduce` → every entrance renders its final state
  immediately; the choreography is skipped; skeletons go static. Motion never
  carries state alone.

**Why.** The blur-in entrance and the spring ease are the reference's signature
feel. Constraining them to one entrance per stage keeps long reading surfaces
from shimmering, and the opacity-only ring keeps hover cheap on phones and
compliant with the transform/opacity rule.

### R10 — Chrome: a wordmark, a shortcut, a notice.

| Element | Treatment |
|---|---|
| **Header** (new, 56px, inside the composition width) | Left: the lockup at 24px, a link to `/` (the entry is the restart point — the always-visible way out). Right: a `⌘K` kbd-chip button that opens the existing command menu, desktop only |
| Stage header | Stage `<h1>` + session pill + Refresh, as today |
| **Footer** | Top hairline (`border-subtle`); the verbatim non-advisory notice in `text-sm content-subtle` (AA), `max-w-prose` |
| Command menu | 16px panel, `border-default`, `scale-in`; items highlight with `bg-muted`; shortcuts shown as kbd chips |

No navigation links, no settings, no history — SPEC-UIUX §2 stands. The header
adds brand and a discoverable trigger for a control the spec already defines; it
adds no route and no menu.

**Why.** Today the product has no chrome at all: no wordmark on screen, and the
⌘K palette is reachable only if you already know the shortcut. The reference's
kbd-chip affordance and persistent wordmark are its two most recognizable chrome
moves, and a wordmark that returns to the entry gives the "back path always
visible" rule its weakest-but-real form without inventing a new navigation
concept. The footer notice is a required disclosure and must be readable.

### R11 — Iconography and numbers

Lucide icons only (never emoji), 16px inline beside text, `aria-hidden`. Numbers:
`tabular-nums` everywhere; machine-identifiable strings (mints, pool keys,
hashes, base-unit amounts, diagnostic ids) in Geist Mono with `break-all`;
`<kbd>` is reserved for keyboard shortcuts — an onchain address is mono text in a
ledger inset with a copy button, not a key cap.

---

## 4. The eight-state control matrix, re-registered

Composition (grid areas and stage machine) is unchanged from SPEC-UIUX §13 and
may be amended by the spec revamp. Only the visual columns are ruled here.

| State | Surface | Primary control | Other controls | Numbers | Motion |
|---|---|---|---|---|---|
| `loading` | Skeleton **panels** in the exact final panel boxes: white panel, hairline, blocks in `bg-emphasis`; provider attribution already visible; queue copy at reading size | none | attribution badges | none — boxes reserved | `pulse` on blocks; reduced motion: static |
| `selecting_asset` | Display headline; **card-selector rows**: white panels, ticker + selection indicator + CTA; the preselected row carries a 2px ink ring and a check | Ink CTA on the preselected row, with its kbd chip | Bordered CTAs on other rows; `⌘K` | none | one `fade-in-blur`; soft-ring hover |
| `analyzing` | Reference panel (summary sentence at reading size, session banner in `info`, ink premium pill, ledger inset) beside the form panel; category bar | Ink forward action | Amount field (40px), disclosures | `tabular-nums`; provider badges adjacent | content swap; bar segments settle |
| `receipt` | Hero panel: banner(s), label, **mono headline**, ink premium pill, exposure sentence, composition bar, action row — beside the provenance panel with ledger inset and collapsed integrity | Ink: the preview action | Bordered, same size: terms, **"Do nothing"** | headline counts up; per-line source chips | the signature moment (§15) |
| `preview` | Phase progress (ink indicator on an `bg-emphasis` track), preflight panel with facts ledger, decoded table (mono values), route hops accordion, simulation result; **the seal last** | Ink: the forward action; once decoded, "Start over" | Terms; back to flow | mono, `tabular-nums` | statement seals in last |
| `stale` | Current stage + an `attention` banner above the numbers; the values step down to `content-subtle` (a color step, never opacity) and keep their timestamps | "Re-run analysis" takes the ink slot; the forward action is **disabled** | Refresh; terms | previous values in `content-subtle`, never swapped | banner `slide-down-fade` |
| `unavailable` (second-issuer branch) | **Same panel anatomy and entrance as the verified panel**: identity, a neutral "Quote unavailable" pill, the explanation at reading size; no error styling | Ink link to the issuer app — the only forward action | Terms; detail | **none** — no price, premium, or impact | same entrance as the verified panel |
| `blocked` | The stage **becomes** one neutral panel: what failed (`h2`), why it matters, verbatim detail fields in a ledger inset, the observed-at line at AA contrast | Ink: the one safe next action | none that dismisses; terms where the stage allows | verbatim detail only | panel replaces the stage; no dismiss |

**The seal (the unsigned-preview closing statement).** "Nothing has been signed or
sent." renders as the last element of the preview surface: a full-width inverted
strip (`bg-inverted`, `content-inverted` text, 10px radius, reading size, 600),
a lock icon, not interactive. It is the receipt's seal — the same
black-and-white inversion as the ink button, which is why it reads as the end of
the document rather than as a call to action.

**Stale is a color step, never opacity.** Dimming with `opacity` blends ink into
paper: at 60% the headline measures 2.30:1 and body text 2.18:1 in the default
theme — below AA, and exactly the kind of failure an implementer is tempted to
hide by disabling the contrast rule. Stale and expired values therefore render in
`content-subtle` (5.1:1 light / 8.1:1 dark) on every surface, including the
decoded transaction after expiry. Text that already sits in `content-subtle`
stays there: the banner, the timestamps, and the disabled forward action carry
the state, so nothing depends on the dimming. A disabled control's 50% opacity is
fine — inactive components are exempt from WCAG 1.4.3. The two existing
`opacity-60` assertions (`designed-states.test.tsx`, `use-expiry.test.tsx`)
change with the behavior: they come to assert the `content-subtle` step.

**Single-issuer state.** When no verified second issuer exists, the second column
renders a **quiet panel**: the same panel box, an empty-state icon tile (64px,
16px radius, `bg-subtle`), and the deck's single-issuer sentence at reading
size. No actions, no error styling, no dashed border. Why a panel and not a loose
sentence: the grid reserves that column, and without a panel the sentence floats
beside a full card.

---

## 5. Loading, empty, and error per surface

| Surface | Loading | Empty | Error / degraded |
|---|---|---|---|
| Entry | Instant | Zero admitted assets → quiet panel, icon tile, deck copy, **no forward action** (fail-closed) | n/a |
| Compare | Two skeleton panels with attribution + queue copy | Single-issuer quiet panel (above) | Blocked → block panel; transport → neutral panel + Retry; unsupported asset → quiet panel naming the verified alternatives |
| Amount | Summary skeleton; queue copy | — | Stale reference → `attention` banner where the premium was, last close offered separately; other blocks → block panel |
| Risks | Skeleton with attribution visible | — | Block panel inline; issuer halt → `attention` banner above the groups |
| Receipt | Skeleton hero + provenance in the exact final boxes | — | Blocked → block panel replaces the stage; stale/expired per the matrix |
| Preview | Phase progress + skeleton while building | — | Shortfall → `attention` banner + copy; failed request → `attention` banner; blocked preview → block panel, and **no seal** |
| Terms (dialog / drawer) | None (link-out) | Doc unavailable → honest notice with the observed-at timestamp | — |
| Anywhere | Toasts bottom-center for the refresh outcome | — | Toast error names the failure; never a bare "error" |

No bare spinners outside a loading button; no unexplained zero; every error copy
is what failed / why it matters / one safe next action (SPEC-UIUX §5.4).

---

## 6. Brand assets in this register

| Asset | Ruling |
|---|---|
| **Mark** (`mark.svg`, favicon set, PWA icons, apple icon) | **Unchanged.** The emerald receipt stub already is this register: ink-paper product, one emerald, knocked-out check. No regeneration |
| **Wordmark / lockup, light** | Ink becomes `content-emphasis` light → `#181818` (today `#0a0a0a`); outlines unchanged |
| **Wordmark / lockup, dark** | Ink becomes `content-emphasis` dark → `#fafafa` (today `#f5f5f5`) |
| **On-screen lockup** | The chrome header uses the light treatment in light and the dark treatment under `.dark` |
| **OG image** | Stays on light paper: white field, the 8px emerald bar, mark, wordmark, and the verbatim closing statement — **no numbers** (a sample figure would be a fabricated number). Re-rendered from the updated wordmark |
| **README badge** | Black field at 10px radius (today 6px); text unchanged |
| **Manifest** | `background_color` `#ffffff`, `theme_color` `#009966` — both already correct |
| Template leftovers | `public/{file,globe,next,vercel,window}.svg` are unreferenced create-next-app defaults and are deleted |

Rules that carry over from SPEC-UIUX §17 and stay binding: tokens only (every
SVG color comment names a token whose compiled hex matches —
`scripts/render-brand-check.ts` audits this), accent in the mark and small
glyphs only, 16px legibility floor, light and dark treatments.

**Parked files.** `scripts/render-og.ts` and `src/app/favicon.ico` carry an
uncommitted change that is not part of this work (a PNG→RGBA re-encode so the
Turbopack dev decoder accepts the ICO). Because the mark is unchanged, nothing
here needs the favicon regenerated. Re-running `render-og.ts` rewrites *every*
output, including `favicon.ico`, through that parked path — so the OG re-render
runs only after that change lands on `main`, or its regenerated `favicon.ico`
deliberately supersedes it.

---

## 7. What stays

The re-skin is content-neutral. None of the following changes:

- **Information architecture and flows** — the linear entry → compare → amount →
  risks → receipt → preview path, the stage machine, and the route-per-stage
  contract (whatever the spec revamp decides for them).
- **Every copy deck and fixed statement** — deck strings, the three action labels,
  "Nothing has been signed or sent.", the funded-taker notice, the verbatim
  non-advisory notice, the block-reason copy contract. No copy is added,
  reworded, or reordered by the re-skin.
- **The honesty doctrine** — fail-closed states, every failure named, synthetic
  fixtures visibly labelled, no fabricated numbers, no scores or verdicts, no
  buy action.
- **`<DataSourceBadge>` attribution** — text, linked logo, and placement adjacent
  to every provider-derived number; the app-computed tag and its formula
  tooltip. The re-skin only raises the badge's type to the 12px floor.
- **Receipt anatomy** — summary line first, then evidence, then actions; the
  three equal-weight actions with "Do nothing"; `asOf`/`expiresAt` visible without
  scrolling; integrity collapsed; the assembling choreography and its
  reduced-motion and interruption rules.
- **Semantics and test seams** — every `data-slot`, role, `aria-live` region,
  heading order, and label that the tests, the capture harnesses, and the demo
  recorder wait on.
- **API and data behavior**, the no-signing invariant, the CSP, and the
  script-free serving model.
- **Tests of record** — the suite stays green (baseline 904 passing).

---

## 8. How the register is verified

1. **Token contract** (`src/app/globals.test.ts`): the pinned table of §3/R6–R7
   in both themes; every `*-emphasis` ≥ 4.5:1 on its tint *and* on the default
   background; `content-subtle` ≥ 4.5:1 on `bg-default`, `bg-muted`, and
   `bg-subtle`; `border-default` ≥ 3:1; `--radius` = 10px; no `--brand-text`,
   `--brand-subtle`, or `border-inverted`.
2. **Style guard** (extended `tests/e2e/viewport.spec.ts`): no `transition-all`,
   no raw palette utilities, no `bg-black` / `text-white` / hex literals and no
   `font-family` literals outside the token sheets; no `dark:` override for a
   semantic color.
3. **Real-browser axe** on every route × every state of §4 at 360px and desktop,
   in both themes: zero violations with no rule disabled (jsdom cannot compute
   contrast; a browser can — which is what would have caught opacity-dimmed
   stale values).
4. **Computed-style probes** for the tells that screenshots cannot assert
   deterministically: control radius 10px, control height 40px, page background,
   panel border color, solid focus ring, theme flip under `.dark`, stale values
   colored by token with no element `opacity`.
5. **Per-state screenshots**, both themes, fixture-labelled where fixtures are
   shown — the review artifact for RECTOR.
6. **Layout invariants** — no horizontal scroll at 360px; skeleton and loaded
   boxes within 2px.

---

## 9. Sequencing note

The demo video is **not yet recorded**. The redesign lands first; no re-cut is
needed. `.demo-video/shot-list.md` anchors every beat on text and `data-slot`
selectors that §7 keeps intact.

---

## 10. Open questions for RECTOR

1. **Theme toggle.** Dark is at full token parity but reachable only by the
   `.dark` class. A visible toggle would add one chrome control and a pre-paint
   script under the nonce CSP. Recommended: none in this slice.
2. **Explicit back link.** The header wordmark returns to the entry. A
   stage-by-stage "Back" link would need a deck label and is a flow change —
   left to the spec revamp.
3. **A third Google Font at build.** Geist Mono adds one `next/font` fetch to the
   two the build already makes. Acceptable, or keep the platform mono stack?
4. **Dark for the demo take.** If the video should show dark, flipping the
   default is one class — but the OG image, the manifest background, and
   SPEC-UIUX §17's "light background" would need re-ruling first.
