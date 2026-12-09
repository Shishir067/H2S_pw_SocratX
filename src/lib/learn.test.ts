import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PROMPT_LENGTH,
  deduplicateSources,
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
