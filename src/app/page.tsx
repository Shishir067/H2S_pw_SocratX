"use client";

import React, { useEffect, useRef, useState } from "react";
import { KnowledgeCompanion } from "@/components/KnowledgeCompanion";
import { MarkdownText } from "@/components/MarkdownText";
import {
  MAX_PROMPT_LENGTH,
  deduplicateSources,
  mergeDefinitions,
  type ChatMessage,
  type DefinitionItem,
  type SocraticResponsePayload,
  type SourceItem,
} from "@/lib/learn";

const STARTER_CONCEPTS = [
  "How do Neural Networks learn?",
  "What is Quantum Entanglement?",
  "How does CRISPR work?",
] as const;

export default function HomePage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [sources, setSources] = useState<SourceItem[]>([]);
  const [definitions, setDefinitions] = useState<DefinitionItem[]>([]);
  const [summaryBullets, setSummaryBullets] = useState<string[]>([]);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  const trimmedLength = inputValue.trim().length;
  const isOverLimit = trimmedLength > MAX_PROMPT_LENGTH;

  async function submitPrompt(rawPrompt: string) {
    const prompt = rawPrompt.trim();
    if (!prompt || isLoading) {
      return;
    }

    if (prompt.length > MAX_PROMPT_LENGTH) {
      setErrorMessage(
        `Please keep your message under ${MAX_PROMPT_LENGTH} characters.`,
      );
      return;
    }

    setErrorMessage(null);
    const nextHistory = [...messages];
    const userMessage: ChatMessage = { role: "user", content: prompt };

    setMessages([...nextHistory, userMessage]);
    setInputValue("");
    setIsLoading(true);

    try {
      const response = await fetch("/api/learn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          history: nextHistory,
        }),
      });

      const data = (await response.json()) as
        | SocraticResponsePayload
        | { error?: string };

      if (!response.ok) {
        const message =
          "error" in data && typeof data.error === "string"
            ? data.error
            : "Something went wrong while contacting the Socratic tutor.";
        setErrorMessage(message);
        setMessages(nextHistory);
        setInputValue(prompt);
        return;
      }

      const payload = data as SocraticResponsePayload;
      setMessages([
        ...nextHistory,
        userMessage,
        { role: "assistant", content: payload.socraticReply },
      ]);

      if (Array.isArray(payload.sources) && payload.sources.length > 0) {
        setSources((prev) => deduplicateSources(prev, payload.sources));
      }

      if (Array.isArray(payload.definitions) && payload.definitions.length > 0) {
        setDefinitions((prev) => mergeDefinitions(prev, payload.definitions));
      }

      if (
        Array.isArray(payload.summaryBullets) &&
        payload.summaryBullets.length > 0
      ) {
        setSummaryBullets((prev) => {
          const seen = new Set(prev.map((item) => item.toLowerCase()));
          const additions = payload.summaryBullets.filter(
            (item) => !seen.has(item.toLowerCase()),
          );
          return [...prev, ...additions].slice(-12);
        });
      }
    } catch {
      setErrorMessage(
        "Network error: unable to reach SocratX backend. Please try again.",
      );
      setMessages(nextHistory);
      setInputValue(prompt);
    } finally {
      setIsLoading(false);
      inputRef.current?.focus();
    }
  }

  function handleFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitPrompt(inputValue);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitPrompt(inputValue);
    }
  }

  function handleReset() {
    setMessages([]);
    setInputValue("");
    setErrorMessage(null);
    setSources([]);
    setDefinitions([]);
    setSummaryBullets([]);
    setIsLoading(false);
    inputRef.current?.focus();
  }

  return (
    <div className="flex min-h-screen flex-col lg:h-screen lg:overflow-hidden">
      {/* Top Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <div
            aria-hidden="true"
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-800 text-sm font-bold text-white shadow-xs"
          >
            SX
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-slate-950">
                SocratX
              </h1>
              <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-900">
                Challenge 3 · Human-AI Interaction
              </span>
            </div>
            <p className="text-xs text-slate-600">
              Active Socratic learning powered by verified search grounding
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleReset}
          aria-label="New Topic / Reset conversation"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-2xs transition hover:border-slate-400 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700"
        >
          <svg
            aria-hidden="true"
            className="h-3.5 w-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
          </svg>
          New Topic / Reset
        </button>
      </header>

      {/* Split-Screen Workspace */}
      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        {/* Left Pane (65% width on desktop): Socratic Chat Arena */}
        <main
          aria-label="Socratic Chat Arena"
          className="flex min-h-[60vh] flex-1 flex-col border-b border-slate-200 bg-white lg:min-h-0 lg:w-[65%] lg:flex-none lg:border-r lg:border-b-0"
        >
          <div
            aria-live="polite"
            aria-relevant="additions"
            aria-label="Conversation messages"
            className="flex-1 overflow-y-auto px-4 py-5 sm:px-6"
          >
            {messages.length === 0 ? (
              <div className="mx-auto flex max-w-2xl flex-col items-center justify-center py-10 text-center sm:py-16">
                <span className="mb-3 inline-flex items-center rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-900 ring-1 ring-teal-200">
                  Think, don&apos;t skim
                </span>
                <h2 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                  What would you like to master today?
                </h2>
                <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-slate-700">
                  Enter any concept or question. Instead of dumping a wall of
                  text, SocratX verifies facts from the web, sparks your
                  intuition, and guides you with one focused question at a time.
                </p>

                <div className="mt-7 w-full">
                  <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Try a starter concept
                  </p>
                  <div className="flex flex-wrap justify-center gap-2.5">
                    {STARTER_CONCEPTS.map((concept) => (
                      <button
                        key={concept}
                        type="button"
                        disabled={isLoading}
                        onClick={() => void submitPrompt(concept)}
                        aria-label={`Ask starter concept: ${concept}`}
                        className="rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-900 shadow-2xs transition hover:border-indigo-700 hover:bg-indigo-50 hover:text-indigo-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {concept}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mx-auto flex max-w-3xl flex-col gap-4">
                {messages.map((msg, idx) => {
                  const isUser = msg.role === "user";
                  return (
                    <article
                      key={`${msg.role}-${idx}`}
                      aria-label={isUser ? "Your message" : "SocratX Tutor reply"}
                      className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm sm:max-w-[82%] ${
                          isUser
                            ? "rounded-br-sm bg-indigo-800 text-white shadow-xs"
                            : "rounded-bl-sm border border-slate-200 bg-slate-50 text-slate-900 shadow-2xs"
                        }`}
                      >
                        <div
                          className={`mb-1 text-[11px] font-bold uppercase tracking-wider ${
                            isUser ? "text-indigo-100" : "text-indigo-800"
                          }`}
                        >
                          {isUser ? "You" : "SocratX Tutor"}
                        </div>
                        {isUser ? (
                          <p className="whitespace-pre-wrap leading-relaxed">
                            {msg.content}
                          </p>
                        ) : (
                          <MarkdownText content={msg.content} />
                        )}
                      </div>
                    </article>
                  );
                })}

                {isLoading && (
                  <div
                    role="status"
                    aria-label="SocratX is searching verified sources and thinking"
                    className="flex justify-start"
                  >
                    <div className="inline-flex items-center gap-2.5 rounded-2xl rounded-bl-sm border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 animate-spin rounded-full border-2 border-indigo-700 border-t-transparent"
                      />
                      <span>Searching verified sources &amp; crafting a guiding question…</span>
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
            )}
          </div>

          {/* Error Banner */}
          {errorMessage && (
            <div
              role="alert"
              className="mx-4 mb-2 flex items-center justify-between gap-3 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-900 sm:mx-6"
            >
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                aria-label="Dismiss error message"
                className="rounded px-2 py-0.5 text-red-900 underline hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Bottom Input Bar */}
          <form
            onSubmit={handleFormSubmit}
            aria-label="Ask a concept or answer the tutor"
            className="shrink-0 border-t border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-6"
          >
            <div className="mx-auto max-w-3xl">
              <div className="flex items-end gap-2.5">
                <div className="flex-1">
                  <label htmlFor="socratx-prompt" className="sr-only">
                    Enter a concept, question, or your answer to the tutor
                  </label>
                  <textarea
                    id="socratx-prompt"
                    ref={inputRef}
                    rows={2}
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    onKeyDown={handleKeyDown}
                    disabled={isLoading}
                    maxLength={MAX_PROMPT_LENGTH + 50}
                    placeholder={
                      messages.length === 0
                        ? "Ask about any topic (e.g., How do transformers pay attention?)..."
                        : "Share your reasoning or ask a follow-up..."
                    }
                    aria-label="Concept, question, or answer input"
                    className="w-full resize-none rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-indigo-700 focus:outline-2 focus:outline-indigo-700/30 disabled:bg-slate-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isLoading || trimmedLength === 0 || isOverLimit}
                  aria-label="Send message to SocratX"
                  className="inline-flex h-[46px] shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-800 px-4 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
                >
                  {isLoading ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent"
                      />
                      <span>Thinking</span>
                    </>
                  ) : (
                    <>
                      <span>Explore</span>
                      <svg
                        aria-hidden="true"
                        className="h-4 w-4"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <line x1="22" y1="2" x2="11" y2="13" />
                        <polygon points="22 2 15 22 11 13 2 9 22 2" />
                      </svg>
                    </>
                  )}
                </button>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-600">
                <span>Press Enter to send · Shift+Enter for a new line</span>
                <span
                  className={
                    isOverLimit ? "font-semibold text-red-700" : "text-slate-600"
                  }
                >
                  {trimmedLength}/{MAX_PROMPT_LENGTH}
                </span>
              </div>
            </div>
          </form>
        </main>

        {/* Right Pane (35% width on desktop): Live Knowledge Companion */}
        <div className="lg:min-h-0 lg:w-[35%] lg:flex-none">
          <KnowledgeCompanion
            sources={sources}
            definitions={definitions}
            summaryBullets={summaryBullets}
            isLoading={isLoading}
          />
        </div>
      </div>
    </div>
  );
}
