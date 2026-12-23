import type { createClient as createLibsqlClient } from "@libsql/client/web";
import type { createClient as createTursoClient } from "@tursodatabase/serverless/compat";

export function createCommentsClient(
  config: { url: string; authToken: string },
  libsql?: typeof createLibsqlClient,
): ReturnType<typeof createLibsqlClient> | ReturnType<typeof createTursoClient>;
