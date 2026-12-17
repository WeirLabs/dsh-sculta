import { type Budget, fail, type Site } from "./limits.js";

type Token = Site & { readonly text: string };
export const identifier = /^[a-zA-Z_]\w*$/;

export function tokenize(code: string, step: number, budget: Budget): readonly Token[] {
  const pattern =
    /[ \t\r]+|#[^\n]*|\n|[a-zA-Z_]\w*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|"[^"\n]*"|'[^'\n]*'|\/\/|[|()[\],;=+*/%-]/y;
  const tokens: Token[] = [];
  let line = 1;
  let nesting = 0;
  while (pattern.lastIndex < code.length) {
    const text = pattern.exec(code)?.[0] ?? fail({ step, line }, "invalid token");
    if (text === "\n") {
      if (nesting === 0 && tokens.at(-1)?.text !== "\n" && tokens.at(-1)?.text !== "|") {
        tokens.push({ step, line, text });
      }
      line++;
      continue;
    }
    if (/^[#\s]/.test(text)) continue;
    if (text === "|" && tokens.at(-1)?.text === "\n") tokens.pop();
    if (text === "(" || text === "[") nesting++;
    if (text === ")" || text === "]") nesting--;
    budget.spend({ step, line });
    tokens.push({ step, line, text });
  }
  return tokens;
}
