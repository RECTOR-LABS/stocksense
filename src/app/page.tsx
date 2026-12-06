import { EntryScreen } from "@/components/entry/entry-screen";

/**
 * The entry route reads the admitted catalogue per request (env +
 * committed evidence, SPEC-BE §2.3); CI builds run with no secrets, so
 * the route is never prerendered and `loadSupportedAssets` only ever
 * executes on a configured server.
 */
export const dynamic = "force-dynamic";

/** Route entry for `/` (SPEC-FE §2 route 1). */
export default function EntryRoute() {
  return <EntryScreen />;
}
