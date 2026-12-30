import type { HighlighterCore } from "shiki/core";

// The source pane's syntax highlighting (docs/source-viewer.md): Shiki's
// core with the four JVM grammars and its JavaScript regex engine, loaded on
// the first source shown. Its css-variables theme colours each token with a
// `--hg-code-*` token of `index.css`.

// A token of a line: its text, and its colour (a CSS `var(…)`).
export type CodeToken = { content: string; color: string | undefined };

const THEME = "hierograph";

// The languages the server names (`SourceCode.language`) that are coloured;
// `text` and anything else is shown plain.
const LANGUAGES = ["java", "kotlin", "groovy", "scala"] as const;

type Language = (typeof LANGUAGES)[number];

// A file longer than this is shown plain: tokenising it would hold the page.
export const MAX_HIGHLIGHTED_LINES = 10_000;

let highlighter: Promise<HighlighterCore> | undefined;

function loadHighlighter(): Promise<HighlighterCore> {
  highlighter ??= (async () => {
    const [core, engine, java, kotlin, groovy, scala] = await Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
      import("@shikijs/langs/java"),
      import("@shikijs/langs/kotlin"),
      import("@shikijs/langs/groovy"),
      import("@shikijs/langs/scala"),
    ]);
    return core.createHighlighterCore({
      themes: [
        core.createCssVariablesTheme({
          name: THEME,
          variablePrefix: "--hg-code-",
          variableDefaults: {},
        }),
      ],
      langs: [java.default, kotlin.default, groovy.default, scala.default],
      engine: engine.createJavaScriptRegexEngine(),
    });
  })();
  return highlighter;
}

function isLanguage(language: string): language is Language {
  return (LANGUAGES as readonly string[]).includes(language);
}

// The tokens of a file's lines, line by line; `null` for a file shown plain
// (its language isn't coloured, or it is too long).
export async function tokenize(
  lines: readonly string[],
  language: string,
): Promise<CodeToken[][] | null> {
  if (!isLanguage(language) || lines.length > MAX_HIGHLIGHTED_LINES) {
    return null;
  }
  const loaded = await loadHighlighter();
  const { tokens } = loaded.codeToTokens(lines.join("\n"), {
    lang: language,
    theme: THEME,
  });
  return tokens.map((line) =>
    line.map((token) => ({ content: token.content, color: token.color })),
  );
}
