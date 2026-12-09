import { NextResponse } from "next/server";
import { GoogleGenAI, type Content } from "@google/genai";
import {
  deduplicateSources,
  extractGroundingSources,
  normalizeHistory,
  parseSocraticModelOutput,
  validateAndSanitizePrompt,
  type SocraticResponsePayload,
} from "@/lib/learn";

const MODEL_NAME = "gemini-2.5-flash";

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

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents,
      config: {
        systemInstruction: SOCRATIC_SYSTEM_INSTRUCTION,
        tools: [{ googleSearch: {} }],
        temperature: 0.5,
      },
    });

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
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown upstream error";
    console.error("[SocratX /api/learn] Gemini request failed:", message);
    return NextResponse.json(
      {
        error:
          "Unable to reach the Socratic tutor right now. Please try again in a moment.",
      },
      { status: 502 },
    );
  }
}
