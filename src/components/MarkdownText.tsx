import React from "react";

interface MarkdownTextProps {
  content: string;
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      tokens.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-slate-950">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      tokens.push(
        <em key={`${keyPrefix}-i-${idx}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      tokens.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[0.875em] text-slate-900"
        >
          {token.slice(1, -1)}
        </code>,
      );
    }

    lastIndex = match.index + token.length;
    idx += 1;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }

  return tokens;
}

export function MarkdownText({ content }: MarkdownTextProps) {
  const blocks = content.split(/\n{2,}/);

  return (
    <div className="space-y-2.5 leading-relaxed">
      {blocks.map((block, blockIdx) => {
        const lines = block
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);

        if (lines.length === 0) {
          return null;
        }

        if (lines.length === 1 && /^#{1,3}\s+/.test(lines[0])) {
          const headingText = lines[0].replace(/^#{1,3}\s+/, "");
          return (
            <h4
              key={`heading-${blockIdx}`}
              className="pt-1 text-sm font-bold text-indigo-950"
            >
              {renderInline(headingText, `h-${blockIdx}`)}
            </h4>
          );
        }

        const isBulletList = lines.every((line) => /^[-*]\s+/.test(line));
        if (isBulletList) {
          return (
            <ul key={`block-${blockIdx}`} className="list-disc space-y-1 pl-5">
              {lines.map((line, lineIdx) => (
                <li key={`li-${blockIdx}-${lineIdx}`}>
                  {renderInline(line.replace(/^[-*]\s+/, ""), `li-${blockIdx}-${lineIdx}`)}
                </li>
              ))}
            </ul>
          );
        }

        const isOrderedList = lines.every((line) => /^\d+\.\s+/.test(line));
        if (isOrderedList) {
          return (
            <ol key={`block-${blockIdx}`} className="list-decimal space-y-1 pl-5">
              {lines.map((line, lineIdx) => (
                <li key={`ol-${blockIdx}-${lineIdx}`}>
                  {renderInline(line.replace(/^\d+\.\s+/, ""), `ol-${blockIdx}-${lineIdx}`)}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={`block-${blockIdx}`}>
            {lines.map((line, lineIdx) => (
              <React.Fragment key={`p-${blockIdx}-${lineIdx}`}>
                {lineIdx > 0 && <br />}
                {renderInline(
                  line.replace(/^#{1,3}\s+/, ""),
                  `p-${blockIdx}-${lineIdx}`,
                )}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
