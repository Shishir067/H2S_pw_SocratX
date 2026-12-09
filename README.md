# SocratX

> **PromptWars x Rungta University (Hack2skill) — Challenge 3: Human-AI Interaction ("Redefine How Humans Interact With Technology")**

SocratX replaces passive, wall-of-text AI responses with an active **Socratic Learning Interface**. When you ask about a concept, SocratX grounds its answer with live Google Search sources, introduces only the surface intuition, and asks **one focused guiding question**—while a live **Knowledge Companion** sidebar continuously builds your verified sources, glossary definitions, and rolling summary.

---

## Why SocratX? (Challenge 3 Alignment)

Traditional AI chat interfaces encourage passive skimming and cognitive offloading. SocratX shifts the Human-AI interaction loop from *answer consumption* to *active reasoning*:

1. **Verified Search Grounding:** Every turn attempts Google Search grounding (`tools: [{ googleSearch: {} }]`) once on the first available Gemini 4 / Gemini 3 model (`gemini-4-hydrogen` → `gemini-4-neon` → `gemini-4-carbon` → `gemini-3.8-flash` → `gemini-3-flash-preview` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite`) and extracts `groundingMetadata.groundingChunks`, or immediately falls back to strict `responseSchema` structured JSON across the remaining models if grounding hits `429`/unsupported.
2. **Socratic Pedagogy:** Instead of dumping passive walls of text, the tutor walks through **Core Intuition & Mental Model**, **Step-by-Step Mechanism**, and a **Concrete Example or Edge Case**, ending with **Your Turn to Reason:** and one focused guiding question.
3. **Split-Screen Cognitive Workspace:**
   - **Left Pane (65%):** Accessible Socratic Chat Arena with starter concept chips, `aria-live="polite"` updates, and keyboard-first submission (`Enter` to send, `Shift+Enter` for newline).
   - **Right Pane (35%):** Live Knowledge Companion with **Verified Sources**, **Key Definitions**, and a **Rolling Summary** that accumulates across turns.

---

## Tech Stack

- **Framework:** Next.js 15 (App Router) + React 19 + TypeScript
- **Styling:** Tailwind CSS v4 (WCAG AA high-contrast palette, semantic `<header>`, `<main>`, `<aside>`)
- **AI SDK:** `@google/genai` (Gemini 4 & 3 prioritized fallback: `gemini-4-hydrogen` → `gemini-4-neon` → `gemini-4-carbon` → `gemini-3.8-flash` → `gemini-3-flash-preview` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` + single-attempt Google Search grounding & structured JSON fallback)
- **Testing:** Node.js native test runner (`node --import tsx --test "src/**/*.test.ts"`)

---

## Architecture

```text
src/
├── app/
│   ├── api/learn/route.ts       # Server-only Gemini API + Google Search grounding endpoint
│   ├── globals.css              # Tailwind CSS v4 styles
│   ├── layout.tsx               # Root layout and metadata
│   └── page.tsx                 # Split-screen Socratic Chat Arena & state orchestration
├── components/
│   ├── KnowledgeCompanion.tsx   # Right-pane Verified Sources, Definitions & Rolling Summary
│   └── MarkdownText.tsx         # Safe, lightweight inline Markdown renderer
└── lib/
    ├── learn.ts                 # Prompt validation/sanitization, JSON fallback parser, grounding extractor
    └── learn.test.ts            # Native Node unit tests for validation, parsing, and deduplication
```

### Security & Input Hygiene

- `GEMINI_API_KEY` is read **exclusively** on the server inside `src/app/api/learn/route.ts` via `process.env.GEMINI_API_KEY` and is never exposed to the browser.
- Incoming prompts are trimmed, stripped of unsafe control characters, and validated to be non-empty and `<= 1000` characters (`400 Bad Request` otherwise).
- `.env*` and `node_modules/` are ignored via `.gitignore`.

---

## Local Setup

1. **Install dependencies:**

   ```bash
   npm install
   ```

2. **Configure your Gemini API key:**

   Create a `.env.local` file in the project root (never commit this file):

   ```bash
   GEMINI_API_KEY=your_gemini_api_key_here
   ```

3. **Run the development server:**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Verification Commands

```bash
npm run lint          # ESLint check
npx tsc --noEmit      # TypeScript strict type-check
npm test              # Node native unit test suite (src/lib/learn.test.ts)
npm run build         # Production Next.js build
```

---

## Deployment

### Priority 1: Vercel

1. Push the repository to GitHub.
2. Import the repository in [Vercel](https://vercel.com/new) (auto-detected as Next.js via `vercel.json`).
3. Add the environment variable `GEMINI_API_KEY` in **Project Settings → Environment Variables**.
4. Deploy.

### Fallback: Netlify

1. Connect the repository in [Netlify](https://app.netlify.com/) (`netlify.toml` configures `npm run build` and `.next`).
2. Add `GEMINI_API_KEY` in **Site configuration → Environment variables**.
3. Deploy.
