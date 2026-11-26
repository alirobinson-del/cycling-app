// Phone notifications (spec 4.10) via Web Push. Only two kinds by design, plus the FTP result:
// "Debrief ready" and "Plan changed" (when an automatic rule changes days on the Bolt).
import type { SupabaseClient } from "@supabase/supabase-js";
import webpush from "web-push";

export interface Note {
  title: string;
  body: string;
  url: string; // in-app route, e.g. "/#debrief"
  tag: string; // replaces an earlier notification with the same tag
}

export interface Notifier {
  send(n: Note): Promise<void>;
}

export const silentNotifier: Notifier = { send: async () => undefined };

/** Sends to every saved subscription; drops ones the push service says are gone. Never throws. */
export function webPushNotifier(db: SupabaseClient, keys: { publicKey?: string; privateKey?: string }): Notifier {
  if (!keys.publicKey || !keys.privateKey) return silentNotifier;
  webpush.setVapidDetails("https://cycling-app-lac.vercel.app", keys.publicKey, keys.privateKey);
  return {
    async send(n) {
      const { data } = await db.from("push_subscriptions").select("id, endpoint, keys");
      for (const s of data ?? []) {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(n), { TTL: 6 * 3600, urgency: "normal" });
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
        }
      }
    },
  };
}
