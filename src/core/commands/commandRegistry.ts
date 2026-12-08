export interface CommandContext {
  setActivePanel?: (panel: string) => void;
  runTool?: (toolId: string, input: any) => Promise<any>;
  clearChat?: () => void;
  resetWorkspace?: () => void;
  addSystemMessage?: (content: string, toolCalls?: any[]) => void;
  toggleTheme?: () => void;
  sendMessage?: (text: string, mode?: string, systemInstruction?: string, aiMode?: "fast" | "balanced" | "deep" | "agent" | "planner" | "swarm" | "research") => void;
}

export interface Command {
  id: string;
  label: string;
  description: string;
  category: "navigation" | "ai" | "tools" | "system";
  shortcut?: string;
  action: (context: CommandContext) => void | Promise<void>;
}

export const commandRegistry: Command[] = [
  // Navigation Commands
  {
    id: "nav_chat",
    label: "Go to Chat Hub",
    description: "Opens the main Chat Hub workspace.",
    category: "navigation",
    shortcut: "G C",
    action: (ctx) => {
      if (ctx.setActivePanel) ctx.setActivePanel("chat");
    }
  },
  {
    id: "nav_code",
    label: "Go to Code Workspace",
    description: "Opens the isolated Code Workspace & IDE.",
    category: "navigation",
    shortcut: "G W",
    action: (ctx) => {
      if (ctx.setActivePanel) ctx.setActivePanel("code");
    }
  },
  {
    id: "nav_research",
    label: "Go to Deep Research",
    description: "Opens the web crawling and Deep Research panel.",
    category: "navigation",
    shortcut: "G R",
    action: (ctx) => {
      if (ctx.setActivePanel) ctx.setActivePanel("research");
    }
  },
  {
    id: "nav_media",
    label: "Go to Creative Media Studio",
    description: "Opens the image generation and TTS audio studio.",
    category: "navigation",
    shortcut: "G M",
    action: (ctx) => {
      if (ctx.setActivePanel) ctx.setActivePanel("media");
    }
  },
  {
    id: "nav_data",
    label: "Go to Data Analyzer",
    description: "Opens the CSV, PDF, and document analysis workspace.",
    category: "navigation",
    shortcut: "G D",
    action: (ctx) => {
      if (ctx.setActivePanel) ctx.setActivePanel("data");
    }
  },
  {
    id: "nav_memory",
    label: "Go to Memory Core",
    description: "Opens long-term cognitive memory management.",
    category: "navigation",
    shortcut: "G H",
    action: (ctx) => {
      if (ctx.setActivePanel) ctx.setActivePanel("memory");
    }
  },
  {
    id: "run_planner",
    label: "Run Cognitive Planner",
    description: "Creates a technical execution roadmap (Planner Agent).",
    category: "ai",
    action: (ctx) => {
      if (ctx.sendMessage) {
        ctx.sendMessage("Create a 1-hour development roadmap for the current project.", "best_match", "", "planner");
      }
    }
  },
  {
    id: "run_swarm",
    label: "Launch Swarm Intelligence",
    description: "Dispatches the Multi-Agent Swarm squad.",
    category: "ai",
    action: (ctx) => {
      if (ctx.sendMessage) {
        ctx.sendMessage("Perform a full security and architecture audit and report findings.", "best_match", "", "swarm");
      }
    }
  },
  // AI & Tools Commands
  {
    id: "run_deep_think",
    label: "Run Deep Thinking Analysis",
    description: "Triggers multi-step reasoning chain (deep_think_tool).",
    category: "ai",
    shortcut: "T D",
    action: async (ctx) => {
      if (ctx.runTool && ctx.addSystemMessage) {
        ctx.addSystemMessage("Initializing Deep Thinking Analysis Engine...");
        const result = await ctx.runTool("deep_think_tool", { prompt: "System status optimization analysis", steps: 3 });
        if (result.success) {
          ctx.addSystemMessage(
            `🧠 **Reasoning Analysis Complete**\n\nSteps:\n${result.output.thinkingProcess.join("\n")}\n\nDecision: ${result.output.finalDecision}`,
            [result]
          );
        } else {
          ctx.addSystemMessage(`❌ Reasoning error: ${result.error}`);
        }
      }
    }
  },
  {
    id: "run_web_search",
    label: "Run Web Search Engine",
    description: "Searches the live web (web_search_tool).",
    category: "tools",
    shortcut: "T S",
    action: async (ctx) => {
      if (ctx.runTool && ctx.addSystemMessage) {
        ctx.addSystemMessage("Running Web Search Engine...");
        const result = await ctx.runTool("web_search_tool", { query: "React 19 and Vite 6 release highlights" });
        if (result.success) {
          const resultsStr = result.output.results.map((r: any) => `* **${r.title}** (${r.url})\n  ${r.snippet}`).join("\n");
          ctx.addSystemMessage(
            `🔍 **Search Results (Source: ${result.output.source})**\n\n${resultsStr}`,
            [result]
          );
        } else {
          ctx.addSystemMessage(`❌ Web search error: ${result.error}`);
        }
      }
    }
  },
  {
    id: "run_sandbox_compile",
    label: "Run Sandbox Compiler",
    description: "Executes a TypeScript test snippet in the isolated sandbox.",
    category: "tools",
    shortcut: "T C",
    action: async (ctx) => {
      if (ctx.runTool && ctx.addSystemMessage) {
        ctx.addSystemMessage("Running sandbox execution...");
        const codeSample = `const nums = [1, 2, 3, 4, 5];\nconst squared = nums.map(n => n * n);\nconsole.log("Squared list:", squared);`;
        const result = await ctx.runTool("code_execution_tool", { code: codeSample, language: "typescript" });
        if (result.success) {
          ctx.addSystemMessage(
            `💻 **Sandbox Execution Succeeded**\n\nExecuted Code:\n\`\`\`typescript\n${codeSample}\n\`\`\`\n\nConsole Output:\n\`\`\`\n${result.output.output}\n\`\`\``,
            [result]
          );
        } else {
          ctx.addSystemMessage(`❌ Execution error: ${result.error}`);
        }
      }
    }
  },
  {
    id: "summarize_context",
    label: "Summarize Session Context",
    description: "Displays stored cognitive memory entries for this session.",
    category: "ai",
    action: async (ctx) => {
      if (ctx.runTool && ctx.addSystemMessage) {
        const result = await ctx.runTool("context_memory_tool", { action: "get_all" });
        if (result.success) {
          ctx.addSystemMessage(
            `📋 **Session Context Report**\n\nStored memory:\n\`\`\`json\n${JSON.stringify(result.output.currentStore, null, 2)}\n\`\`\``,
            [result]
          );
        }
      }
    }
  },

  // System Commands
  {
    id: "clear_chat",
    label: "Clear Chat History",
    description: "Resets message history for the active chat session.",
    category: "system",
    shortcut: "S C",
    action: (ctx) => {
      if (ctx.clearChat) ctx.clearChat();
    }
  },
  {
    id: "reset_workspace",
    label: "Reset Workspace",
    description: "Clears all system memory and uploaded session files.",
    category: "system",
    action: async (ctx) => {
      if (ctx.resetWorkspace) {
        ctx.resetWorkspace();
      }
      if (ctx.runTool) {
        await ctx.runTool("context_memory_tool", { action: "clear" });
      }
      if (ctx.addSystemMessage) {
        ctx.addSystemMessage("🔄 All system settings, uploaded files, and session memory have been reset.");
      }
    }
  },
  {
    id: "toggle_theme",
    label: "Toggle Visual Theme",
    description: "Switches between dark and light theme modes.",
    category: "system",
    shortcut: "S T",
    action: (ctx) => {
      if (ctx.toggleTheme) ctx.toggleTheme();
    }
  }
];
