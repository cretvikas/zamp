import { STAGES, type StageId } from "./stages";
import type { StageState } from "./types";

export interface RawEvent {
  seq: number;
  stage: string;
  state: string;
  payload: string | null;
  at: string;
  duration_ms: number | null;
}

export interface StageView {
  id: StageId;
  n: number;
  title: string;
  blurb: string;
  engine: string;
  state: StageState;
  summary?: string;
  waiting?: string;
  durationMs?: number;
  payload?: Record<string, unknown>;
  startedAt?: string;
}

/** The run view is a fold over the event log, so what streams in is exactly what is stored. */
export function foldEvents(events: RawEvent[]): { stages: StageView[]; done: boolean; lastSeq: number } {
  const stages: StageView[] = STAGES.map((s) => ({ id: s.id, n: s.n, title: s.title, blurb: s.blurb, engine: s.engine, state: "queued" }));
  let done = false;
  let lastSeq = 0;
  for (const e of events) {
    lastSeq = e.seq;
    if (e.stage === "run") {
      if (e.state === "done") done = true;
      continue;
    }
    const st = stages.find((x) => x.id === e.stage);
    if (!st) continue;
    let p: Record<string, unknown> = {};
    try {
      p = e.payload ? JSON.parse(e.payload) : {};
    } catch {}
    if (e.state === "running") {
      st.state = "running";
      st.startedAt ??= e.at;
      if (p.waiting) st.waiting = p.waiting as string;
      st.payload = { ...st.payload, ...p };
    } else {
      st.state = e.state as StageState;
      st.summary = p.summary as string;
      st.durationMs = e.duration_ms ?? st.durationMs;
      st.payload = { ...st.payload, ...p };
      st.waiting = undefined;
    }
  }
  return { stages, done, lastSeq };
}
