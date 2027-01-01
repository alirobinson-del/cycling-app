// The rider's bike computer, in the words the app and its notifications use.

export type Device = "wahoo" | "garmin";

export interface DeviceWords {
  /** "your Bolt" */
  unit: string;
  /** The phone app that carries workouts to it. */
  app: string;
  /** What to do after a change. */
  sync: string;
  /** Before riding. */
  before: string;
  /** Who Intervals.icu exchanges rides and workouts with. */
  service: string;
}

export const DEVICE_WORDS: Record<Device, DeviceWords> = {
  wahoo: { unit: "Bolt", app: "Wahoo app", sync: "Open the Wahoo app and sync", before: "Sync Wahoo before riding.", service: "Wahoo" },
  garmin: { unit: "Garmin", app: "Garmin Connect app", sync: "Open Garmin Connect and sync", before: "Sync Garmin Connect before riding.", service: "Garmin" },
};
