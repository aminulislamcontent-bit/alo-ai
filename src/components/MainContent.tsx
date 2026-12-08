import React from "react";
import {
  ChatSession,
  ModelInfo,
  ProviderInfo,
  FileMetadata,
  CustomProvider,
  RoutingMode,
  OpenRoutingConfig,
  ProviderId,
  PromptTemplate
} from "../types";
import ChatHub from "./ChatHub";
import CodeWorkspace from "./CodeWorkspace";
import DataAnalyzer from "./DataAnalyzer";
import MediaHub from "./MediaHub";
import MemoryManager from "./MemoryManager";
import ResearchHub from "./ResearchHub";
import OpenRouterHub from "./OpenRouterHub";
import UbuntuToolsHub from "./UbuntuToolsHub";
import FreeAiTierHub from "./FreeAiTierHub";
import UnifiedGatewayHub from "./UnifiedGatewayHub";

interface MainContentProps {
  activePanel: string;
  session: ChatSession;
  models: ModelInfo[];
  providers: ProviderInfo[];
  isSending: boolean;
  routingMode: RoutingMode;
  onChangeRoutingMode: (mode: RoutingMode) => void;
  systemInstruction: string;
  onUpdateSystemInstruction: (val: string) => void;
  systemPrompts: PromptTemplate[];
  activeSystemPromptId?: string;
  onApplySystemPrompt: (prompt: PromptTemplate) => void;
  onSaveSystemPrompt: (draft: { title: string; description: string; content: string; category: string }) => void;
  onOpenPromptLibrary: () => void;
  files: FileMetadata[];
  onUploadFile: (name: string, size: number, content: string) => Promise<void>;
  onRemoveFile: (id: string) => void;
  onQueryFileContent: (query: string, fileContents: string) => Promise<string>;
  onDeepResearch: (topic: string) => Promise<any>;
  onGenerateImage: (prompt: string) => Promise<any>;
  onSynthesizeSpeech: (text: string, lang?: string) => Promise<any>;
  onSendMessage: (
    text: string,
    routingMode: string,
    customSystemInstruction: string,
    aiMode: "fast" | "balanced" | "deep" | "agent" | "swarm" | "research" | "planner",
    isContinue?: boolean,
    effortLevel?: "low" | "medium" | "high" | "max",
    behaviorMode?: "normal" | "assistant" | "expert" | "architect",
    selectedModelId?: string,
    deepThinkEnabled?: boolean
  ) => void;
  onAbort?: () => void;
  onSelectModel?: (modelId: string) => void;
  onSetComparisonModels?: (modelIds: string[]) => void;
  onNewChat: () => void;
  onClearHistory: () => void;
  onToggleHistory: () => void;
  onToggleDiagnostics?: () => void;
  freeOnly?: boolean;
  customProviders?: CustomProvider[];
  onActivateCustomProvider?: (id: string) => void;
  onOpenCustomSettings?: () => void;
  openRoutingConfig: OpenRoutingConfig;
  onUpdateOpenRoutingConfig: (next: OpenRoutingConfig) => void;
  cooldownMap: Record<string, number>;
  onClearCooldowns: () => void;
  onUpdateApiKey: (providerId: ProviderId, key: string) => void;
  onValidateKey: (providerId: ProviderId) => void;
  openRouterApiKey?: string;
  onOpenRoutingHub?: () => void;
  onSelectModelAndChat: (modelId: string) => void;
  onActivateCascadeAndChat: () => void;
  onAskAiWithPrompt: (prompt: string) => void;
  onIntegrateCustomProvider?: (provider: CustomProvider) => void;
  onOpenChat?: () => void;
}

export default function MainContent({
  activePanel,
  session,
  models,
  providers,
  isSending,
  routingMode,
  onChangeRoutingMode,
  systemInstruction,
  onUpdateSystemInstruction,
  systemPrompts,
  activeSystemPromptId,
  onApplySystemPrompt,
  onSaveSystemPrompt,
  onOpenPromptLibrary,
  files,
  onUploadFile,
  onRemoveFile,
  onQueryFileContent,
  onDeepResearch,
  onGenerateImage,
  onSynthesizeSpeech,
  onSendMessage,
  onAbort,
  onSelectModel,
  onSetComparisonModels,
  onNewChat,
  onClearHistory,
  onToggleHistory,
  onToggleDiagnostics,
  freeOnly,
  customProviders,
  onActivateCustomProvider,
  onOpenCustomSettings,
  openRoutingConfig,
  onUpdateOpenRoutingConfig,
  cooldownMap,
  onClearCooldowns,
  onUpdateApiKey,
  onValidateKey,
  openRouterApiKey,
  onOpenRoutingHub,
  onSelectModelAndChat,
  onActivateCascadeAndChat,
  onAskAiWithPrompt,
  onIntegrateCustomProvider,
  onOpenChat
}: MainContentProps) {
  switch (activePanel) {
    case "chat":
      return (
        <ChatHub
          messages={session.messages}
          models={models}
          providers={providers}
          activeModelIds={session.activeModelIds}
          onSendMessage={onSendMessage}
          onAbort={onAbort}
          onSelectModel={onSelectModel}
          onSetComparisonModels={onSetComparisonModels}
          isSending={isSending}
          routingMode={routingMode}
          onChangeRoutingMode={onChangeRoutingMode}
          systemInstruction={systemInstruction}
          onUpdateSystemInstruction={onUpdateSystemInstruction}
          systemPrompts={systemPrompts}
          activeSystemPromptId={activeSystemPromptId}
          onApplySystemPrompt={onApplySystemPrompt}
          onSaveSystemPrompt={onSaveSystemPrompt}
          onOpenPromptLibrary={onOpenPromptLibrary}
          onNewChat={onNewChat}
          onClearHistory={onClearHistory}
          onToggleHistory={onToggleHistory}
          onToggleDiagnostics={onToggleDiagnostics}
          files={files}
          onUploadFile={onUploadFile}
          onRemoveFile={onRemoveFile}
          onQueryFileContent={onQueryFileContent}
          onDeepResearch={onDeepResearch}
          onGenerateImage={onGenerateImage}
          onSynthesizeSpeech={onSynthesizeSpeech}
          freeOnly={freeOnly}
          customProviders={customProviders}
          onActivateCustomProvider={onActivateCustomProvider}
          onOpenCustomSettings={onOpenCustomSettings}
          onOpenRoutingHub={onOpenRoutingHub}
        />
      );

    case "code":
      return <CodeWorkspace />;

    case "data":
      return (
        <DataAnalyzer
          files={files}
          onUploadFile={onUploadFile}
          onRemoveFile={onRemoveFile}
          onQueryFileContent={onQueryFileContent}
        />
      );

    case "research":
      return <ResearchHub onDeepResearch={onDeepResearch} />;

    case "media":
      return (
        <MediaHub
          onGenerateImage={onGenerateImage}
          onSynthesizeSpeech={onSynthesizeSpeech}
        />
      );

    case "memory":
      return <MemoryManager />;

    case "routing":
      return (
        <OpenRouterHub
          models={models}
          providers={providers}
          routingMode={routingMode}
          onChangeRoutingMode={onChangeRoutingMode}
          config={openRoutingConfig}
          onUpdateConfig={onUpdateOpenRoutingConfig}
          cooldownMap={cooldownMap}
          onClearCooldowns={onClearCooldowns}
          onSelectModelAndChat={onSelectModelAndChat}
          onActivateCascadeAndChat={onActivateCascadeAndChat}
          onUpdateApiKey={(pid, key) => onUpdateApiKey(pid as ProviderId, key)}
          onValidateKey={(pid) => onValidateKey(pid as ProviderId)}
          openRouterApiKey={openRouterApiKey}
        />
      );

    case "tools":
      return <UbuntuToolsHub onAskAiWithPrompt={onAskAiWithPrompt} />;

    case "free-tier":
      return (
        <FreeAiTierHub
          customProviders={customProviders || []}
          onIntegrateProvider={(provider) => onIntegrateCustomProvider?.(provider)}
          onActivateCustomProvider={(id) => onActivateCustomProvider?.(id)}
          onOpenCustomSettings={() => onOpenCustomSettings?.()}
          openRoutingConfig={openRoutingConfig}
          onUpdateOpenRoutingConfig={onUpdateOpenRoutingConfig}
          onOpenChat={() => onOpenChat?.()}
          onAskAiWithPrompt={onAskAiWithPrompt}
        />
      );

    case "gateway":
      return (
        <UnifiedGatewayHub
          customProviders={customProviders}
          onAskAiWithPrompt={onAskAiWithPrompt}
        />
      );

    default:
      return (
        <div className="flex-1 flex items-center justify-center text-gray-500 font-sans">
          Unknown workspace panel selected.
        </div>
      );
  }
}
