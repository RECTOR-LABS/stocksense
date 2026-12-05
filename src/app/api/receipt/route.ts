import { loadEnv } from "@/lib/config/env";
import {
  buildDeps,
  handleReceiptRequest,
  type PipelineDeps,
} from "@/lib/pipeline/receipt-pipeline";

/**
 * `GET /api/receipt` (SPEC-BE §6.1). The real dependency graph is
 * constructed once per server process, lazily on the first request — a
 * module-load `loadEnv()` would fail the CI build, which runs with no
 * secrets. Tests exercise `handleReceiptRequest` with injected fakes.
 */
let deps: PipelineDeps | null = null;
function realDeps(): PipelineDeps {
  deps ??= buildDeps(loadEnv());
  return deps;
}

export async function GET(request: Request): Promise<Response> {
  return handleReceiptRequest(request, realDeps());
}
