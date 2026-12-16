export type AssistantPhase = "catalog" | "model" | "verify";

export interface AssistantProgress {
  signal: AbortSignal;
  phase(phase: AssistantPhase): void;
  delta(text: string): void;
}

export function wantsAssistantStream(request: Request): boolean {
  return (request.headers.get("Accept") || "").split(",").some(value => {
    const [media, ...parameters] = value.trim().toLowerCase().split(";");
    return media.trim() === "text/event-stream" && !parameters.some(p => /^\s*q\s*=\s*0(?:\.0+)?\s*$/.test(p));
  });
}

export class AssistantStreamError extends Error {}

const producerCompletions = new WeakMap<ReadableStream, Promise<void>>();

/** Allows request accounting to await the producer without reading or buffering the SSE body. */
export function assistantStreamCompletion(response: Response): Promise<void> | undefined {
  return response.body ? producerCompletions.get(response.body) : undefined;
}

export function assistantEventResponse<T>(signal: AbortSignal,
                                          produce: (progress: AssistantProgress) => Promise<T>): Response {
  const encoder = new TextEncoder();
  const execution = new AbortController();
  let finishProducer!: () => void;
  const completion = new Promise<void>(resolve => { finishProducer = resolve; });
  let open = true;
  let finish: () => void;
  const cancelFromRequest = () => {
    execution.abort();
    finish();
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      finish = () => {
        signal.removeEventListener("abort", cancelFromRequest);
        if (!open) return;
        open = false;
        controller.close();
      };
      signal.addEventListener("abort", cancelFromRequest, { once: true });
      if (signal.aborted) cancelFromRequest();
      function emit(event: "phase" | "delta" | "done" | "error", data: unknown) {
        if (!open || execution.signal.aborted) return;
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      }
      void (async () => {
        try {
          if (execution.signal.aborted) return;
          const payload = await produce({
            signal: execution.signal,
            phase: phase => emit("phase", { phase }),
            delta: text => emit("delta", { text }),
          });
          emit("done", payload);
        } catch (error) {
          emit("error", { error: error instanceof AssistantStreamError ? error.message : "回答中断，请稍后手动重试。" });
        } finally {
          try { finish(); } finally { finishProducer(); }
        }
      })();
    },
    cancel() {
      open = false;
      signal.removeEventListener("abort", cancelFromRequest);
      execution.abort();
    },
  });
  producerCompletions.set(stream, completion);
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Accept",
  } });
}
