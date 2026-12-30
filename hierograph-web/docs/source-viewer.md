# Design: the source viewer on the explorer screen

The explorer's upper pane shows the source of the type selected in the
hierarchy tree, read-only (#87). It gets **syntax highlighting**, and the
**referenced types in the code become links**: a click on one opens its
source, so the code can be followed along its dependencies, file by file.

Status: implemented. The sections under "Later" are not part of it.

**Nothing in the code is marked for now**: no line is highlighted as the one
that causes a dependency. The references are still placed on their lines
(`sourceMarks.ts`), but only to know which names on a line are links.

## Why

- The source is where a dependency becomes concrete: which line, which call.
  Reading it is easier with the code coloured as in an IDE.
- Following a dependency means opening the other file. The server already
  sends, per reference, its line, the target type and the target's node
  (`Node.sourceCode.references`): a link needs no new server data.
- The tree and the source pane follow one selection: opening a file through a
  link selects its type in the tree, so the tree shows where it is, and Back
  goes to the file before.

## What exists

- The server's `Node.sourceCode` (`SourceCodeProvider`): a workspace type's
  file (path, language, text, at most 2 MiB) and the references of the types
  compiled from it, each with its line (`null` for a declaration), whether the
  line is exact, its kind, and the target type with its node.
- `sourceMarks.ts` (from the branch `87-source-view`): places each reference
  on a line, its own where the class file records it exactly, otherwise the
  nearest line above that names the target, or for a declaration every line
  that names it.

## Highlighting: Shiki

[Shiki](https://shiki.style) (MIT, 4.8) colours code with the TextMate
grammars VS Code uses: Java, Kotlin, Groovy and Scala come out as in the IDE.
It returns the colours as data, not as a finished editor, so the pane keeps
its own rendering of lines and numbers.

- **The fine-grained core, no bundle**: `createHighlighterCore` from
  `shiki/core` with only the four grammars (`@shikijs/langs/java`, `kotlin`,
  `groovy`, `scala`), and the JavaScript regex engine
  (`shiki/engine/javascript`) instead of the Oniguruma WebAssembly. Nothing
  else of Shiki's 200+ grammars and 60+ themes is bundled.
- **Loaded on demand**: the highlighter is created once, with a dynamic
  `import()` on the first source shown; the screen doesn't wait for it. Until
  it is there, and for `text` files, the lines are shown plain.
- **Tokens, rendered by the pane**: `codeToTokens(text, { lang, theme })`
  gives each line as tokens `{ content, color }`. `SourceLine` renders a
  line's tokens as spans in their colours, beside its number.
- **The design system's colours**: a theme from `createCssVariablesTheme`
  colours every token with a CSS variable (`var(--hg-code-token-keyword)`,
  `…-string-expression`, `…-function`, `…-comment`, `…-constant`, …). They
  are new tokens in `index.css` (the app has a light theme only): no Shiki
  theme's own colours, no ad-hoc colours.
- **Per file, memoised**: the tokens are computed once per file and kept in
  a query of their own (a large file is tokenised once, not on every render).
  A file over 10,000 lines is shown plain.

The cost, as built (Shiki 4.8.3): separate chunks, loaded with the first
source shown, none of them in the app's main bundle: the core 126 KB (40 KB
gzipped), the regex engine 69 KB (24 KB), the grammars 9–29 KB each (2–4 KB);
about 280 KB, 78 KB gzipped, in all.

## Navigation: the referenced types as links

On the line of a reference, the type it names becomes a link:

- **Where**: in the line a reference is placed on, every occurrence of its
  target's simple name as a whole word (`GraphStore`, not `GraphStoreTest`;
  `$`-nested types by their last part) in code, not in a comment or a string.
  The tokens don't follow words (`GraphStore()` is one token), so a token is
  split at the name: a link is a range of characters in the line, the
  tokens' colours inside it kept.
- **Which**: a reference whose target has a node in the graph and is a type
  of the workspace (its node's kind is a `java.*` type). A library type
  (`java.lang.String`, `external.type`) has no source here: it stays plain
  text. No link is on an `import` or `package` line.
- **What a click does**: selects the target in the hierarchy tree, a history
  step (`Open source of GraphStore`). The tree opens down to it, the pane shows
  its source from the top. Back, and Undo in the header, go to the file
  before.
- **A real link**: an anchor with the explorer's URL for that selection, so ⌘
  or Ctrl-click and the middle button open the file in a new tab, as links do.
- **Its look**: the token's colour, underlined on hover, the pointer; its
  tooltip names the type in full.
- **Several references, one name**: a name that two references of the line
  share (a call and an instantiation of `GraphStore`) is one link: they have
  one target.

## Params

None new. The selection is the tree's (`selected_ids`); the pane follows it.

## Code

| Where                           | What                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| `src/explorer/highlighter.ts`   | creates the Shiki highlighter once (dynamic import), tokenises a file               |
| `src/explorer/sourceLinks.ts`   | the links of a line: character ranges and their targets, from its references (pure) |
| `src/explorer/SourceView.tsx`   | renders a line's tokens and links; a link selects its target                        |
| `src/explorer/sourceQueries.ts` | also asks for the target's `type`, to tell workspace types from library types       |
| `src/index.css`                 | the `--hg-code-*` tokens                                                            |
| `docs/design-system.md`         | the code tokens                                                                     |

## Tests

- `sourceLinks.test.ts`: names as whole words, `$`-nested types, comments and
  strings left out, a token split at a name, library types left out, one link
  for two references of one target.
- `SourceView.browsertest.tsx`, with the recorded `SourceCode` fixture of
  `OrderController` and `OrderService` (`pnpm fixtures:record`): the lines are
  coloured and nothing is marked; no link on an import line; the link to
  `OrderService` selects it, the tree opens down to it and the pane shows its
  source; Back returns.
- The browser tests load the real highlighter, as the app does; it isn't
  mocked.

## Later

- **Marking the lines** that cause a dependency (`sourceMarks.ts` places them
  already), and stepping between them.
- **To a member**: a link to a method or field lands on its declaration's
  line. The server records lines only for the code that makes a reference,
  not for declarations; it would have to send them.
- **Search in the file**, folding, a minimap: an editor (CodeMirror 6,
  read-only) would bring them; the marks would move to its decorations.
- **Links on unmarked lines**: a type named in an import or a comment.
- **The references of a selected dependency**: the dependency list opens the
  source with that dependency's lines marked, as the branch
  `87-source-view` did on the start screen.
