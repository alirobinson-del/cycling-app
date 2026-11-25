# M0b spike results (25 November 2026)

All calls were made from the build container with Ali's personal Intervals.icu API key (basic auth, username `API_KEY`), injected by the environment proxy. Scripts: `scripts/compile-session.ts`, plus the curl calls described below.

| Question | Result | Design consequence |
|---|---|---|
| API key works, athlete id `0` | Yes. Timezone Europe/London, ride FTP 390, LTHR 162, max HR 179. | Seed `profile` from `/athlete/0` (FTP, max HR). |
| Wahoo connected to Intervals.icu | Yes: `wahoo_sync_activities` and `wahoo_upload_workouts` are both on. | Matches the design. |
| Bolt rides arrive in full | Yes. All 36 activities found (25 Aug to 21 Sep) have source `WAHOO`. Streams return per-second `watts`, `heartrate` and `time`. 4 short rides have no load. | Analysis can run on Intervals.icu streams. No Strava dependency. |
| **No rides after 21 September** | 0 activities from 22 Sep to 25 Nov, and CTL is about 14. | **Ali to check:** either the Wahoo activity sync has stopped or there has been no riding. The plan needs current fitness data. |
| History depth | Only back to 25 Aug. | Strava bulk archive not yet uploaded to Intervals.icu. |
| Compiled workout accepted | Yes. `events/bulk?upsert=true` created the event, and Intervals.icu parsed it as 30 min, load 13, the same as `estimateTss`. | The compiler output format is confirmed. |
| Edit with the same `external_id` | Updates the same event (id 160576308). No duplicate in Intervals.icu. | Upsert by `external_id` works as designed. |
| Edits on the Bolt | Ali confirmed the edited workout appeared on the Bolt's plan for 26 Nov. | The full route works: core compiler, Intervals.icu, Wahoo, Bolt. |
| Deletes on the Bolt | **Deletes don't reliably reach the Bolt.** The event was deleted from Intervals.icu on 25 Nov (API 404 since), but the workout was still on the Bolt the next day, and still there after a manual Bolt sync. Ali is happy to leave it. Intervals.icu removes Wahoo copies only during its scheduled upload, and its forum has repeated reports of deletes not reaching Wahoo. The ELEMNT has no delete button, and Wahoo's Cloud API won't let our app delete plans that Intervals.icu uploaded. | **Never rely on delete for days 1–7.** A dropped committed session is overwritten (same `external_id`) with its replacement or an optional 30-min recovery spin, so the Bolt always shows something current. Only draft days (8–14), which never reached the Bolt, are deleted. |
| Wahoo delivery status in the API | The event has no "delivered" field, only `push_errors`, which was `null` after the push. | Card states: "Planned" by default, and "Not on your Bolt" only when `push_errors` is non-null. The app never claims "On your Bolt". |
| Commute write-back | `PUT /activity/{id}` with `{"commute": true}` works. It was tested on one short ride and reverted. | One-tap commute tag confirmed. |
| Planned-to-actual link | Events carry `paired_activity_id`. | Use it first when matching a ride to its planned session. |
| Webhooks with a personal key | Not tested: they need a public endpoint, which needs Supabase. | The 10-minute poll stays the guaranteed path (spec 4.2). |
| Edge Function timing | Not tested: needs Supabase and an Anthropic key. | Still open. |
| Weight | Intervals.icu has 90 kg; the spec assumed about 93 kg. | **Ali to confirm.** The app will read weight from Intervals.icu. |
| Analysis engine on real rides | Ran `scripts/check-analysis.ts` on Ali's 6 biggest rides (Aug to Sep). Average power is within 1–2% of Intervals.icu, with ours slightly higher (probably how missing samples are counted). Bests and flags look plausible, and no false flags. | Use Intervals.icu's own averages for display; ours are for rep analysis. |
| Older history | Importing older data is an Intervals.icu premium feature, and Ali is staying on the free plan. Wahoo was reconnected on 25 Nov, but rides from 22 Sep to 25 Nov haven't arrived. | Start fresh: the first 2–3 weeks of the first block act as the baseline. Optionally, upload individual FIT files by hand (free). |

Clean-up: test event 160576308 was deleted on 25 Nov.
