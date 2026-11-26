import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { DocInput, StructuredRequest } from "./llm";

let client: Anthropic | null = null;
const getClient = () => (client ??= new Anthropic({ timeout: 90_000 }));

function docBlock(d: DocInput): Anthropic.ContentBlockParam {
  const data = Buffer.from(d.data).toString("base64");
  if (d.mime === "application/pdf") {
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data } };
  }
  return {
    type: "image",
    source: { type: "base64", media_type: d.mime as "image/png" | "image/jpeg" | "image/webp", data },
  };
}

export async function claudeStructured<S extends z.ZodType>(req: StructuredRequest<S>, model: string): Promise<z.infer<S>> {
  const response = await getClient().messages.parse({
    model,
    max_tokens: 16000,
    system: req.system,
    output_config: { effort: req.effort, format: zodOutputFormat(req.schema) },
    messages: [{ role: "user", content: [...req.docs.map(docBlock), { type: "text", text: req.text }] }],
  });
  if (response.stop_reason === "refusal") throw new Error("Model declined the request");
  if (response.parsed_output == null) throw new Error("Model output failed schema validation");
  return response.parsed_output as z.infer<S>;
}
