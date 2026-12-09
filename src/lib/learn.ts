export const MAX_PROMPT_LENGTH = 1000;
export const MAX_HISTORY_TURNS = 12;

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

/**
 * Strips markdown code fences and custom delimiters to isolate a JSON object.
 */
function extractJsonCandidate(rawText: string): string {
  const trimmed = rawText.trim();

  const delimiterMatch = trimmed.match(
    /<<<JSON>>>([\s\S]*?)<<<END_JSON>>>/i,
  );
  if (delimiterMatch?.[1]) {
    return delimiterMatch[1].trim();
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    return fenceMatch[1].trim();
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }

  return trimmed;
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

    const rawTitle = typeof record.title === "string" ? sanitizeText(record.title) : "";
    const fallbackTitle = new URL(normalizedUrl).hostname;
    items.push({
      title: rawTitle || fallbackTitle,
      url: normalizedUrl,
    });
  }

  return deduplicateSources(items);
}

/**
 * Safely parses structured Socratic JSON returned by Gemini, falling back to
 * plain text if the model returns prose or malformed JSON.
 */
export function parseSocraticModelOutput(
  rawText: string,
): SocraticResponsePayload {
  const cleanedRaw = sanitizeText(rawText)
    .replace(/<<<\/?JSON>>>|<<<END_JSON>>>/gi, "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const candidate = extractJsonCandidate(rawText);

  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const reply =
        typeof parsed.socraticReply === "string"
          ? sanitizeText(parsed.socraticReply)
          : "";

      return {
        socraticReply:
          reply ||
          cleanedRaw ||
          "Let's explore that step by step. What aspect of this concept feels clearest to you so far?",
        summaryBullets: normalizeStringList(parsed.summaryBullets, 5),
        definitions: normalizeDefinitions(parsed.definitions),
        sources: normalizeModelSources(parsed.sources),
      };
    }
  } catch {
    // Fall through to plain-text fallback
  }

  return {
    socraticReply:
      cleanedRaw ||
      "Let's explore that together. What is your current intuition about how this works?",
    summaryBullets: [],
    definitions: [],
    sources: [],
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
