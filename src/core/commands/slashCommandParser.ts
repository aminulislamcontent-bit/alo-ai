import { runTool, ToolExecutionResult } from "../tools/runTool";

export interface SlashCommandResult {
  isSlashCommand: boolean;
  commandName: string;
  args: string;
  executed: boolean;
  message?: string;
  reasoning?: string;
  toolResult?: ToolExecutionResult;
}

export async function parseAndExecuteSlashCommand(
  inputText: string,
  context: {
    clearChat?: () => void;
    addSystemMessage?: (content: string, toolCalls?: any[]) => void;
    files?: any[];
  }
): Promise<SlashCommandResult> {
  const trimmed = inputText.trim();
  if (!trimmed.startsWith("/")) {
    return { isSlashCommand: false, commandName: "", args: "", executed: false };
  }

  const parts = trimmed.slice(1).split(" ");
  const commandName = parts[0].toLowerCase();
  const args = parts.slice(1).join(" ");

  switch (commandName) {
    case "clear":
      if (context.clearChat) {
        context.clearChat();
        return { isSlashCommand: true, commandName, args, executed: true, message: "Chat cleared successfully." };
      }
      return { isSlashCommand: true, commandName, args, executed: false, message: "Clear chat handler not available." };

    case "search":
      if (args) {
        const result = await runTool("web_search_tool", { query: args });
        return {
          isSlashCommand: true,
          commandName,
          args,
          executed: true,
          toolResult: result,
          message: result.success
            ? `🔍 **Web Search Completed:** "${args}"\n\nSource: ${result.output.source}\n\nResults:\n${result.output.results
                .map((r: any) => `- **${r.title}**\n  ${r.snippet} [Open](${r.url})`)
                .join("\n")}`
            : `[ERR] Web search failed: ${result.error}`
        };
      }
      return { isSlashCommand: true, commandName, args, executed: true, message: "[WARN] Please enter a search query. Example: `/search react 19`" };

    case "deep":
      if (args) {
        const result = await runTool("deep_think_tool", { prompt: args, steps: 3 });
        return {
          isSlashCommand: true,
          commandName,
          args,
          executed: true,
          toolResult: result,
          reasoning: result.success ? result.output.thinkingProcess.join("\n") : undefined,
          message: result.success
            ? result.output.finalDecision
            : `[ERR] Reasoning error: ${result.error}`
        };
      }
      return { isSlashCommand: true, commandName, args, executed: true, message: "[WARN] Please enter a prompt. Example: `/deep quantum computing`" };

    case "code":
      if (args) {
        const result = await runTool("code_execution_tool", { code: args, language: "typescript" });
        return {
          isSlashCommand: true,
          commandName,
          args,
          executed: true,
          toolResult: result,
          message: result.success
            ? `💻 **Sandbox Executed**\n\nOutput:\n\`\`\`\n${result.output.output}\n\`\`\``
            : `[ERR] Execution error: ${result.error}`
        };
      }
      return { isSlashCommand: true, commandName, args, executed: true, message: "[WARN] Please enter TypeScript/JS code to run. Example: `/code console.log(12 * 12)`" };

    case "analyze":
      if (context.files && context.files.length > 0) {
        const result = await runTool("file_analysis_tool", { files: context.files, query: args });
        return {
          isSlashCommand: true,
          commandName,
          args,
          executed: true,
          toolResult: result,
          message: result.success
            ? `📂 **File Analysis Completed**\n\n${result.output.queryRelevance}\n\nFile Summaries:\n${result.output.summaries
                .map((s: any) => `- **${s.name}** (${s.sizeBytes} bytes, ${s.lineCount} lines)`)
                .join("\n")}`
            : `[ERR] File analysis failed: ${result.error}`
        };
      }
      return { isSlashCommand: true, commandName, args, executed: true, message: "[WARN] No active uploaded files to analyze. Please upload a file first." };

    case "help":
      const helpText = `🛠️ **Supported Slash Commands:**\n\n` +
        `- \`/search <query>\`: Runs live web search for the given query.\n` +
        `- \`/deep <question>\`: Runs multi-step reasoning engine on your question.\n` +
        `- \`/code <code>\`: Executes TypeScript/JS code in the secure sandbox.\n` +
        `- \`/analyze <query>\`: Scans and analyzes all uploaded workspace files.\n` +
        `- \`/clear\`: Clears all messages from the active chat.\n` +
        `- \`/help\`: Displays this command reference.`;
      return { isSlashCommand: true, commandName, args, executed: true, message: helpText };

    default:
      return { isSlashCommand: true, commandName, args, executed: false, message: `[WARN] Unknown command: \`/${commandName}\`. Type \`/help\` for a list of supported commands.` };
  }
}
