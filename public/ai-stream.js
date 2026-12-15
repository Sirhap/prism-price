/* Shared PRISM SSE reader. Only known answer events reach the UI. */
(() => {
  const MAX_EVENT = 512 * 1024;
  const MAX_DRAFT = 96 * 1024;
  const EVENT_STREAM = /^text\/event-stream(?:\s*;|$)/i;
  const PHASES = new Set(["catalog", "model", "verify"]);

  class StreamError extends Error {
    constructor(publicMessage = "") {
      super("AI response stream ended before completion");
      this.publicMessage = publicMessage;
    }
  }

  async function readResponse(response, { signal, onPhase, onDelta } = {}) {
    if (!response.ok || !EVENT_STREAM.test(response.headers.get("Content-Type") || "")) {
      return response.json().catch(() => null);
    }
    if (!response.body) throw new StreamError();
    signal?.throwIfAborted();
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const stop = () => { void reader.cancel().catch(() => {}); };
    signal?.addEventListener("abort", stop, { once: true });

    let buffer = "";
    let name = "";
    let data = [];
    let size = 0;
    let answerSize = 0;

    function process(line) {
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (!line) {
        const event = name;
        const payloadLines = data;
        name = "";
        data = [];
        size = 0;
        if (!payloadLines.length || !["phase", "delta", "done", "error"].includes(event)) return;
        let payload;
        try { payload = JSON.parse(payloadLines.join("\n")); } catch { throw new StreamError(); }
        if (event === "error") {
          throw new StreamError(typeof payload?.error === "string" ? payload.error.slice(0, 500) : "");
        }
        if (event === "done") {
          if (typeof payload?.message !== "string") throw new StreamError();
          return payload;
        }
        if (event === "phase" && PHASES.has(payload?.phase)) onPhase?.(payload.phase);
        if (event === "delta" && typeof payload?.text === "string" && payload.text) {
          answerSize += payload.text.length;
          if (answerSize > MAX_DRAFT) throw new StreamError();
          onDelta?.(payload.text);
        }
        return;
      }
      size += line.length + 1;
      if (size > MAX_EVENT) throw new StreamError();
      const separator = line.indexOf(":");
      if (separator < 0) return;
      const field = line.slice(0, separator);
      const value = line.slice(separator + 1).replace(/^ /, "");
      if (field === "event") name = value;
      else if (field === "data") data.push(value);
    }

    try {
      for (;;) {
        const { done, value } = await reader.read();
        signal?.throwIfAborted();
        if (done) {
          decoder.decode(); // Validate any unfinished multibyte sequence.
          throw new StreamError(); // Only a complete done event commits an answer.
        }
        buffer += decoder.decode(value, { stream: true });
        let cursor = 0;
        let newline;
        while ((newline = buffer.indexOf("\n", cursor)) !== -1) {
          const final = process(buffer.slice(cursor, newline));
          if (final) return final;
          cursor = newline + 1;
        }
        buffer = buffer.slice(cursor);
        if (buffer.length + size > MAX_EVENT) throw new StreamError();
      }
    } finally {
      signal?.removeEventListener("abort", stop);
      stop();
      reader.releaseLock();
    }
  }

  // Paint the first real delta immediately, then limit expensive Markdown rebuilds.
  function createDraft(render) {
    let content = "";
    let shown = "";
    let timer = 0;
    const flush = () => {
      clearTimeout(timer);
      timer = 0;
      if (shown === content) return;
      shown = content;
      render(content);
    };
    return {
      append(text) {
        if (!text) return;
        content += text;
        if (!shown) flush();
        else if (!timer) timer = setTimeout(flush, 75);
      },
      hasText: () => Boolean(content),
      flush,
      cancel() {
        clearTimeout(timer);
        timer = 0;
      },
    };
  }

  window.PrismAiStream = Object.freeze({ readResponse, createDraft, StreamError });
})();
