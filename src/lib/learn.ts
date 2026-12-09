export const MAX_PROMPT_LENGTH = 1000;
export const MAX_HISTORY_TURNS = 12;

export const MODEL_PRIORITY = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.5-flash",
  "gemini-3.6-flash",
  "gemini-4-hydrogen",
] as const;

export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface DefinitionItem {
  term: string;
  meaning: string;
}

export interface SourceItem {
  title: string;
  url: string;
}

export interface SocraticResponsePayload {
  socraticReply: string;
  summaryBullets: string[];
  definitions: DefinitionItem[];
  sources: SourceItem[];
}

export type ValidationResult =
  | { ok: true; prompt: string }
  | { ok: false; error: string };

const UNSAFE_CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Removes non-printable control characters while preserving tabs and newlines,
 * then trims surrounding whitespace.
 */
export function sanitizeText(input: string): string {
  return input.replace(UNSAFE_CONTROL_CHARS_REGEX, "").trim();
}

/**
 * Validates and sanitizes an incoming user prompt.
 * Rejects non-strings, empty strings, and prompts exceeding 1000 characters.
 */
export function validateAndSanitizePrompt(raw: unknown): ValidationResult {
  if (typeof raw !== "string") {
    return { ok: false, error: "Prompt must be a text string." };
  }

  const sanitized = sanitizeText(raw);
  if (!sanitized) {
    return {
      ok: false,
      error: "Please enter a concept, question, or answer before submitting.",
    };
  }

  if (sanitized.length > MAX_PROMPT_LENGTH) {
    return {
      ok: false,
      error: `Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer (received ${sanitized.length}).`,
    };
  }

  return { ok: true, prompt: sanitized };
}

/**
 * Normalizes and caps conversation history to prevent unbounded token growth.
 */
export function normalizeHistory(
  raw: unknown,
  maxTurns: number = MAX_HISTORY_TURNS,
): ChatMessage[] {
  if (!Array.isArray(raw) || maxTurns <= 0) {
    return [];
  }

  const normalized: ChatMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }

    const record = item as Record<string, unknown>;
    const role = record.role;
    const content = record.content;

    if ((role !== "user" && role !== "assistant") || typeof content !== "string") {
      continue;
    }

    const cleaned = sanitizeText(content);
    if (!cleaned) {
      continue;
    }

    normalized.push({
      role,
      content: cleaned.slice(0, 2500),
    });
  }

  return normalized.slice(-maxTurns);
}

/**
 * Validates that a URL uses http: or https: and returns its normalized string.
 */
export function normalizeHttpUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string") {
    return null;
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const DELIMITER_TOKEN_REGEX =
  /<<<\s*\/?(?:START_)?(?:END_)?JSON\s*>>>|\b(?:START_JSON|END_JSON)\b/gi;

const SAFE_SOCRATIC_FALLBACK =
  "Let's unpack that step by step! **Core ideas** are easiest to grasp when we trace how the pieces interact from first principles.\n\n**Your Turn to Reason:** Based on what you already know, what part of this mechanism feels clearest or most surprising to you?";

function stripDelimitersAndFences(rawText: string): string {
  return sanitizeText(rawText)
    .replace(DELIMITER_TOKEN_REGEX, "")
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();
}

/**
 * Strips markdown code fences and custom delimiters to isolate a JSON object.
 */
function extractJsonCandidate(rawText: string): string {
  const trimmed = rawText.trim();

  const delimiterMatch = trimmed.match(
    /(?:<<<\s*(?:START_)?JSON\s*>>>|\bSTART_JSON\b)([\s\S]*?)(?:<<<\s*END_JSON\s*>>>|\bEND_JSON\b)/i,
  );
  if (delimiterMatch?.[1]) {
    return delimiterMatch[1].trim();
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    return fenceMatch[1].trim();
  }

  const cleaned = stripDelimitersAndFences(trimmed);
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return cleaned.slice(firstBrace, lastBrace + 1);
  }

  return cleaned;
}

function unescapeJsonString(value: string): string {
  return value
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "")
    .replace(/\\t/g, "\t")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

function looksLikeMalformedJson(rawText: string): boolean {
  const trimmed = rawText.trim();
  return (
    trimmed.startsWith("{") ||
    trimmed.startsWith("[") ||
    /```json/i.test(trimmed) ||
    /<<<\s*\/?(?:START_)?(?:END_)?JSON\s*>>>|\b(?:START_JSON|END_JSON)\b/i.test(
      trimmed,
    ) ||
    /"(?:socraticReply|reply|summaryBullets|rollingSummary|definitions|keyDefinitions|sources)"\s*:/i.test(
      trimmed,
    )
  );
}

function extractFallbackFieldsFromMalformedJson(rawText: string): {
  socraticReply: string | null;
  summaryBullets: string[];
  definitions: DefinitionItem[];
  sources: SourceItem[];
} {
  const replyMatch = rawText.match(
    /"(?:socraticReply|reply)"\s*:\s*"((?:[^"\\]|\\.)*)(?:"|$)/s,
  );
  const socraticReply = replyMatch?.[1]
    ? stripDelimitersAndFences(unescapeJsonString(replyMatch[1]))
    : null;

  const bulletsMatch = rawText.match(
    /"(?:summaryBullets|rollingSummary)"\s*:\s*\[([\s\S]*?)(?:\]|$)/,
  );
  const summaryBullets: string[] = [];
  if (bulletsMatch?.[1]) {
    const itemRegex = /"((?:[^"\\]|\\.)+)"/g;
    let m: RegExpExecArray | null;
    while ((m = itemRegex.exec(bulletsMatch[1])) !== null) {
      const cleaned = sanitizeText(unescapeJsonString(m[1]));
      if (cleaned) {
        summaryBullets.push(cleaned);
      }
      if (summaryBullets.length >= 5) {
        break;
      }
    }
  }

  const definitions: DefinitionItem[] = [];
  const defRegex =
    /\{\s*"term"\s*:\s*"((?:[^"\\]|\\.)+)"\s*,\s*"meaning"\s*:\s*"((?:[^"\\]|\\.)+)"\s*\}/g;
  let defMatch: RegExpExecArray | null;
  while ((defMatch = defRegex.exec(rawText)) !== null) {
    definitions.push({
      term: sanitizeText(unescapeJsonString(defMatch[1])),
      meaning: sanitizeText(unescapeJsonString(defMatch[2])),
    });
  }

  const sources: SourceItem[] = [];
  const srcRegex =
    /\{\s*"title"\s*:\s*"((?:[^"\\]|\\.)+)"\s*,\s*"url"\s*:\s*"((?:[^"\\]|\\.)+)"\s*\}/g;
  let srcMatch: RegExpExecArray | null;
  while ((srcMatch = srcRegex.exec(rawText)) !== null) {
    const url = normalizeHttpUrl(unescapeJsonString(srcMatch[2]));
    if (url) {
      sources.push({
        title:
          sanitizeText(unescapeJsonString(srcMatch[1])) ||
          new URL(url).hostname,
        url,
      });
    }
  }

  return {
    socraticReply: socraticReply || null,
    summaryBullets: normalizeStringList(summaryBullets, 5),
    definitions: normalizeDefinitions(definitions),
    sources: deduplicateSources(sources),
  };
}

function normalizeStringList(raw: unknown, maxItems = 5): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const seen = new Set<string>();
  const result: string[] = [];

  for (const entry of raw) {
    if (typeof entry !== "string") {
      continue;
    }
    const cleaned = sanitizeText(entry);
    if (!cleaned) {
      continue;
    }
    const key = cleaned.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(cleaned);
    if (result.length >= maxItems) {
      break;
    }
  }

  return result;
}

function normalizeDefinitions(raw: unknown): DefinitionItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const result: DefinitionItem[] = [];
  const seenTerms = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const record = item as Record<string, unknown>;
    if (typeof record.term !== "string" || typeof record.meaning !== "string") {
      continue;
    }

    const term = sanitizeText(record.term);
    const meaning = sanitizeText(record.meaning);
    if (!term || !meaning) {
      continue;
    }

    const key = term.toLowerCase();
    if (seenTerms.has(key)) {
      continue;
    }
    seenTerms.add(key);
    result.push({ term, meaning });
  }

  return result;
}

function normalizeModelSources(raw: unknown): SourceItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const items: SourceItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const normalizedUrl = normalizeHttpUrl(record.url);
    if (!normalizedUrl) {
      continue;
    }

    const rawTitle =
      typeof record.title === "string" ? sanitizeText(record.title) : "";
    const fallbackTitle = new URL(normalizedUrl).hostname;
    items.push({
      title: rawTitle || fallbackTitle,
      url: normalizedUrl,
    });
  }

  return deduplicateSources(items);
}

/**
 * Safely parses structured Socratic JSON returned by Gemini, recovering
 * socraticReply from malformed JSON so raw JSON syntax or delimiters never leak.
 */
export function parseSocraticModelOutput(
  rawText: string,
): SocraticResponsePayload {
  const candidate = extractJsonCandidate(rawText);

  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const rawReply =
        typeof parsed.socraticReply === "string"
          ? parsed.socraticReply
          : typeof parsed.reply === "string"
            ? parsed.reply
            : "";
      const reply = rawReply ? stripDelimitersAndFences(rawReply) : "";

      const rawBullets = Array.isArray(parsed.summaryBullets)
        ? parsed.summaryBullets
        : parsed.rollingSummary;
      const rawDefs = Array.isArray(parsed.definitions)
        ? parsed.definitions
        : parsed.keyDefinitions;

      return {
        socraticReply: reply || SAFE_SOCRATIC_FALLBACK,
        summaryBullets: normalizeStringList(rawBullets, 5),
        definitions: normalizeDefinitions(rawDefs),
        sources: normalizeModelSources(parsed.sources),
      };
    }
  } catch {
    // Fall through to resilient recovery
  }

  const recovered = extractFallbackFieldsFromMalformedJson(rawText);
  if (recovered.socraticReply) {
    return {
      socraticReply: recovered.socraticReply,
      summaryBullets: recovered.summaryBullets,
      definitions: recovered.definitions,
      sources: recovered.sources,
    };
  }

  if (!looksLikeMalformedJson(rawText)) {
    const plainProse = stripDelimitersAndFences(rawText);
    if (plainProse) {
      return {
        socraticReply: plainProse,
        summaryBullets: [],
        definitions: [],
        sources: [],
      };
    }
  }

  return {
    socraticReply: SAFE_SOCRATIC_FALLBACK,
    summaryBullets: recovered.summaryBullets,
    definitions: recovered.definitions,
    sources: recovered.sources,
  };
}

interface GroundingChunkLike {
  web?: {
    uri?: unknown;
    title?: unknown;
  };
}

interface GroundingMetadataLike {
  groundingChunks?: GroundingChunkLike[];
}

/**
 * Extracts and deduplicates verified web sources from Gemini groundingMetadata.
 */
export function extractGroundingSources(
  groundingMetadata: unknown,
): SourceItem[] {
  if (!groundingMetadata || typeof groundingMetadata !== "object") {
    return [];
  }

  const metadata = groundingMetadata as GroundingMetadataLike;
  if (!Array.isArray(metadata.groundingChunks)) {
    return [];
  }

  const extracted: SourceItem[] = [];
  for (const chunk of metadata.groundingChunks) {
    if (!chunk || typeof chunk !== "object" || !chunk.web) {
      continue;
    }

    const normalizedUrl = normalizeHttpUrl(chunk.web.uri);
    if (!normalizedUrl) {
      continue;
    }

    const rawTitle =
      typeof chunk.web.title === "string" ? sanitizeText(chunk.web.title) : "";
    const fallbackTitle = new URL(normalizedUrl).hostname;

    extracted.push({
      title: rawTitle || fallbackTitle,
      url: normalizedUrl,
    });
  }

  return deduplicateSources(extracted);
}

/**
 * Deduplicates sources by normalized URL while preserving order.
 */
export function deduplicateSources(...groups: SourceItem[][]): SourceItem[] {
  const seenUrls = new Set<string>();
  const merged: SourceItem[] = [];

  for (const group of groups) {
    for (const item of group) {
      const normalizedUrl = normalizeHttpUrl(item.url);
      if (!normalizedUrl || seenUrls.has(normalizedUrl)) {
        continue;
      }
      seenUrls.add(normalizedUrl);
      const title = sanitizeText(item.title) || new URL(normalizedUrl).hostname;
      merged.push({ title, url: normalizedUrl });
    }
  }

  return merged;
}

/**
 * Merges incoming glossary definitions with existing ones, deduplicating by term.
 */
export function mergeDefinitions(
  existing: DefinitionItem[],
  incoming: DefinitionItem[],
): DefinitionItem[] {
  const byTerm = new Map<string, DefinitionItem>();
  for (const item of existing) {
    const term = sanitizeText(item.term);
    const meaning = sanitizeText(item.meaning);
    if (term && meaning) {
      byTerm.set(term.toLowerCase(), { term, meaning });
    }
  }

  for (const item of incoming) {
    const term = sanitizeText(item.term);
    const meaning = sanitizeText(item.meaning);
    if (term && meaning) {
      byTerm.set(term.toLowerCase(), { term, meaning });
    }
  }

  return Array.from(byTerm.values());
}

export type GeminiErrorKind =
  | "not_found"
  | "rate_limit"
  | "overloaded"
  | "unsupported"
  | "fatal";

export interface ClassifiedGeminiError {
  retryable: boolean;
  kind: GeminiErrorKind;
  status: number | null;
}

/**
 * Classifies Gemini SDK/HTTP errors to decide whether to skip/fallback or abort.
 */
export function classifyGeminiError(err: unknown): ClassifiedGeminiError {
  let status: number | null = null;
  if (err && typeof err === "object" && "status" in err) {
    const rawStatus = (err as { status?: unknown }).status;
    if (typeof rawStatus === "number" && Number.isFinite(rawStatus)) {
      status = rawStatus;
    }
  }

  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : "";

  if (status === null) {
    const match = message.match(/\b(400|401|403|404|429|503)\b/);
    if (match) {
      status = Number(match[1]);
    }
  }

  if (status === 401 || status === 403) {
    return { retryable: false, kind: "fatal", status };
  }

  if (
    status === 404 ||
    /not[_ ]found|no longer available|does not exist/i.test(message)
  ) {
    return { retryable: true, kind: "not_found", status: status ?? 404 };
  }

  if (
    status === 429 ||
    /resource_exhausted|quota|rate[- ]?limit/i.test(message)
  ) {
    return { retryable: true, kind: "rate_limit", status: status ?? 429 };
  }

  if (
    status === 503 ||
    (err instanceof Error && err.name === "AbortError") ||
    /unavailable|overloaded|high demand|aborted|timeout|etimedout/i.test(message)
  ) {
    return { retryable: true, kind: "overloaded", status: status ?? 503 };
  }

  if (
    status === 400 ||
    /unsupported|not supported|invalid_argument/i.test(message)
  ) {
    return { retryable: true, kind: "unsupported", status: status ?? 400 };
  }

  return { retryable: false, kind: "fatal", status };
}

export interface GenerateAttemptParams {
  model: string;
  useGoogleSearch: boolean;
}

export interface GenerateAttemptResult {
  text: string;
  groundingMetadata?: unknown;
}

export interface FallbackExecutionOutcome {
  result: GenerateAttemptResult;
  model: string;
  usedGoogleSearch: boolean;
  groundingDisabledReason?: GeminiErrorKind;
}

export interface FallbackExecutionOptions {
  skipGoogleSearch?: boolean;
}

/**
 * Executes model generation with at most one Google Search grounding attempt on
 * the first available model (unless skipped), then falls back cleanly across
 * MODEL_PRIORITY using structured JSON without wasting extra search calls.
 */
export async function executeWithModelFallback(
  generate: (params: GenerateAttemptParams) => Promise<GenerateAttemptResult>,
  models: readonly string[] = MODEL_PRIORITY,
  onWarn?: (message: string) => void,
  options: FallbackExecutionOptions = {},
): Promise<FallbackExecutionOutcome | null> {
  const unavailableModels = new Set<string>();
  let groundingDisabledReason: GeminiErrorKind | undefined;

  if (!options.skipGoogleSearch) {
    // Phase 1: Attempt Google Search grounding AT MOST ONCE on the first available model.
    for (const model of models) {
      try {
        const result = await generate({ model, useGoogleSearch: true });
        return { result, model, usedGoogleSearch: true };
      } catch (err) {
        const classified = classifyGeminiError(err);
        if (classified.kind === "fatal") {
          onWarn?.(`Fatal error on ${model} (status ${classified.status ?? "unknown"}).`);
          return null;
        }

        if (classified.kind === "not_found") {
          unavailableModels.add(model);
          onWarn?.(
            `Model ${model} unavailable (${classified.status}); checking next model.`,
          );
          continue;
        }

        // The model was reachable, but grounded search failed (429 / 503 / unsupported).
        // Stop attempting googleSearch immediately and fall back to structured JSON.
        groundingDisabledReason = classified.kind;
        onWarn?.(
          `Grounded search on ${model} failed (${classified.kind}, status ${classified.status ?? "unknown"}); switching to structured JSON fallback.`,
        );
        break;
      }
    }
  }

  // Phase 2: Structured JSON fallback across remaining available models.
  for (const model of models) {
    if (unavailableModels.has(model)) {
      continue;
    }

    try {
      const result = await generate({ model, useGoogleSearch: false });
      return {
        result,
        model,
        usedGoogleSearch: false,
        groundingDisabledReason,
      };
    } catch (err) {
      const classified = classifyGeminiError(err);
      if (!classified.retryable) {
        onWarn?.(`Fatal error on ${model} (status ${classified.status ?? "unknown"}).`);
        return null;
      }

      onWarn?.(
        `Structured JSON fallback on ${model} failed (${classified.kind}, status ${classified.status ?? "unknown"}); trying next model.`,
      );
    }
  }

  return null;
}
