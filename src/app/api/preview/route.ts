import { loadEnv } from "@/lib/config/env";
import {
  buildDeps,
  handlePreviewRequest,
  type PipelineDeps,
} from "@/lib/pipeline/receipt-pipeline";

/**
 * `POST /api/preview` (SPEC-BE §6.2). The real dependency graph is
 * constructed once per server process, lazily on the first request — a
 * module-load `loadEnv()` would fail the CI build, which runs with no
 * secrets. Tests exercise `handlePreviewRequest` with injected fakes.
 *
 * `SDD_FIXTURES=1` (dev/evidence-only, never set in any deployment or CI
 * run — the grep guard in fixture-deps.test.ts asserts that) swaps in the
 * fixture-backed dependency graph instead. The fixture module is imported
 * dynamically: a production server never loads it, so its module-scope
 * fixture reads never run outside the switch.
 */
let deps: PipelineDeps | null = null;
async function resolveDeps(): Promise<PipelineDeps> {
  if (deps !== null) return deps;
  if (process.env.SDD_FIXTURES === "1") {
    const { buildFixtureDeps } = await import("@/lib/pipeline/fixture-deps");
    deps = buildFixtureDeps();
  } else {
    deps = buildDeps(loadEnv());
  }
  return deps;
}

export async function POST(request: Request): Promise<Response> {
  return handlePreviewRequest(request, await resolveDeps());
}
