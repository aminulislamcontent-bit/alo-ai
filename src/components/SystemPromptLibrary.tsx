import React, { useState, useMemo } from "react";
import {
  BookOpen,
  Plus,
  Check,
  Edit3,
  Trash2,
  Copy,
  Search,
  Sparkles,
  MessageSquare,
  X
} from "lucide-react";
import { PromptTemplate, ChatSession } from "../types";

interface SystemPromptLibraryProps {
  prompts: PromptTemplate[];
  sessions: ChatSession[];
  activeSession: ChatSession;
  currentSystemInstruction: string;
  onApplyPrompt: (prompt: PromptTemplate, targetSessionId?: string) => void;
  onSavePrompt: (
    draft: {
      id?: string;
      title: string;
      description: string;
      content: string;
      category: string;
    },
    applyToSessionId?: string
  ) => void;
  onDeletePrompt: (promptId: string) => void;
  onSelectSession?: (sessionId: string) => void;
  onOpenChat?: () => void;
}

const CATEGORIES = ["All", "General", "Engineering", "Research", "Code Review", "Architecture", "Writing", "Custom"];

export default function SystemPromptLibrary({
  prompts,
  sessions,
  activeSession,
  currentSystemInstruction,
  onApplyPrompt,
  onSavePrompt,
  onDeletePrompt,
  onSelectSession,
  onOpenChat
}: SystemPromptLibraryProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [targetSessionId, setTargetSessionId] = useState<string>(activeSession.id);

  // Sync target session selector when active session changes
  React.useEffect(() => {
    setTargetSessionId(activeSession.id);
  }, [activeSession.id]);

  const targetSession = useMemo(
    () => sessions.find((s) => s.id === targetSessionId) || activeSession,
    [sessions, targetSessionId, activeSession]
  );

  const targetInstruction = targetSession.systemInstruction ?? currentSystemInstruction;
  const targetPromptId = targetSession.systemPromptId;

  // Editor state
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftCategory, setDraftCategory] = useState("Custom");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const openNewEditor = (prefillFromCurrent = false) => {
    setEditingId(undefined);
    setDraftTitle(prefillFromCurrent ? `${targetSession.name.slice(0, 24)} Persona` : "");
    setDraftCategory("Custom");
    setDraftDescription(prefillFromCurrent ? "Saved from active chat session instruction" : "");
    setDraftContent(prefillFromCurrent ? targetInstruction : "");
    setFormError(null);
    setIsEditorOpen(true);
  };

  const openEditEditor = (prompt: PromptTemplate, duplicateAsCustom = false) => {
    setEditingId(duplicateAsCustom ? undefined : prompt.id);
    setDraftTitle(duplicateAsCustom ? `${prompt.title} (Custom)` : prompt.title);
    setDraftCategory(duplicateAsCustom && prompt.isBuiltIn ? "Custom" : prompt.category);
    setDraftDescription(prompt.description);
    setDraftContent(prompt.content);
    setFormError(null);
    setIsEditorOpen(true);
  };

  const handleSave = (applyImmediately: boolean) => {
    if (!draftTitle.trim()) {
      setFormError("Please provide a name for this system instruction.");
      return;
    }
    if (!draftContent.trim()) {
      setFormError("System instruction text cannot be empty.");
      return;
    }

    onSavePrompt(
      {
        id: editingId,
        title: draftTitle.trim(),
        description: draftDescription.trim() || "Custom persona & task instruction",
        content: draftContent.trim(),
        category: draftCategory.trim() || "Custom"
      },
      applyImmediately ? targetSession.id : undefined
    );
    setIsEditorOpen(false);
    setFormError(null);
  };

  const filteredPrompts = useMemo(() => {
    return prompts.filter((p) => {
      const matchesCat =
        selectedCategory === "All" ||
        (selectedCategory === "Custom" ? !p.isBuiltIn || p.category === "Custom" : p.category === selectedCategory);
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.content.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);
      return matchesCat && matchesSearch;
    });
  }, [prompts, selectedCategory, searchQuery]);

  const activePromptObj = prompts.find(
    (p) => p.id === targetPromptId || p.content.trim() === targetInstruction.trim()
  );

  return (
    <section className="p-5 bg-[#111116] border border-[#23232c] space-y-5" id="system-prompt-library">
      {/* Header & Session Assignment Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#1f1f26] pb-4">
        <div>
          <h2 className="text-xs font-bold text-indigo-400 uppercase tracking-widest font-mono flex items-center gap-2">
            <BookOpen className="w-4 h-4" /> System Prompt Library
          </h2>
          <p className="text-[11px] text-gray-400 mt-1">
            Save, name, and switch between persona or task-based system instructions per chat session.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openNewEditor(true)}
            className="px-3 py-2 bg-[#16161f] hover:bg-[#1e1e29] border border-[#282834] text-gray-200 text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-gray-400" />
            Save Current
          </button>
          <button
            type="button"
            onClick={() => openNewEditor(false)}
            className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New Prompt
          </button>
        </div>
      </div>

      {/* Target Chat Session & Active Persona Strip */}
      <div className="p-3.5 bg-[#0c0c10] border border-[#1f1f26] flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 min-w-0 flex-1">
          <label className="text-[10px] font-mono font-bold text-gray-400 uppercase tracking-wider shrink-0 flex items-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5 text-rose-400" />
            Target Chat Session:
          </label>
          <select
            value={targetSession.id}
            onChange={(e) => {
              const sid = e.target.value;
              setTargetSessionId(sid);
              onSelectSession?.(sid);
            }}
            className="bg-[#14141b] border border-[#262632] px-3 py-1.5 text-xs text-gray-100 font-medium focus:outline-none focus:border-indigo-500 max-w-xs"
          >
            {(sessions.length > 0 ? sessions : [activeSession]).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} {s.id === activeSession.id ? "(Active)" : ""}
              </option>
            ))}
          </select>
          <div className="text-[11px] text-gray-400 truncate">
            <span className="text-gray-500">Current persona: </span>
            <span className="text-gray-200 font-semibold">
              {activePromptObj ? activePromptObj.title : "Custom Instruction"}
            </span>
          </div>
        </div>

        {onOpenChat && (
          <button
            type="button"
            onClick={onOpenChat}
            className="px-3 py-1.5 bg-[#16161f] hover:bg-white hover:text-black border border-[#262632] text-gray-200 text-[11px] font-bold uppercase tracking-wider transition shrink-0 cursor-pointer"
          >
            Open Chat
          </button>
        )}
      </div>

      {/* Create / Edit Prompt Form */}
      {isEditorOpen && (
        <div className="p-4 bg-[#0b0b0f] border border-indigo-500/30 space-y-3.5">
          <div className="flex items-center justify-between border-b border-[#1f1f26] pb-2.5">
            <span className="text-xs font-bold text-indigo-300 uppercase tracking-wider font-mono">
              {editingId ? "Edit System Prompt" : "Create System Prompt"}
            </span>
            <button
              type="button"
              onClick={() => setIsEditorOpen(false)}
              className="text-gray-500 hover:text-white p-1 transition cursor-pointer"
              title="Close editor"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formError && (
            <div className="p-2.5 bg-red-500/10 border border-red-500/30 text-xs text-red-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-[10px] font-mono text-gray-400 uppercase tracking-wider block">
                Prompt Name
              </label>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="e.g., Strict Rust Reviewer, Concise SQL Tutor..."
                className="w-full bg-[#121218] border border-[#252530] px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-mono text-gray-400 uppercase tracking-wider block">
                Category
              </label>
              <select
                value={draftCategory}
                onChange={(e) => setDraftCategory(e.target.value)}
                className="w-full bg-[#121218] border border-[#252530] px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              >
                {CATEGORIES.filter((c) => c !== "All").map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-mono text-gray-400 uppercase tracking-wider block">
              Short Description
            </label>
            <input
              type="text"
              value={draftDescription}
              onChange={(e) => setDraftDescription(e.target.value)}
              placeholder="When should you switch to this persona or task mode?"
              className="w-full bg-[#121218] border border-[#252530] px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-mono text-gray-400 uppercase tracking-wider block">
              System Instruction
            </label>
            <textarea
              rows={4}
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              placeholder="Define the assistant's role, tone, constraints, and formatting rules..."
              className="w-full bg-[#121218] border border-[#252530] px-3 py-2 text-xs text-gray-100 font-mono leading-relaxed focus:outline-none focus:border-indigo-500 resize-y"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setIsEditorOpen(false)}
              className="px-3.5 py-2 bg-transparent border border-[#262632] text-xs text-gray-400 hover:text-white transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleSave(false)}
              className="px-4 py-2 bg-[#1a1a24] hover:bg-[#232330] border border-[#2e2e3d] text-xs font-bold text-gray-200 transition cursor-pointer"
            >
              Save to Library
            </button>
            <button
              type="button"
              onClick={() => handleSave(true)}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              Save & Apply to Session
            </button>
          </div>
        </div>
      )}

      {/* Search & Category Filter Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 bg-[#0b0b0e] p-1 border border-[#1f1f26]">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                selectedCategory === cat
                  ? "bg-indigo-500/20 text-indigo-300"
                  : "text-gray-400 hover:text-gray-200"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative sm:w-56">
          <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter prompts..."
            className="w-full bg-[#0b0b0e] border border-[#24242f] pl-8 pr-3 py-1.5 text-xs text-gray-200 focus:outline-none focus:border-indigo-500/60"
          />
        </div>
      </div>

      {/* Prompt Template Cards */}
      {filteredPrompts.length === 0 ? (
        <div className="p-8 bg-[#0c0c10] border border-[#1f1f26] text-center space-y-2">
          <Sparkles className="w-5 h-5 text-gray-500 mx-auto" />
          <p className="text-xs text-gray-400">No system prompts match your filter.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredPrompts.map((prompt) => {
            const isApplied =
              targetPromptId === prompt.id ||
              targetInstruction.trim() === prompt.content.trim();

            return (
              <div
                key={prompt.id}
                className={`p-4 border flex flex-col justify-between gap-3 transition-colors ${
                  isApplied
                    ? "bg-indigo-500/5 border-indigo-500/40"
                    : "bg-[#0c0c10] border-[#1f1f26] hover:border-[#2e2e3c]"
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-gray-100 truncate">
                        {prompt.title}
                      </h3>
                      {/* Unboxed static metadata with typographic separators */}
                      <div className="flex items-center gap-1.5 text-[11px] font-mono text-gray-500 mt-0.5 tabular-nums">
                        <span>{prompt.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{prompt.isBuiltIn ? "Built-in" : "Custom"}</span>
                        <span aria-hidden="true">·</span>
                        <span>{prompt.usageCount} uses</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditEditor(prompt, prompt.isBuiltIn)}
                        className="p-1.5 text-gray-400 hover:text-white hover:bg-white/5 transition cursor-pointer"
                        title={prompt.isBuiltIn ? "Duplicate & customize" : "Edit prompt"}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      {!prompt.isBuiltIn && (
                        <button
                          type="button"
                          onClick={() => onDeletePrompt(prompt.id)}
                          className="p-1.5 text-gray-500 hover:text-red-400 hover:bg-red-500/10 transition cursor-pointer"
                          title="Delete custom prompt"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-gray-400 leading-relaxed">
                    {prompt.description}
                  </p>

                  <div className="p-2.5 bg-[#08080b] border border-[#1a1a22] text-[11px] font-mono text-gray-400 leading-relaxed line-clamp-3">
                    {prompt.content}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-[#1a1a22]">
                  <span className="text-[11px] font-mono text-gray-500 truncate max-w-[170px]">
                    {isApplied ? `Active on "${targetSession.name}"` : `Target: ${targetSession.name}`}
                  </span>

                  <button
                    type="button"
                    onClick={() => onApplyPrompt(prompt, targetSession.id)}
                    className={`px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                      isApplied
                        ? "bg-emerald-500/15 border border-emerald-500/30 text-emerald-300"
                        : "bg-[#16161f] hover:bg-indigo-600 border border-[#282834] hover:border-indigo-500 text-gray-200 hover:text-white"
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    {isApplied ? "Active" : "Use in Session"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
