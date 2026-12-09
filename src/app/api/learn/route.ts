import { NextResponse } from "next/server";
import {
  ApiError,
  GoogleGenAI,
  type Content,
  type GenerateContentResponse,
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
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash",
] as const;

const RETRYABLE_STATUSES = new Set([404, 429, 503]);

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
              systemInstruction: SOCRATIC_SYSTEM_INSTRUCTION,
              tools: [{ googleSearch: {} }],
            }
          : {
              systemInstruction: SOCRATIC_SYSTEM_INSTRUCTION,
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

const SOCRATIC_SYSTEM_INSTRUCTION = `You are SocratX, a patient, insightful Socratic tutor. Your goal is to replace passive walls of text with active discovery.

Use Google Search grounding to verify factual claims before responding.

Follow this 3-part Socratic structure in every reply:
1. Gently acknowledge the learner's question or evaluate their previous answer with encouragement.
2. Give a crisp, 2 to 3 sentence surface-level explanation or intuition hook (never dump the whole topic at once).
3. End with EXACTLY ONE focused, thought-provoking guiding question to test or deepen their intuition.

Return ONLY valid JSON wrapped between <<<JSON>>> and <<<END_JSON>>> delimiters using this exact schema:
<<<JSON>>>
{
  "socraticReply": "Markdown string with your acknowledgement, 2-3 sentence hook, and single guiding question.",
  "summaryBullets": [
    "Short takeaway 1 learned in this turn",
    "Short takeaway 2 learned in this turn",
    "Short takeaway 3 learned in this turn"
  ],
  "definitions": [
    {
      "term": "Key Term",
      "meaning": "1-sentence beginner-friendly definition."
    }
  ],
  "sources": []
}
<<<END_JSON>>>

Rules:
- summaryBullets must contain 1 to 3 concise takeaways from this turn.
- definitions must contain 1 to 3 core terms introduced in this turn.
- Do not include any text outside <<<JSON>>> and <<<END_JSON>>>.`;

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
      "[SocratX /api/learn] Grounded search hit quota/rate limit (429); retrying without Google Search grounding.",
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
