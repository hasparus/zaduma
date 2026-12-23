import { createClient as createLibsqlClient } from "@libsql/client/web";
import { createClient as createTursoClient } from "@tursodatabase/serverless/compat";

export function createCommentsClient(
  config: { url: string; authToken: string },
  libsql = createLibsqlClient,
) {
  return config.url.startsWith("turso://")
    ? createTursoClient(config)
    : libsql(config);
}
