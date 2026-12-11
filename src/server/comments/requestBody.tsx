export async function readSmallBody(
  request: Request,
  limit: number,
): Promise<string | undefined> {
  const size = request.headers.get("content-length");
  if (size && Number(size) > limit) return;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decode = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decode.decode();
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        return;
      }
      text += decode.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}
