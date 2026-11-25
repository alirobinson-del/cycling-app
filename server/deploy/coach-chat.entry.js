// Deno entry for the coach-chat Edge Function (called by the app with the rider's JWT).
import { handleCoach } from "../src/coach-handler.ts";

Deno.serve((req) => handleCoach(req, Deno.env.toObject()));
