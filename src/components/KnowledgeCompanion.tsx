import React from "react";
import type { DefinitionItem, SourceItem } from "@/lib/learn";

interface KnowledgeCompanionProps {
  sources: SourceItem[];
  definitions: DefinitionItem[];
  summaryBullets: string[];
  isLoading: boolean;
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "source";
  }
}

export function KnowledgeCompanion({
  sources,
  definitions,
  summaryBullets,
  isLoading,
}: KnowledgeCompanionProps) {
  return (
    <aside
      aria-label="Live Knowledge Companion"
      className="flex h-full flex-col gap-4 overflow-y-auto bg-slate-50/80 p-4 sm:p-5"
    >
      <div className="flex items-center justify-between border-b border-slate-200 pb-3">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-900">
            Knowledge Companion
          </h2>
          <p className="text-xs text-slate-600">
            Live sources, glossary &amp; takeaways
          </p>
        </div>
        {isLoading && (
          <span
            role="status"
            aria-label="Updating knowledge companion"
            className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-medium text-indigo-800"
          >
            <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-700" />
            Syncing
          </span>
        )}
      </div>

      {/* Verified Sources Card */}
      <section
        aria-labelledby="sources-heading"
        className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-6 w-6 items-center justify-center rounded-md bg-teal-100 text-teal-800"
            >
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
            </span>
            <h3 id="sources-heading" className="text-sm font-semibold text-slate-900">
              Verified Sources
            </h3>
          </div>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
            {sources.length}
          </span>
        </div>

        {sources.length === 0 ? (
          <p className="text-xs leading-relaxed text-slate-600">
            Grounded web references from Google Search will appear here as you explore a topic.
          </p>
        ) : (
          <ul
            aria-label="Verified web sources"
            className="max-h-52 space-y-2 overflow-y-auto pr-1"
          >
            {sources.map((source) => (
              <li key={source.url}>
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open verified source: ${source.title} (${getHostname(source.url)})`}
                  className="group flex items-start justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs transition hover:border-teal-600 hover:bg-teal-50/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-slate-900 group-hover:text-teal-900">
                      {source.title}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-slate-600">
                      {getHostname(source.url)}
                    </span>
                  </span>
                  <svg
                    aria-hidden="true"
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 group-hover:text-teal-800"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                    <polyline points="15 3 21 3 21 9" />
                    <line x1="10" y1="14" x2="21" y2="3" />
                  </svg>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Key Definitions Card */}
      <section
        aria-labelledby="definitions-heading"
        className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-100 text-indigo-800"
            >
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
              </svg>
            </span>
            <h3 id="definitions-heading" className="text-sm font-semibold text-slate-900">
              Key Definitions
            </h3>
          </div>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
            {definitions.length}
          </span>
        </div>

        {definitions.length === 0 ? (
          <p className="text-xs leading-relaxed text-slate-600">
            Core terms introduced during your Socratic dialogue will be collected here.
          </p>
        ) : (
          <dl
            aria-label="Key glossary definitions"
            className="max-h-56 space-y-2 overflow-y-auto pr-1"
          >
            {definitions.map((item) => (
              <div
                key={item.term.toLowerCase()}
                className="rounded-lg border border-slate-200/90 bg-slate-50/70 px-3 py-2"
              >
                <dt className="text-xs font-bold text-indigo-900">{item.term}</dt>
                <dd className="mt-0.5 text-xs leading-relaxed text-slate-700">
                  {item.meaning}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {/* Rolling Summary Card */}
      <section
        aria-labelledby="summary-heading"
        className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-100 text-amber-900"
            >
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <line x1="3" y1="6" x2="3.01" y2="6" />
                <line x1="3" y1="12" x2="3.01" y2="12" />
                <line x1="3" y1="18" x2="3.01" y2="18" />
              </svg>
            </span>
            <h3 id="summary-heading" className="text-sm font-semibold text-slate-900">
              Rolling Summary
            </h3>
          </div>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
            {summaryBullets.length}
          </span>
        </div>

        {summaryBullets.length === 0 ? (
          <p className="text-xs leading-relaxed text-slate-600">
            Concise takeaways from each step of the conversation will build up here.
          </p>
        ) : (
          <ul
            aria-label="Cumulative takeaway summary"
            className="max-h-56 space-y-2 overflow-y-auto pr-1"
          >
            {summaryBullets.map((bullet, idx) => (
              <li
                key={`${idx}-${bullet.slice(0, 24)}`}
                className="flex items-start gap-2 text-xs leading-relaxed text-slate-700"
              >
                <span
                  aria-hidden="true"
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-700"
                />
                <span>{bullet}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
