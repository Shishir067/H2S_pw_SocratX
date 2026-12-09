import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PROMPT_LENGTH,
  MODEL_PRIORITY,
  classifyGeminiError,
  deduplicateSources,
  executeWithModelFallback,
  extractGroundingSources,
  mergeDefinitions,
  normalizeHistory,
  parseSocraticModelOutput,
  validateAndSanitizePrompt,
} from "./learn";

describe("validateAndSanitizePrompt", () => {
  it("accepts and trims valid prompts", () => {
    const result = validateAndSanitizePrompt("   How do neural networks learn?  ");
    assert.deepEqual(result, {
      ok: true,
      prompt: "How do neural networks learn?",
    });
  });

  it("strips unsafe control characters while keeping newlines", () => {
    const result = validateAndSanitizePrompt("Line 1\u0000\u0007\nLine 2");
    assert.deepEqual(result, {
      ok: true,
      prompt: "Line 1\nLine 2",
    });
  });

  it("rejects empty, whitespace-only, and non-string prompts", () => {
    assert.equal(validateAndSanitizePrompt("").ok, false);
    assert.equal(validateAndSanitizePrompt("   \n\t  ").ok, false);
    assert.equal(validateAndSanitizePrompt(null).ok, false);
    assert.equal(validateAndSanitizePrompt(42).ok, false);
  });

  it("accepts prompts at exactly 1000 characters and rejects longer ones", () => {
    const exact = "a".repeat(MAX_PROMPT_LENGTH);
    const tooLong = "a".repeat(MAX_PROMPT_LENGTH + 1);

    const okResult = validateAndSanitizePrompt(exact);
    assert.equal(okResult.ok, true);

    const errResult = validateAndSanitizePrompt(tooLong);
    assert.equal(errResult.ok, false);
  });
});

describe("normalizeHistory", () => {
  it("filters malformed entries and caps history length", () => {
    const raw = [
      { role: "system", content: "ignored" },
      { role: "user", content: "   " },
      { role: "user", content: "First question" },
      { role: "assistant", content: "First answer" },
      { role: "user", content: "Second question" },
      { role: "assistant", content: "Second answer" },
    ];

    const normalized = normalizeHistory(raw, 2);
    assert.deepEqual(normalized, [
      { role: "user", content: "Second question" },
      { role: "assistant", content: "Second answer" },
    ]);
  });

  it("returns empty array when input is not an array", () => {
    assert.deepEqual(normalizeHistory("not-an-array"), []);
  });
});

describe("parseSocraticModelOutput", () => {
  it("parses JSON wrapped in markdown code fences", () => {
    const raw = `\`\`\`json
{
  "socraticReply": "Good intuition! What happens when weights are updated?",
  "summaryBullets": ["Weights adjust based on error", "Gradients point downhill"],
  "definitions": [{ "term": "Gradient", "meaning": "Direction of steepest increase." }],
  "sources": [{ "title": "MIT", "url": "https://mit.edu/ml" }]
}
\`\`\``;

    const parsed = parseSocraticModelOutput(raw);
    assert.equal(
      parsed.socraticReply,
      "Good intuition! What happens when weights are updated?",
    );
    assert.deepEqual(parsed.summaryBullets, [
      "Weights adjust based on error",
      "Gradients point downhill",
    ]);
    assert.deepEqual(parsed.definitions, [
      { term: "Gradient", meaning: "Direction of steepest increase." },
    ]);
    assert.deepEqual(parsed.sources, [
      { title: "MIT", url: "https://mit.edu/ml" },
    ]);
  });

  it("parses JSON wrapped in custom delimiters with surrounding commentary", () => {
    const raw = `Here is your JSON:
<<<JSON>>>
{
  "socraticReply": "Think of CRISPR like molecular scissors. What tells it where to cut?",
  "summaryBullets": ["CRISPR edits DNA"],
  "definitions": []
}
<<<END_JSON>>>`;

    const parsed = parseSocraticModelOutput(raw);
    assert.equal(
      parsed.socraticReply,
      "Think of CRISPR like molecular scissors. What tells it where to cut?",
    );
    assert.deepEqual(parsed.summaryBullets, ["CRISPR edits DNA"]);
    assert.deepEqual(parsed.definitions, []);
  });

  it("recovers socraticReply via regex when JSON is truncated or malformed without leaking delimiters", () => {
    const raw = `START_JSON
{
  "socraticReply": "Great question! Think of **entanglement** like two linked dice.\\n\\n**Your Turn to Reason:** Why does measuring one affect what you know about the other?",
  "summaryBullets": ["Entangled particles share a quantum state", "Measurement reveals correlated outcomes"],
  "definitions": [{"term": "Qubit", "meaning": "A quantum bit that can exist in superposition."}],
  "sources": [
END_JSON`;

    const parsed = parseSocraticModelOutput(raw);
    assert.equal(
      parsed.socraticReply,
      "Great question! Think of **entanglement** like two linked dice.\n\n**Your Turn to Reason:** Why does measuring one affect what you know about the other?",
    );
    assert.equal(parsed.socraticReply.includes("START_JSON"), false);
    assert.equal(parsed.socraticReply.includes("END_JSON"), false);
    assert.equal(parsed.socraticReply.includes("{"), false);
    assert.deepEqual(parsed.summaryBullets, [
      "Entangled particles share a quantum state",
      "Measurement reveals correlated outcomes",
    ]);
    assert.deepEqual(parsed.definitions, [
      { term: "Qubit", meaning: "A quantum bit that can exist in superposition." },
    ]);
  });

  it("never leaks raw JSON syntax or delimiters when malformed JSON has no socraticReply", () => {
    const raw = "<<<START_JSON>>>\n```json\n{ broken json: [ END_JSON";
    const parsed = parseSocraticModelOutput(raw);
    assert.equal(parsed.socraticReply.includes("{"), false);
    assert.equal(parsed.socraticReply.includes("START_JSON"), false);
    assert.equal(parsed.socraticReply.includes("END_JSON"), false);
    assert.equal(parsed.socraticReply.includes("```"), false);
    assert.ok(parsed.socraticReply.length > 0);
  });

  it("preserves clean plain prose when the model omits JSON completely", () => {
    const raw = "Let's explore how gravity bends spacetime. What happens near a massive star?";
    const parsed = parseSocraticModelOutput(raw);
    assert.equal(parsed.socraticReply, raw);
  });

  it("supports deeper structured Socratic Markdown with **Your Turn to Reason:** and alias keys", () => {
    const raw = JSON.stringify({
      reply:
        "### Core Intuition & Mental Model\nImagine **backpropagation** like adjusting knobs on a sound mixer.\n\n**Step-by-Step Mechanism:** Each layer passes error backward.\n\n**Concrete Example or Edge Case:** If learning rate is too high, weights overshoot.\n\n**Your Turn to Reason:** What happens if all weights start at zero?",
      rollingSummary: [
        "Backpropagation assigns blame across layers.",
        "Learning rate controls update step size.",
      ],
      keyDefinitions: [
        { term: "Gradient", meaning: "Slope indicating how error changes with weight." },
      ],
      sources: [{ title: "Deep Learning Book", url: "https://www.deeplearningbook.org/" }],
    });

    const parsed = parseSocraticModelOutput(raw);
    assert.ok(parsed.socraticReply.includes("**Core Intuition & Mental Model**") === false);
    assert.ok(parsed.socraticReply.includes("### Core Intuition & Mental Model"));
    assert.ok(parsed.socraticReply.includes("**Step-by-Step Mechanism:**"));
    assert.ok(parsed.socraticReply.includes("**Concrete Example or Edge Case:**"));
    assert.ok(parsed.socraticReply.includes("**Your Turn to Reason:**"));
    assert.equal(parsed.summaryBullets.length, 2);
    assert.equal(parsed.definitions[0]?.term, "Gradient");
    assert.equal(parsed.sources[0]?.url, "https://www.deeplearningbook.org/");
  });
});

describe("MODEL_PRIORITY and executeWithModelFallback", () => {
  it("prioritizes stable free-tier Gemini 3 models with Gemini 4 Hydrogen backup", () => {
    assert.deepEqual(MODEL_PRIORITY, [
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-3-flash-preview",
      "gemini-3.5-flash",
      "gemini-3.6-flash",
      "gemini-4-hydrogen",
    ]);
  });

  it("classifies 404, 429, 503, and 400 as retryable and 401/403 as fatal", () => {
    assert.equal(classifyGeminiError({ status: 404 }).kind, "not_found");
    assert.equal(classifyGeminiError({ status: 429 }).kind, "rate_limit");
    assert.equal(classifyGeminiError({ status: 503 }).kind, "overloaded");
    assert.equal(classifyGeminiError({ status: 400 }).kind, "unsupported");
    assert.equal(
      classifyGeminiError(Object.assign(new Error("The operation was aborted"), { name: "AbortError" })).kind,
      "overloaded",
    );
    assert.equal(classifyGeminiError({ status: 401 }).retryable, false);
    assert.equal(classifyGeminiError({ status: 403 }).retryable, false);
  });

  it("attempts googleSearch at most once on first available model then falls back to structured JSON", async () => {
    const calls: Array<{ model: string; useGoogleSearch: boolean }> = [];

    const outcome = await executeWithModelFallback(
      async ({ model, useGoogleSearch }) => {
        calls.push({ model, useGoogleSearch });

        if (model === "gemini-3.5-flash-lite") {
          throw Object.assign(new Error("Model not found"), { status: 404 });
        }

        // First available model (gemini-3.1-flash-lite) hits 429 on googleSearch,
        // and hits 503 on structured JSON, so fallback continues to gemini-3-flash-preview
        if (model === "gemini-3.1-flash-lite") {
          throw Object.assign(
            new Error(useGoogleSearch ? "Quota 429" : "Overloaded 503"),
            { status: useGoogleSearch ? 429 : 503 },
          );
        }

        return { text: '{"socraticReply":"Success! **Your Turn to Reason:** Why?"}' };
      },
      MODEL_PRIORITY,
    );

    assert.ok(outcome);
    assert.equal(outcome.model, "gemini-3-flash-preview");
    assert.equal(outcome.usedGoogleSearch, false);
    assert.equal(outcome.groundingDisabledReason, "rate_limit");

    // Ensure googleSearch was NEVER retried after 429 on the first available model,
    // and 404 models were skipped during the structured JSON phase.
    assert.deepEqual(calls, [
      { model: "gemini-3.5-flash-lite", useGoogleSearch: true },
      { model: "gemini-3.1-flash-lite", useGoogleSearch: true },
      { model: "gemini-3.1-flash-lite", useGoogleSearch: false },
      { model: "gemini-3-flash-preview", useGoogleSearch: false },
    ]);
  });

  it("skips googleSearch completely when skipGoogleSearch option is enabled", async () => {
    const calls: Array<{ model: string; useGoogleSearch: boolean }> = [];

    const outcome = await executeWithModelFallback(
      async ({ model, useGoogleSearch }) => {
        calls.push({ model, useGoogleSearch });
        return { text: '{"socraticReply":"Fast ungrounded reply! **Your Turn to Reason:** Why?"}' };
      },
      MODEL_PRIORITY,
      undefined,
      { skipGoogleSearch: true },
    );

    assert.ok(outcome);
    assert.equal(outcome.model, "gemini-3.5-flash-lite");
    assert.equal(outcome.usedGoogleSearch, false);
    assert.deepEqual(calls, [{ model: "gemini-3.5-flash-lite", useGoogleSearch: false }]);
  });

  it("halts immediately on fatal auth errors (401/403) without retrying fallback models", async () => {
    const calls: string[] = [];

    const outcome = await executeWithModelFallback(async ({ model }) => {
      calls.push(model);
      throw Object.assign(new Error("Unauthorized"), { status: 401 });
    }, MODEL_PRIORITY);

    assert.equal(outcome, null);
    assert.deepEqual(calls, ["gemini-3.5-flash-lite"]);
  });

  it("returns null when all models exhaust retryable failures", async () => {
    const outcome = await executeWithModelFallback(
      async () => {
        throw Object.assign(new Error("Rate limited"), { status: 429 });
      },
      ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
    );

    assert.equal(outcome, null);
  });
});

describe("extractGroundingSources and deduplicateSources", () => {
  it("extracts valid http/https sources, deduplicates URLs, and skips unsafe URLs", () => {
    const metadata = {
      groundingChunks: [
        { web: { uri: "https://en.wikipedia.org/wiki/CRISPR", title: "CRISPR - Wikipedia" } },
        { web: { uri: "https://en.wikipedia.org/wiki/CRISPR", title: "Duplicate CRISPR" } },
        { web: { uri: "javascript:alert(1)", title: "XSS" } },
        { web: { uri: "https://www.nature.com/articles/example", title: "" } },
      ],
    };

    const sources = extractGroundingSources(metadata);
    assert.deepEqual(sources, [
      { title: "CRISPR - Wikipedia", url: "https://en.wikipedia.org/wiki/CRISPR" },
      { title: "www.nature.com", url: "https://www.nature.com/articles/example" },
    ]);
  });

  it("merges and deduplicates grounded and model sources with grounded priority", () => {
    const grounded = [
      { title: "Verified Grounded", url: "https://example.org/a" },
    ];
    const model = [
      { title: "Duplicate", url: "https://example.org/a" },
      { title: "Additional", url: "https://example.org/b" },
    ];

    assert.deepEqual(deduplicateSources(grounded, model), [
      { title: "Verified Grounded", url: "https://example.org/a" },
      { title: "Additional", url: "https://example.org/b" },
    ]);
  });
});

describe("mergeDefinitions", () => {
  it("deduplicates glossary terms case-insensitively", () => {
    const merged = mergeDefinitions(
      [{ term: "Epoch", meaning: "One full pass through the dataset." }],
      [
        { term: "epoch", meaning: "One complete pass over the training set." },
        { term: "Loss", meaning: "A measure of prediction error." },
      ],
    );

    assert.deepEqual(merged, [
      { term: "epoch", meaning: "One complete pass over the training set." },
      { term: "Loss", meaning: "A measure of prediction error." },
    ]);
  });
});
