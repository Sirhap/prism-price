/** Read one OpenAI-compatible SSE response. Expose only visible, terminal-prose deltas. */
export async function readProviderStream(body: ReadableStream<Uint8Array>,
                                         renderDelta: (text: string) => void,
                                         maxBytes: number): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  const maxTextLength = 8192;
  let wireBytes = 0;
  let partial = "";
  let scan = 0;
  let data: string[] = [];
  let text = "";
  let done = false;
  let event = "";

  function dispatch() {
    const payload = data.join("\n");
    data = [];
    const name = event;
    event = "";
    if (name === "error") throw new Error("provider_stream_error");
    if (!payload) return;
    if (payload === "[DONE]") {
      done = true;
      return;
    }
    const frame = JSON.parse(payload);
    if (!frame || typeof frame !== "object" || frame.error || !Array.isArray(frame.choices)) {
      throw new Error("invalid_provider_event");
    }
    const choice = frame.choices.find((row: { index?: number } | null) => row && (row.index ?? 0) === 0);
    if (!choice) return; // A usage-only tail frame is allowed.
    const finish = choice.finish_reason;
    const delta = choice.delta;
    if ((finish !== null && finish !== undefined && finish !== "stop") ||
        delta?.tool_calls || delta?.function_call || delta?.refusal) {
      throw new Error("non_prose_provider_stream");
    }
    // reasoning_content and any provider metadata remain private even if included beside content.
    if (typeof delta?.content === "string" && delta.content) {
      if (text.length + delta.content.length > maxTextLength) throw new Error("provider_stream_text_too_large");
      text += delta.content;
      renderDelta(delta.content);
    }
    // An explicit stop ends the completion. Ignore trailing usage or any later text and release the response.
    if (finish === "stop") done = true;
  }

  function consume(incoming: string, end = false) {
    partial += incoming;
    let start = 0;
    let i = scan;
    for (; i < partial.length && !done; ++i) {
      const separator = partial[i];
      if (separator !== "\r" && separator !== "\n") continue;
      if (separator === "\r" && i + 1 === partial.length && !end) break;
      const line = partial.slice(start, i);
      if (separator === "\r" && partial[i + 1] === "\n") i++;
      start = i + 1;
      if (!line) {
        dispatch();
      } else if (line.startsWith("data:")) {
        data.push(line.slice(5).replace(/^ /, ""));
      } else if (line.startsWith("event:")) {
        event = line.slice(6).replace(/^ /, "");
      }
    }
    partial = partial.slice(start);
    scan = i - start;
    if (partial.length > 32768) throw new Error("provider_stream_line_too_large");
  }

  try {
    while (!done) {
      const chunk = await reader.read();
      if (chunk.done) {
        consume(decoder.decode(), true);
        if (!done) throw new Error("incomplete_provider_stream");
        break;
      }
      wireBytes += chunk.value.length;
      if (wireBytes > maxBytes) throw new Error("model_response_too_large");
      consume(decoder.decode(chunk.value, { stream: true }));
    }
    if (!text.trim()) throw new Error("empty_provider_stream");
    return text.trim();
  } finally {
    // On errors or after [DONE], release the underlying response without reading any trailing data.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
