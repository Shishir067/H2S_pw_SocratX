import { NextResponse } from "next/server";
import {
  GoogleGenAI,
  Type,
  type Content,
  type Schema,
} from "@google/genai";
import {
  MODEL_PRIORITY,
  deduplicateSources,
  executeWithModelFallback,
  extractGroundingSources,
  normalizeHistory,
  parseSocraticModelOutput,
  validateAndSanitizePrompt,
  type SocraticResponsePayload,
} from "@/lib/learn";

const GROUNDING_COOLDOWN_MS = 5 * 60 * 1000;
const GROUNDED_ATTEMPT_TIMEOUT_MS = 8_000;
const MODEL_ATTEMPT_TIMEOUT_MS = 18_000;
let groundingCooldownUntil = 0;

function shouldSkipGoogleSearch(): boolean {
  const mode = process.env.ENABLE_GOOGLE_SEARCH?.trim().toLowerCase();
  if (mode === "false" || mode === "0") {
    return true;
  }
  if (mode === "true" || mode === "1") {
    return false;
  }
  return Date.now() < groundingCooldownUntil;
}

const SOCRATIC_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    socraticReply: {
      type: Type.STRING,
      description:
        "Substantive, well-structured Markdown reply (~160-240 words) with **Core Intuition & Mental Model**, **Step-by-Step Mechanism**, **Concrete Example or Edge Case**, and ending with '**Your Turn to Reason:** <single guiding question or micro-challenge>'.",
    },
    summaryBullets: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "3 concise, cumulative takeaway bullets summarizing the key ideas learned in this turn.",
    },
    definitions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          term: { type: Type.STRING },
          meaning: { type: Type.STRING },
        },
        required: ["term", "meaning"],
      },
      description:
        "2 to 3 crisp, accurate key terms with 1-sentence simple meanings.",
    },
    sources: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          url: { type: Type.STRING },
        },
        required: ["title", "url"],
      },
      description:
        "2 to 3 verified educational reference URLs (e.g., Wikipedia, MDN, arXiv, Stanford Encyclopedia of Philosophy).",
    },
  },
  required: ["socraticReply", "summaryBullets", "definitions", "sources"],
};

const CORE_PEDAGOGY_PROMPT = `You are SocratX, a deeply insightful Socratic tutor. Your goal is to replace passive answer-dumping with substantive, structured intuition that prompts active reasoning.

Follow this 4-part structure inside "socraticReply" (~160 to 240 words of clean Markdown):
1. Briefly acknowledge the learner's question or evaluate their previous reasoning constructively.
2. **Core Intuition & Mental Model:** Explain *why* the concept behaves the way it does in vivid, accessible terms using **bolded key terms**.
3. **Step-by-Step Mechanism:** Walk through how the pieces interact from first principles, or highlight why a common misconception breaks down.
4. **Concrete Example or Edge Case:** Give one specific scenario, counterexample, or trade-off that tests understanding.
5. End on a new paragraph with **Your Turn to Reason:** followed by ONE focused, thought-provoking guiding question or micro-challenge so the learner reasons through the next step themselves.

Sidebar requirements for EVERY turn:
- "summaryBullets": Provide exactly 3 concise, scannable takeaway bullets capturing the core insights of this turn.
- "definitions": Provide 2 to 3 crisp, accurate key terms ("term" + 1-sentence simple "meaning") introduced in this turn.`;

const GROUNDED_SYSTEM_INSTRUCTION = `${CORE_PEDAGOGY_PROMPT}

Use Google Search grounding to verify factual claims before responding.
Leave "sources" as [] in the JSON object because grounded search citations are attached automatically.

Return ONLY valid JSON wrapped between <<<JSON>>> and <<<END_JSON>>> delimiters using this exact shape:
<<<JSON>>>
{
  "socraticReply": "Markdown string ending with **Your Turn to Reason:** ...",
  "summaryBullets": ["Takeaway 1", "Takeaway 2", "Takeaway 3"],
  "definitions": [
    { "term": "Term 1", "meaning": "1-sentence simple definition." },
    { "term": "Term 2", "meaning": "1-sentence simple definition." }
  ],
  "sources": []
}
<<<END_JSON>>>`;

const UNGROUNDED_SYSTEM_INSTRUCTION = `${CORE_PEDAGOGY_PROMPT}

For "sources", include 2 to 3 verified, reputable educational reference URLs relevant to the topic (such as Wikipedia, Stanford Encyclopedia of Philosophy, MDN Web Docs, Khan Academy, or arXiv) with accurate titles and valid https:// URLs.`;

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "Request body must be a JSON object." },
      { status: 400 },
    );
  }

  const record = body as Record<string, unknown>;
  const validation = validateAndSanitizePrompt(record.prompt);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "Server configuration missing GEMINI_API_KEY. Please add it to .env.local or your deployment environment variables.",
      },
      { status: 503 },
    );
  }

  const history = normalizeHistory(record.history);
  const contents: Content[] = [
    ...history.map((turn) => ({
      role: turn.role === "assistant" ? "model" : "user",
      parts: [{ text: turn.content }],
    })),
    {
      role: "user",
      parts: [{ text: validation.prompt }],
    },
  ];

  const ai = new GoogleGenAI({ apiKey });
  const skipGoogleSearch = shouldSkipGoogleSearch();

  const outcome = await executeWithModelFallback(
    async ({ model, useGoogleSearch }) => {
      const controller = new AbortController();
      const timeoutMs = useGoogleSearch
        ? GROUNDED_ATTEMPT_TIMEOUT_MS
        : MODEL_ATTEMPT_TIMEOUT_MS;
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: useGoogleSearch
            ? {
                systemInstruction: GROUNDED_SYSTEM_INSTRUCTION,
                tools: [{ googleSearch: {} }],
                abortSignal: controller.signal,
              }
            : {
                systemInstruction: UNGROUNDED_SYSTEM_INSTRUCTION,
                responseMimeType: "application/json",
                responseSchema: SOCRATIC_RESPONSE_SCHEMA,
                abortSignal: controller.signal,
              },
        });

        return {
          text: response.text ?? "",
          groundingMetadata: response.candidates?.[0]?.groundingMetadata,
        };
      } finally {
        clearTimeout(timer);
      }
    },
    MODEL_PRIORITY,
    (msg) => console.warn(`[SocratX /api/learn] ${msg}`),
    { skipGoogleSearch },
  );

  if (outcome) {
    if (
      outcome.groundingDisabledReason === "rate_limit" ||
      outcome.groundingDisabledReason === "unsupported"
    ) {
      groundingCooldownUntil = Date.now() + GROUNDING_COOLDOWN_MS;
    }

    const parsed = parseSocraticModelOutput(outcome.result.text);
    const groundedSources = outcome.usedGoogleSearch
      ? extractGroundingSources(outcome.result.groundingMetadata)
      : [];

    const payload: SocraticResponsePayload = {
      socraticReply: parsed.socraticReply,
      summaryBullets: parsed.summaryBullets,
      definitions: parsed.definitions,
      sources: deduplicateSources(groundedSources, parsed.sources),
    };

    return NextResponse.json(payload, { status: 200 });
  }

  return NextResponse.json(
    {
      error:
        "Unable to reach the Socratic tutor right now. Please try again in a moment.",
    },
    { status: 502 },
  );
}
