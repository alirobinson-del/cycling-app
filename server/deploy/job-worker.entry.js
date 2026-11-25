// Deno entry for the job-worker Edge Function. Bundled by `npm run build:functions`.
import { handleWorker } from "../src/worker.ts";

Deno.serve((req) => handleWorker(req, Deno.env.toObject()));
