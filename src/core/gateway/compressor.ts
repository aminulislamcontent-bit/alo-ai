import { CompressionMode } from "../../types";

export interface NormalizedMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  tool_call_id?: string;
}

export interface CompressionResult {
  messages: NormalizedMessage[];
  tokensBefore: number;
  tokensAfter: number;
  tokensSaved: number;
  savingsPercent: number;
  loopDetected: boolean;
}

export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 3.6));
}

function rtkCompactText(text: string, aggressive: boolean): string {
  if (!text) return "";
  let out = text
    // Normalize CRLF and trailing spaces
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    // Collapse 3+ blank lines to 1 blank line
    .replace(/\n{3,}/g, "\n\n")
    // Collapse repeated spaces outside indentation
    .replace(/([^\s])[ \t]{2,}/g, "$1 ");

  // Minify verbose multi-line JSON blocks if large
  out = out.replace(/```json\n([\s\S]*?)```/gi, (match, jsonBody) => {
    if (jsonBody.length < 250) return match;
    try {
      const parsed = JSON.parse(jsonBody);
      return "```json\n" + JSON.stringify(parsed) + "\n```";
    } catch {
      return match;
    }
  });

  if (aggressive && out.length > 3000) {
    // Trim long middle log noise while preserving head + tail
    const head = out.slice(0, 1400);
    const tail = out.slice(-1200);
    out = `${head}\n... [RTK compacted ${out.length - 2600} chars] ...\n${tail}`;
  }

  return out.trim();
}

function stripConversationalFiller(text: string): string {
  return text
    .replace(
      /^(Certainly!|Sure thing!|Of course!|Here is|Here's|I'd be happy to help[!.]?|Great question[!.]?|Let me help you with that[!.]?)\s*/i,
      ""
    )
    .replace(/\s*(Let me know if you have any other questions[!.]?|Feel free to ask if you need anything else[!.]?|Hope this helps[!.]?)$/i, "")
    .trim();
}

export function detectPromptLoop(messages: NormalizedMessage[]): boolean {
  const recentAssistant = messages
    .filter((m) => m.role === "assistant")
    .slice(-3)
    .map((m) => m.content.trim().slice(0, 160));
  if (recentAssistant.length < 3) return false;
  return (
    recentAssistant[0].length > 20 &&
    recentAssistant[0] === recentAssistant[1] &&
    recentAssistant[1] === recentAssistant[2]
  );
}

export function applyGatewayCompression(
  inputMessages: NormalizedMessage[],
  mode: CompressionMode,
  loopGuard: boolean
): CompressionResult {
  const tokensBefore = inputMessages.reduce(
    (sum, m) => sum + estimateTextTokens(m.content || ""),
    0
  );

  const loopDetected = loopGuard ? detectPromptLoop(inputMessages) : false;

  if (mode === "off" && !loopDetected) {
    return {
      messages: inputMessages,
      tokensBefore,
      tokensAfter: tokensBefore,
      tokensSaved: 0,
      savingsPercent: 0,
      loopDetected: false
    };
  }

  const useRtk = mode === "rtk" || mode === "stacked";
  const useCavemanLite = mode === "caveman_lite";
  const useCavemanFull = mode === "caveman_full" || mode === "stacked";

  const seenSystemLines = new Set<string>();
  const lastIdx = inputMessages.length - 1;

  const processed: NormalizedMessage[] = inputMessages.map((msg, idx) => {
    let content = msg.content || "";

    if (msg.role === "system") {
      if (useRtk) {
        const lines = content.split("\n").filter((line) => {
          const norm = line.trim();
          if (!norm) return true;
          if (seenSystemLines.has(norm) && norm.length > 24) return false;
          seenSystemLines.add(norm);
          return true;
        });
        content = rtkCompactText(lines.join("\n"), false);
      }
    } else if (msg.role === "assistant" && idx < lastIdx) {
      if (useRtk) {
        content = rtkCompactText(content, idx < lastIdx - 2);
      }
      if (useCavemanLite || useCavemanFull) {
        content = stripConversationalFiller(content);
      }
    } else if (msg.role === "user" && idx < lastIdx) {
      if (useRtk) {
        content = rtkCompactText(content, idx < lastIdx - 3);
      }
    } else if (msg.role === "tool") {
      if (useRtk) {
        content = rtkCompactText(content, true);
      }
    }

    return { ...msg, content };
  });

  if (useCavemanLite || useCavemanFull) {
    const directive = useCavemanFull
      ? "[ALO CAVEMAN-ULTRA] Output terse, direct technical tokens only. Drop greetings, filler, apologies, and repetition. Keep code/commands exact."
      : "[ALO CAVEMAN-LITE] Be concise and direct. Skip filler intros and redundant restatements while keeping technical accuracy intact.";
    const sysIdx = processed.findIndex((m) => m.role === "system");
    if (sysIdx >= 0) {
      processed[sysIdx] = {
        ...processed[sysIdx],
        content: `${processed[sysIdx].content}\n${directive}`.trim()
      };
    } else {
      processed.unshift({ role: "system", content: directive });
    }
  }

  if (loopDetected) {
    processed.push({
      role: "system",
      content: "[ALO LOOPGUARD] Repetitive loop detected in recent assistant turns. Break the loop with a fresh strategy or concise direct resolution."
    });
  }

  const tokensAfterRaw = processed.reduce(
    (sum, m) => sum + estimateTextTokens(m.content || ""),
    0
  );
  // Count input token reduction (note: added short directive may offset small prompts, floor saved at 0)
  const tokensSaved = Math.max(0, tokensBefore - tokensAfterRaw);
  const savingsPercent =
    tokensBefore > 0 ? Math.round((tokensSaved / tokensBefore) * 100) : 0;

  return {
    messages: processed,
    tokensBefore,
    tokensAfter: tokensAfterRaw,
    tokensSaved,
    savingsPercent,
    loopDetected
  };
}
