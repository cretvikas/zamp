import type { RawEvent } from "../fold";
import { eventsFor } from "./pipeline";

/**
 * Server-sent events over the run_events table. Polling the log keeps one source of truth, works
 * across serverless instances, and lets EventSource resume from Last-Event-ID after a drop.
 */
export function sseResponse(req: Request, submissionId: string, map: (e: RawEvent) => RawEvent) {
  const encoder = new TextEncoder();
  let last = Number(req.headers.get("last-event-id") ?? new URL(req.url).searchParams.get("after") ?? 0);
  let closed = false;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (s: string) => controller.enqueue(encoder.encode(s));
      req.signal.addEventListener("abort", () => {
        closed = true;
      });
      let idle = 0;
      while (!closed) {
        const events = await eventsFor(submissionId, last);
        for (const e of events) {
          last = e.seq;
          send(`id: ${e.seq}\ndata: ${JSON.stringify(map(e))}\n\n`);
          if (e.stage === "run" && e.state === "done") closed = true;
        }
        idle = events.length ? 0 : idle + 1;
        if (idle % 40 === 39) send(": keep-alive\n\n");
        if (idle > 1200) break;
        if (!closed) await new Promise((r) => setTimeout(r, 150));
      }
      try {
        send("event: end\ndata: {}\n\n");
        controller.close();
      } catch {}
    },
    cancel() {
      closed = true;
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
