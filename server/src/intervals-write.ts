// Write access to the Intervals.icu calendar. Import only from commit.ts (lint-enforced).
import { IntervalsClient, type IntervalsEvent } from "./intervals";

export class IntervalsWriter extends IntervalsClient {
  upsertEvents(events: IntervalsEvent[]) {
    return this.request<IntervalsEvent[]>("POST", "/athlete/0/events/bulk?upsert=true", events);
  }
  /** Only for draft days that were never pushed to Wahoo (spec 4.6: no deletes on committed days). */
  deleteEvent(id: number) {
    return this.request<void>("DELETE", `/athlete/0/events/${id}`);
  }
  setCommute(activityId: string, commute: boolean) {
    return this.request<unknown>("PUT", `/activity/${activityId}`, { commute });
  }
}
