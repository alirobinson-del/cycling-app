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
  /** Set FTP on the Ride sport settings, so Intervals.icu and the Bolt's targets use the new value. */
  async setRideFtp(ftp: number) {
    const a = await this.athlete();
    const ride = (a.sportSettings as { id: number; types?: string[] }[] | undefined)?.find((s) => s.types?.includes("Ride"));
    if (!ride) throw new Error("No Ride sport settings in Intervals.icu");
    return this.request<unknown>("PUT", `/athlete/0/sport-settings/${ride.id}`, { ftp });
  }
  setCommute(activityId: string, commute: boolean) {
    return this.request<unknown>("PUT", `/activity/${activityId}`, { commute });
  }
}
