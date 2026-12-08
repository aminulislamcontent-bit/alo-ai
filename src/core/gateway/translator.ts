import { NormalizedMessage } from "./compressor";

export interface UnifiedChatRequest {
  model: string;
  messages: NormalizedMessage[];
  temperature?: number;
  max_tokens?: number;
  stream?: boolean;
  compression?: string;
  tools?: any[];
}

export function extractTextFromContent(content: any): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part?.type === "text" && typeof part.text === "string") return part.text;
        if (part?.type === "input_text" && typeof part.text === "string") return part.text;
        if (typeof part?.text === "string") return part.text;
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  if (content && typeof content === "object" && typeof content.text === "string") {
    return content.text;
  }
  return String(content ?? "");
}

export function normalizeOpenAiRequest(body: any): UnifiedChatRequest {
  const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
  const messages: NormalizedMessage[] = rawMessages.map((m: any) => ({
    role:
      m.role === "system" || m.role === "developer"
        ? "system"
        : m.role === "assistant"
        ? "assistant"
        : m.role === "tool"
        ? "tool"
        : "user",
    content: extractTextFromContent(m.content),
    name: m.name,
    tool_call_id: m.tool_call_id
  }));

  return {
    model: String(body?.model || "alo/coding-free-cascade"),
    messages,
    temperature: typeof body?.temperature === "number" ? body.temperature : undefined,
    max_tokens: typeof body?.max_tokens === "number" ? body.max_tokens : undefined,
    stream: Boolean(body?.stream),
    compression: typeof body?.compression === "string" ? body.compression : undefined,
    tools: Array.isArray(body?.tools) ? body.tools : undefined
  };
}

export function normalizeAnthropicRequest(body: any): UnifiedChatRequest {
  const messages: NormalizedMessage[] = [];
  if (body?.system) {
    messages.push({
      role: "system",
      content: extractTextFromContent(body.system)
    });
  }

  const rawMsgs = Array.isArray(body?.messages) ? body.messages : [];
  for (const m of rawMsgs) {
    messages.push({
      role: m.role === "assistant" ? "assistant" : "user",
      content: extractTextFromContent(m.content)
    });
  }

  return {
    model: String(body?.model || "alo/coding-free-cascade"),
    messages,
    temperature: typeof body?.temperature === "number" ? body.temperature : undefined,
    max_tokens: typeof body?.max_tokens === "number" ? body.max_tokens : 4096,
    stream: Boolean(body?.stream),
    tools: Array.isArray(body?.tools) ? body.tools : undefined
  };
}

export function normalizeGeminiRequest(modelFromParam: string, body: any): UnifiedChatRequest {
  const messages: NormalizedMessage[] = [];
  if (body?.systemInstruction || body?.system_instruction) {
    const sys = body.systemInstruction || body.system_instruction;
    const parts = Array.isArray(sys?.parts) ? sys.parts : [];
    const sysText = parts.map((p: any) => p.text || "").filter(Boolean).join("\n");
    if (sysText) {
      messages.push({ role: "system", content: sysText });
    }
  }

  const contents = Array.isArray(body?.contents) ? body.contents : [];
  for (const item of contents) {
    const text = Array.isArray(item?.parts)
      ? item.parts.map((p: any) => p.text || "").filter(Boolean).join("\n")
      : "";
    messages.push({
      role: item?.role === "model" ? "assistant" : "user",
      content: text
    });
  }

  return {
    model: modelFromParam || "alo/coding-free-cascade",
    messages,
    temperature: typeof body?.generationConfig?.temperature === "number" ? body.generationConfig.temperature : undefined,
    max_tokens: typeof body?.generationConfig?.maxOutputTokens === "number" ? body.generationConfig.maxOutputTokens : undefined,
    stream: false
  };
}

export function formatOpenAiResponse(params: {
  id: string;
  model: string;
  content: string;
  reasoning?: string;
  inputTokens: number;
  outputTokens: number;
  aloMeta?: Record<string, any>;
}) {
  return {
    id: params.id,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: params.model,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: params.content,
          ...(params.reasoning ? { reasoning_content: params.reasoning } : {})
        },
        finish_reason: "stop"
      }
    ],
    usage: {
      prompt_tokens: params.inputTokens,
      completion_tokens: params.outputTokens,
      total_tokens: params.inputTokens + params.outputTokens
    },
    ...(params.aloMeta ? { alo_gateway: params.aloMeta } : {})
  };
}

export function formatAnthropicResponse(params: {
  id: string;
  model: string;
  content: string;
  inputTokens: number;
  outputTokens: number;
}) {
  return {
    id: params.id.replace(/^chatcmpl-/, "msg_"),
    type: "message",
    role: "assistant",
    model: params.model,
    content: [
      {
        type: "text",
        text: params.content
      }
    ],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: params.inputTokens,
      output_tokens: params.outputTokens
    }
  };
}

export function formatGeminiResponse(params: {
  content: string;
  inputTokens: number;
  outputTokens: number;
}) {
  return {
    candidates: [
      {
        content: {
          role: "model",
          parts: [{ text: params.content }]
        },
        finishReason: "STOP",
        index: 0
      }
    ],
    usageMetadata: {
      promptTokenCount: params.inputTokens,
      candidatesTokenCount: params.outputTokens,
      totalTokenCount: params.inputTokens + params.outputTokens
    }
  };
}
