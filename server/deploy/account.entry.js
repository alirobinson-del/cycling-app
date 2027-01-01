// Deno entry for the account Edge Function (invites, joining, connecting Intervals.icu).
import { handleAccount } from "../src/account-handler.ts";

Deno.serve((req) => handleAccount(req, Deno.env.toObject()));
