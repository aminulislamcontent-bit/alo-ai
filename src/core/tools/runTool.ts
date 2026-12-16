export interface ToolExecutionResult {
  toolId: string;
  toolName: string;
  success: boolean;
  input: any;
  result: any;
  output: any;
  error?: string;
  latencyMs: number;
}

/**
 * Executes a tool by ID on the backend with safety validation.
 */
export async function runTool(toolId: string, input: any, options?: { apiKey?: string }): Promise<ToolExecutionResult> {
  const startTime = Date.now();
  
  if (!toolId || typeof toolId !== "string") {
    return {
      toolId: String(toolId),
      toolName: "Unknown Tool",
      success: false,
      input,
      result: null,
      output: null,
      error: "Invalid tool ID (empty or not a string).",
      latencyMs: Date.now() - startTime
    };
  }

  // Client-side execution: call the server API
  if (typeof window !== "undefined") {
    try {
      // Credential isolation: never read key material on the client. The
      // server resolves the tool credential from its encrypted vault.
      const response = await fetch("/api/tool/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolId, input, apiKey: options?.apiKey })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `HTTP error! status: ${response.status}`);
      }

      const data = await response.json();
      return {
        toolId,
        toolName: toolId === "web_search_tool" ? "Web Search Engine" : "Cognitive Reasoning Engine",
        success: true,
        input,
        result: data.result,
        output: data.result,
        latencyMs: Date.now() - startTime
      };
    } catch (err: any) {
      return {
        toolId,
        toolName: "Tool Request",
        success: false,
        input,
        result: null,
        output: null,
        error: `Server communication failed: ${err.message}`,
        latencyMs: Date.now() - startTime
      };
    }
  }

  // Server-side execution: use the registry directly
  // We use a dynamic import here to keep toolRegistry out of the client bundle
  try {
    const { getToolRegistry } = await import("./toolRegistry.js");
    const toolRegistry = await getToolRegistry();
    const tool = toolRegistry[toolId];

    if (!tool) {
      return {
        toolId,
        success: false,
        toolName: "Unknown Tool",
        input,
        result: null,
        output: null,
        error: `Tool "${toolId}" not found in registry.`,
        latencyMs: Date.now() - startTime
      };
    }

    const toolName = tool.id === "web_search_tool" ? "Web Search Engine" : "Cognitive Reasoning Engine";
    const result = await tool.run({ ...input, __apiKey: options?.apiKey });
    return {
      toolId,
      toolName,
      success: true,
      input,
      result,
      output: result,
      latencyMs: Date.now() - startTime
    };
  } catch (err: any) {
    return {
      toolId,
      toolName: "Server Tool Execution",
      success: false,
      input,
      result: null,
      output: null,
      error: err.message || "Server-side error occurred while running tool.",
      latencyMs: Date.now() - startTime
    };
  }
}
