"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { STAGE_ROUTES, useShellStore } from "@/lib/state/shell-store";

/** The switcher catalogue default (SPEC-FE §2: NVDA + TSLA cards). */
const SWITCHER_ASSETS = ["NVDA", "TSLA"] as const;

/** Stage-jump labels; literals until the copy-deck task absorbs them. */
const STAGE_LABELS = {
  selecting_asset: "Selecting asset",
  analyzing: "Analyzing",
  receipt: "Receipt",
  preview: "Preview",
} as const;

/**
 * Global ⌘K palette (SPEC-FE §1.2): jump to a stage, switch the
 * selected asset, or open issuer terms. Routes are the URL truth —
 * stage items navigate, and each page rehydrates the store stage from
 * its route on mount.
 */
export function CommandMenu() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const selectAsset = useShellStore((state) => state.selectAsset);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const go = (route: string) => {
    setOpen(false);
    router.push(route);
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Command menu"
      description="Jump to a stage, asset, or issuer terms."
    >
      <CommandInput placeholder="Jump to a stage, asset, or issuer terms" />
      <CommandList>
        <CommandEmpty>No matching destination.</CommandEmpty>
        <CommandGroup heading="Stages">
          {(
            Object.entries(STAGE_ROUTES) as [
              keyof typeof STAGE_ROUTES,
              string,
            ][]
          ).map(([stage, route]) => (
            <CommandItem
              key={stage}
              value={STAGE_LABELS[stage]}
              onSelect={() => go(route)}
            >
              {STAGE_LABELS[stage]}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Assets">
          {SWITCHER_ASSETS.map((symbol) => (
            <CommandItem
              key={symbol}
              value={symbol}
              onSelect={() => {
                selectAsset(symbol);
                go("/");
              }}
            >
              {symbol}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Reference">
          <CommandItem value="Issuer terms" onSelect={() => go("/terms")}>
            Issuer terms
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
