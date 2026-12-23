import { createClient as createLibsqlClient } from "@libsql/client/web";
import { createClient as createTursoClient } from "@tursodatabase/serverless/compat";

/**
 * @param {{ url: string, authToken: string }} config
 * @param {typeof createLibsqlClient} [libsql]
 */
export function createCommentsClient(config, libsql = createLibsqlClient) {
  return config.url.startsWith("turso://")
    ? createTursoClient(config)
    : libsql(config);
}
