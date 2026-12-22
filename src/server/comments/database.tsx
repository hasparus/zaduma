import type { createClient } from "@libsql/client/web";

export type Client = ReturnType<typeof createClient>;
export type Row = Awaited<ReturnType<Client["execute"]>>["rows"][number];
