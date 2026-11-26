// The one door to a vision model. Stages 2 and 6 call this and do not know which provider answered.
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { claudeStructured } from "./claude";

export interface DocInput {
  kind: string;
  filename: string;
  mime: string;
  data: Uint8Array;
}

export interface StructuredRequest<S extends z.ZodType> {
  schema: S;
  system: string;
  docs: DocInput[];
  text: string;
  effort: "low" | "medium";
}

const hasGemini = () => !!process.env.GEMINI_API_KEY;
export const hasModel = () => hasGemini() || !!process.env.ANTHROPIC_API_KEY;
export const modelName = () =>
  hasGemini() ? process.env.GEMINI_MODEL || "gemini-3.5-flash-lite" : process.env.VENDORGATE_MODEL || "claude-opus-5-5";

let gemini: GoogleGenAI | null = null;
const geminiClient = () =>
  (gemini ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 90_000, retryOptions: { attempts: 2 } } }));

/** Seconds to wait for a short rate limit. A long one, like a daily quota, returns null. */
export function shortRetryDelay(message: string): number | null {
  const m = message.match(/retry in ([\d.]+)s\b/i) ?? message.match(/"retryDelay":\s*"(\d+)s"/);
  const seconds = m ? Number(m[1]) : NaN;
  return seconds > 0 && seconds <= 30 ? seconds : null;
}

async function geminiStructured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<z.infer<S>> {
  try {
    return await geminiCall(req);
  } catch (e) {
    const delay = shortRetryDelay(e instanceof Error ? e.message : "");
    if (delay === null) throw e;
    await new Promise((r) => setTimeout(r, (delay + 1) * 1000));
    return geminiCall(req);
  }
}

async function geminiCall<S extends z.ZodType>(req: StructuredRequest<S>): Promise<z.infer<S>> {
  const { $schema: _drop, ...jsonSchema } = z.toJSONSchema(req.schema) as Record<string, unknown>;
  const response = await geminiClient().models.generateContent({
    model: modelName(),
    contents: [{
      role: "user",
      parts: [
        ...req.docs.map((d) => ({ inlineData: { mimeType: d.mime, data: Buffer.from(d.data).toString("base64") } })),
        { text: req.text },
      ],
    }],
    config: {
      systemInstruction: req.system,
      temperature: 0,
      responseMimeType: "application/json",
      responseJsonSchema: jsonSchema,
    },
  });
  if (!response.text) throw new Error(`Empty model response (${response.candidates?.[0]?.finishReason ?? "no candidates"})`);
  // Parsed against the schema here too, so a malformed reply throws and the stage's fallback applies.
  return req.schema.parse(JSON.parse(response.text));
}

/** Provider errors arrive as raw JSON. This is what an admin reads. */
export function shortError(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  try {
    const { error } = JSON.parse(message) as { error: { code: number; status: string } };
    const why: Record<number, string> = { 429: "quota used up", 503: "model overloaded", 504: "model timed out" };
    return `${why[error.code] ?? error.status} (${error.code})`;
  } catch {
    return message.slice(0, 160);
  }
}

/** A reply that arrived but does not fit the schema, as opposed to a provider that did not answer. */
export const isMalformed = (e: unknown) => e instanceof SyntaxError || e instanceof z.ZodError;

/** One structured call. Throws on a refusal or a schema failure, so each stage applies its own fallback. */
export function structured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<z.infer<S>> {
  return hasGemini() ? geminiStructured(req) : claudeStructured(req, modelName());
}

export async function listGeminiModels(): Promise<string[]> {
  const out: string[] = [];
  for await (const m of await geminiClient().models.list()) {
    if (m.name?.includes("gemini") && m.supportedActions?.includes("generateContent")) out.push(m.name.replace("models/", ""));
  }
  return out;
}
