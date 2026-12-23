export const commentIdPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function articleUrl(site: string, postPath: string): string {
  return new URL(postPath.replace(/\/+$/, "") + "/", site).href;
}

export function commentUrl(site: string, id: string): string {
  return new URL("/comments/" + id, site).href;
}
