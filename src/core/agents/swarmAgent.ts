import { logger } from "../utils/systemLogger";
import { generateProjectPlan } from "./planner";
import { runDeepResearch } from "./researchAgent";
import { systemEvents } from "../utils/systemEvents";
import { resilience } from "../utils/resilience";

export interface SwarmUpdate {
  agent: string;
  status: string;
  content?: string;
}

export async function executeSwarmTask(
  request: string, 
  onUpdate: (update: SwarmUpdate) => void
): Promise<string> {
  return resilience.measure("Swarm: CollectiveIntelligence", async () => {
    logger.info(`[Swarm] Collective intelligence operation started: "${request.substring(0, 50)}..."`);
    systemEvents.emit("agent", `Swarm operation started - ${request.substring(0, 30)}...`);
    
    try {
      // Phase 1: Planning
      onUpdate({ agent: "Planner", status: "Analyzing request and building strategy..." });
      const plan = await generateProjectPlan(request);
      onUpdate({ agent: "Planner", status: "Plan created.", content: `Goal: ${plan.goal}` });

      // Phase 2: Research (Focused on first step)
      onUpdate({ agent: "Researcher", status: "Scanning technical documentation and sources..." });
      const research = await runDeepResearch(plan.steps[0].title);
      onUpdate({ agent: "Researcher", status: "Research complete.", content: research.summary.substring(0, 100) + "..." });

      // Phase 3: Synthesis
      onUpdate({ agent: "Orchestrator", status: "Merging findings and synthesizing solution..." });
      
      const response = await resilience.fetchWithRetry("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: `Synthesize a comprehensive solution using the data below:
          
          Request: ${request}
          Plan: ${JSON.stringify(plan.steps)}
          Research Summary: ${research.summary}
          
          Provide a final technical report and actionable implementation steps.`,
          mode: "balanced",
          stream: false
        })
      });

      const data = await response.json();
      systemEvents.emit("agent", "Swarm: Task completed successfully.");
      return data.text;

    } catch (error) {
      logger.error("[Swarm] Critical error during operation:", error);
      throw error;
    }
  });
}
