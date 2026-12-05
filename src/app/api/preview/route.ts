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
 */
let deps: PipelineDeps | null = null;
function realDeps(): PipelineDeps {
  deps ??= buildDeps(loadEnv());
  return deps;
}

export async function POST(request: Request): Promise<Response> {
  return handlePreviewRequest(request, realDeps());
}
