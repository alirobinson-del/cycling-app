// The database as one rider sees it. The server's key can reach every row, so nothing that works
// for a rider is given the raw client: every read, change and delete here is limited to their
// rows, and every row written is stamped with their id.
import type { SupabaseClient } from "@supabase/supabase-js";

type Table = ReturnType<SupabaseClient["from"]>;
export type RiderTable = Pick<Table, "select" | "insert" | "upsert" | "update" | "delete">;
type Loose = Record<"select" | "insert" | "upsert" | "update" | "delete", (...a: unknown[]) => { eq(c: string, v: string): unknown }>;

export class RiderDb {
  readonly #client: SupabaseClient;
  constructor(
    client: SupabaseClient,
    readonly userId: string,
  ) {
    if (!userId) throw new Error("RiderDb needs a rider");
    this.#client = client;
  }

  from(table: string): RiderTable {
    const t = () => this.#client.from(table) as unknown as Loose;
    const mine = (q: { eq(c: string, v: string): unknown }) => q.eq("user_id", this.userId);
    const stamp = (v: unknown) => (Array.isArray(v) ? v.map((r) => ({ ...r, user_id: this.userId })) : { ...(v as object), user_id: this.userId });
    return {
      select: (...a: unknown[]) => mine(t().select(...a)),
      insert: (v: unknown, ...a: unknown[]) => t().insert(stamp(v), ...a),
      upsert: (v: unknown, ...a: unknown[]) => t().upsert(stamp(v), ...a),
      update: (v: unknown, ...a: unknown[]) => mine(t().update(stamp(v), ...a)),
      delete: (...a: unknown[]) => mine(t().delete(...a)),
    } as unknown as RiderTable;
  }
}
