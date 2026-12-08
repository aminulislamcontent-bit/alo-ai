import { logger } from "../utils/systemLogger";
import { memoryStore } from "./memoryStore";
import { systemEvents } from "../utils/systemEvents";

export async function extractMemories(messages: any[]) {
  if (messages.length < 2) return;
  
  const lastMessages = messages.slice(-4);
  const context = lastMessages.map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join("\n");

  logger.info("[Memory] Cognitive extraction started...");

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: `Analyze the conversation below and extract key facts about the user (name, preferences, projects, rules) in JSON format.
        Only extract new, important information. If there is nothing new, return an empty array.
        JSON Schema: { "memories": [{ "content": "fact", "category": "fact/preference/rule/project" }] }
        
        Conversation:
        ${context}`,
        mode: "fast",
        stream: false
      })
    });

    const data = await response.json();
    
    const jsonMatch = data.text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed.memories && Array.isArray(parsed.memories)) {
        parsed.memories.forEach((m: any) => {
          const exists = memoryStore.getMemories().some(em => 
            em.content.toLowerCase().includes(m.content.toLowerCase()) || 
            m.content.toLowerCase().includes(em.content.toLowerCase())
          );
          
          if (!exists) {
            memoryStore.addMemory(m.content, m.category);
            logger.info(`[Memory] Auto-added memory: ${m.content}`);
            systemEvents.emit("memory", `Cognitive Extraction: "${m.content.substring(0, 30)}..." saved to memory.`);
          }
        });
      }
    }
  } catch (error) {
    logger.error("[Memory] Error during memory extraction:", error);
  }
}
