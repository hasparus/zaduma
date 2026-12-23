import type { createCommentsClient } from "./client.mjs";

export type Client = ReturnType<typeof createCommentsClient>;
export type Row = Awaited<ReturnType<Client["execute"]>>["rows"][number];
