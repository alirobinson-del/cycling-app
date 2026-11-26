// Web Push subscription for the installed app (iOS 16.4+ home-screen apps, Android, desktop).
import { supabase } from "./remote";

const KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;

export function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && Boolean(KEY);
}

function keyBytes(b64: string): Uint8Array {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function pushEnabled(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted") return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return Boolean(await reg?.pushManager.getSubscription());
}

/** Must be called from a tap (iOS requires a user gesture for the permission prompt). */
export async function enablePush(): Promise<string | null> {
  if (!pushSupported()) return "Notifications need the app installed on your Home Screen (iOS 16.4 or later).";
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return "Notifications are blocked. Turn them on in iPhone Settings, Notifications, Coach.";
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(KEY!) }));
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  if (!supabase) return "Not signed in";
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return "Not signed in";
  const { error } = await supabase.from("push_subscriptions").upsert({ user_id: u.user.id, endpoint: json.endpoint, keys: json.keys }, { onConflict: "endpoint" });
  return error ? error.message : null;
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await supabase?.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}
