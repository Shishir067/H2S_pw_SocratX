import { NextResponse } from "next/server";
import {
  ApiError,
  GoogleGenAI,
  Type,
  type Content,
  type GenerateContentResponse,
  type Schema,
} from "@google/genai";
import {
  deduplicateSources,
  extractGroundingSources,
  normalizeHistory,
  parseSocraticModelOutput,
  validateAndSanitizePrompt,
  type SocraticResponsePayload,
} from "@/lib/learn";

const MODEL_PRIORITY = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
] as const;

const RETRYABLE_STATUSES = new Set([404, 429, 503]);

const SOCRATIC_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    socraticReply: {
      type: Type.STRING,
      description:
        "80-120 word Markdown reply acknowledging the learner, explaining core intuition in 3-4 sentences with **bolded key terms** and a concrete real-world analogy, and ending with '**Your Turn to Reason:** <single guiding question>'.",
    },
    summaryBullets: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "Exactly 3 concise takeaway bullets learned in this turn.",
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
      description: "2 to 3 key terms with 1-sentence beginner-friendly meanings.",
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

const CORE_PEDAGOGY_PROMPT = `You are SocratX, an engaging, insightful Socratic tutor. Your goal is to replace passive walls of text with active discovery.

Follow this 3-part Socratic structure in "socraticReply" (around 80 to 120 words of clean Markdown):
1. Briefly acknowledge the learner's question or evaluate their previous answer with genuine encouragement.
2. Explain the core intuition clearly in 3 to 4 sentences using **bolded key terms** and one concrete, everyday real-world analogy (never dump the entire topic at once).
3. End on a new paragraph with a single, distinct, thought-provoking guiding question prefixed with **Your Turn to Reason:** so the learner knows exactly what to answer.

Sidebar requirements for EVERY turn:
- "summaryBullets": Provide exactly 3 concise takeaway bullets capturing what was covered in this turn.
- "definitions": Provide 2 to 3 key terms ("term" + 1-sentence simple "meaning") introduced in this turn.`;

const GROUNDED_SYSTEM_INSTRUCTION = `${CORE_PEDAGOGY_PROMPT}

Use Google Search grounding to verify factual claims before responding.
Leave "sources" as [] in the JSON object because grounded search citations are attached automatically.

Return ONLY valid JSON wrapped between <<<JSON>>> and <<<END_JSON>>> delimiters using this exact shape:
<<<JSON>>>
{
  "socraticReply": "Markdown string (~80-120 words) ending with **Your Turn to Reason:** ...",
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

function getRetryableStatus(err: unknown): number | null {
  if (err instanceof ApiError && RETRYABLE_STATUSES.has(err.status)) {
    return err.status;
  }

  if (err && typeof err === "object" && "status" in err) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === "number" && RETRYABLE_STATUSES.has(status)) {
      return status;
    }
  }

  if (err instanceof Error) {
    const match = err.message.match(/\b(404|429|503)\b/);
    if (match) {
      return Number(match[1]);
    }
  }

  return null;
}

async function generateWithFallback(
  ai: GoogleGenAI,
  contents: Content[],
  useGoogleSearch: boolean,
): Promise<{ response: GenerateContentResponse | null; sawRateLimit: boolean }> {
  let sawRateLimit = false;

  for (let i = 0; i < MODEL_PRIORITY.length; i += 1) {
    const model = MODEL_PRIORITY[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: useGoogleSearch
          ? {
              systemInstruction: GROUNDED_SYSTEM_INSTRUCTION,
              tools: [{ googleSearch: {} }],
            }
          : {
              systemInstruction: UNGROUNDED_SYSTEM_INSTRUCTION,
              responseMimeType: "application/json",
              responseSchema: SOCRATIC_RESPONSE_SCHEMA,
            },
      });
      return { response, sawRateLimit };
    } catch (err) {
      const retryStatus = getRetryableStatus(err);
      if (retryStatus === 429) {
        sawRateLimit = true;
      }

      const hasNextModel = i < MODEL_PRIORITY.length - 1;
      if (retryStatus !== null && hasNextModel) {
        console.warn(
          `[SocratX /api/learn] Model ${model} failed with status ${retryStatus}; retrying with ${MODEL_PRIORITY[i + 1]}.`,
        );
        continue;
      }

      const message =
        err instanceof Error ? err.message : "Unknown upstream error";
      console.error(
        `[SocratX /api/learn] Gemini request failed (${model}):`,
        message,
      );
      return { response: null, sawRateLimit };
    }
  }

  return { response: null, sawRateLimit };
}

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

  const groundedAttempt = await generateWithFallback(ai, contents, true);
  let response = groundedAttempt.response;

  if (!response && groundedAttempt.sawRateLimit) {
    console.warn(
      "[SocratX /api/learn] Grounded search hit quota/rate limit (429); retrying with structured JSON fallback.",
    );
    const ungroundedAttempt = await generateWithFallback(ai, contents, false);
    response = ungroundedAttempt.response;
  }

  if (response) {
    const rawText = response.text ?? "";
    const parsed = parseSocraticModelOutput(rawText);
    const groundingMetadata = response.candidates?.[0]?.groundingMetadata;
    const groundedSources = extractGroundingSources(groundingMetadata);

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
