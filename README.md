<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="hierograph-logo-dark.svg"/>
    <img src="hierograph-logo-light.svg" alt="Hierograph" width="600"/>
  </picture>
</p>

---

**Hierograph makes the architecture of a JVM codebase visible, to you and to your AI
agent.**

- **One model:** your Java or Kotlin project as a hierarchy of modules, packages, types
  and members.
- **Every dependency, at any level:** from a single method call up to module against
  module.
- **Cycles and layers:** where the parts depend on each other in circles, and how they
  stack.
- **Your own grouping:** look at the system by layer, bounded context or team.
- **Restructuring before you touch the code:** move packages virtually and see what would
  change.
- **Always current:** the model follows your build as you work.

One server offers this model two ways:

- **For your agent:** an [MCP](https://modelcontextprotocol.io) server that any
  MCP-capable agent can use.
- **For you:** a web UI to explore the dependencies yourself. Your agent can hand you a
  link into it when a picture says more than text.

Hierograph is for engineers who work on large, long-lived JVM systems built with Maven or
Gradle.

## Documentation

Everything about using Hierograph is on **[hierograph.io](https://hierograph.io)**: how to
set it up, the concepts, guides, the web UI, and the reference for the MCP tools, the
views and the build plugins.

The site's sources live in
[code-kontor/hierograph-site](https://github.com/code-kontor/hierograph-site). Report a
problem with the documentation there.

## Contributing

How commits are written and features are named: [CONTRIBUTING.md](CONTRIBUTING.md). How
to build: [BUILD.md](BUILD.md).

## License

Hierograph is open source under the [Apache License, Version 2.0](LICENSE). Copyright
2026 Gerd Wuetherich.
