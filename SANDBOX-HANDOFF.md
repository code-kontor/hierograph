# Sandbox handoff: building, testing and running Hierograph in a Linux sandbox

How to work on this repository inside a Docker sandbox (`sbx`) on a Mac, where the repository folder is
shared directly with the host ("direct mode"). General build instructions are in [BUILD.md](BUILD.md);
this file covers only what is different in the sandbox.

Checked on 2026-12-31 with branch `0.5.0` at `abbf1e26`, on Linux arm64 (Debian trixie).

## Quick start in a sandbox that is already set up

```bash
hierograph-web-mounts          # after every sandbox restart, BEFORE any web or full Maven build
mvn -B install -DskipTests     # build everything
java -jar hierograph-server/io.hierograph.server/target/io.hierograph.server-0.5.0-SNAPSHOT-exec.jar \
  '--spring.graphql.schema.locations=classpath*:graphql/**/'     # why the option: see "Known problems"
```

- Web UI: `http://localhost:8765/ui/`, MCP: `http://localhost:8765/mcp`, both inside the sandbox only.
- Vite dev server: `cd hierograph-web && pnpm dev` (port 3080, `/ui/`), with the server above running.

## The rule that protects the Mac's files

`hierograph-web/node_modules` and `hierograph-web/target` hold platform-specific binaries (Node, Rolldown,
Lightning CSS and others). The folder is shared, so a `pnpm install` or Maven build in the sandbox would replace
the Mac's binaries with Linux ones. `hierograph-web-mounts` mounts sandbox-local folders over both.

- The mounts don't survive a sandbox restart. Run the script again; it skips what is already mounted.
- Check: `grep hierograph-web /proc/self/mountinfo` shows two lines.
- The other modules' `target` folders ARE shared with the Mac. Their classes are platform-independent, but a
  build in the sandbox replaces the Mac's, including the server jar.
- Never rebuild the server jar while a server runs from it: stop the server first.

## Setting up a new sandbox

Run everything from the repository root. The sandbox image has neither Java, Maven nor Node.

1. Java 21+ and Maven 3.9+ (used here: OpenJDK 21.0.13.1, Maven 3.10.3), and Node and pnpm, in the versions pinned in `hierograph-parent/pom.xml` (`node.version`, `pnpm.version`):

   ```bash
   sudo apt-get update && sudo apt-get install -y default-jdk-headless maven mount file
   V=v26.15.0; A=linux-arm64; D=$(mktemp -d)
   curl -fsSL -o "$D/node-$V-$A.tar.gz" "https://nodejs.org/dist/$V/node-$V-$A.tar.gz"
   curl -fsSL "https://nodejs.org/dist/$V/SHASUMS256.txt" | grep "node-$V-$A.tar.gz" | (cd "$D" && sha256sum -c) &&
     sudo mkdir -p "/opt/node-$V" &&
     sudo tar -xzf "$D/node-$V-$A.tar.gz" -C "/opt/node-$V" --strip-components=1
   for b in node npm npx; do sudo ln -sfn "/opt/node-$V/bin/$b" "/usr/local/bin/$b"; done
   sudo env "PATH=$PATH" npm install -g --prefix /usr/local pnpm@12.29.0
   # Without this, pnpm puts its store into the repository root (.pnpm-store/).
   pnpm config set --global store-dir "$HOME/.local/share/pnpm/store"
   ```

2. The mount script, with the repository's path written into it:

   ```bash
   sudo tee /usr/local/bin/hierograph-web-mounts >/dev/null <<EOF
   #!/bin/sh
   set -e
   web=$(git rev-parse --show-toplevel)/hierograph-web
   for d in node_modules target; do
     local_dir=$HOME/.hierograph-web-linux/\$d
     mkdir -p "\$local_dir" "\$web/\$d"
     if grep -q " \$web/\$d " /proc/self/mountinfo; then echo "\$d: already mounted"
     else sudo mount --bind "\$local_dir" "\$web/\$d"; echo "\$d: mounted"; fi
   done
   EOF
   sudo chmod +x /usr/local/bin/hierograph-web-mounts
   hierograph-web-mounts
   ```

3. Web packages, Chromium and its system libraries:

   ```bash
   cd hierograph-web
   pnpm install --frozen-lockfile
   sudo env "PATH=$PATH" DEBIAN_FRONTEND=noninteractive node_modules/.bin/playwright install-deps chromium
   pnpm exec playwright install chromium
   ```

`osv-scanner` is not installed; only the optional CVE check (`-Pcve`) needs it.

## Tests

| What | Command | Result on 2026-12-31 |
|---|---|---|
| Backend build and unit tests | `mvn -B install -pl '!hierograph-web'` | pass (about 1 min) |
| Web checks | in `hierograph-web`: `pnpm check:lint`, `check:prettier`, `check:ts`, `check:architecture` | pass |
| Web unit tests | `pnpm exec vitest run --project unit` | 176 of 176 |
| Web browser tests | `pnpm exec vitest run --project browser` (`--shard=1/3` and so on to split it) | 233 of 234, see below |
| Gradle plugin | in `hierograph-build-support/hierograph-gradle-plugin`: `./gradlew build` | pass (about 3 min) |
| Integration tests | `mvn -B -Pitest clean verify -pl hierograph-itest/io.hierograph.itest.tests` | blocked, see below |

- `pnpm check` rewrites files (`prettier --write`, `eslint --fix`); the `check:*` scripts only check.
- Run the integration tests without `-am`: with `-am` and `-Dhierograph.web.skip`, Maven repackages the server jar
  without the web UI.
- Keep the `clean`: a compiled `HGNodeDescendantsIT` left from before the rename broke the test discovery.

## Known problems (open)

1. **GraphQL can silently be off.** In the jar built in the sandbox, `graphql-java` comes before
   `io.hierograph.server.graphql` on the classpath. Both have a `graphql/` folder, and Spring's default location
   `classpath:graphql/**/` looks only into the first, so it finds no schema: `/graphql` answers 404 and the UI gets no
   data. The jar built on 2026-12-30 logged the GraphQL endpoint normally; why the order differs is not known.
   - Workaround: the startup option in the quick start (checked: `/graphql` answers 200).
   - Proposed fix, not made: `spring.graphql.schema.locations=classpath*:graphql/**/` in the server's
     `application.properties`.
   - Check: `curl -X POST -H 'content-type: application/json' -d '{"query":"{__typename}"}' localhost:8765/graphql`
2. **One browser test fails every time in the sandbox:** `DependencyList.browsertest.tsx`, "clears the filters with the
   selection on Esc". It presses Esc before the hierarchy tree (`TreeArcs.tsx`) listens for it; with a 0.7 s wait
   before the key press it passed 3 of 3 runs. Not fixed. Until then a full `mvn install` with tests stops at
   `hierograph-web`.
3. **The integration tests need `repo1.maven.org`.** `SpringFixture` downloads Spring jars from there directly, and the
   sandbox firewall answers 403 "Approval required". They have not passed in the sandbox yet.

## Network and ports

- **Blocked host:** the 403 response's body says why. For "Approval required", on the Mac:
  `sbx policy approval ls`, then `sbx policy approval respond <approval-id> --option <option-id>`.
- **Opening the UI on the Mac:** by default the server listens on the sandbox's loopback interface only, which port
  publishing can't reach. Stop it and start it on all interfaces:

  ```bash
  java -jar hierograph-server/io.hierograph.server/target/io.hierograph.server-0.5.0-SNAPSHOT-exec.jar \
    --server.address=0.0.0.0 '--spring.graphql.schema.locations=classpath*:graphql/**/'
  ```

  Then publish the port on the Mac (the sandbox's name is in `$SANDBOX_NAME`) and open `http://localhost:8765/ui/`:

  ```bash
  sbx port publish <sandbox-name> 127.0.0.1:8765:8765
  sbx port unpublish <sandbox-name> 127.0.0.1:8765:8765    # to undo it
  ```

  Keep the `127.0.0.1:`: the server serves the code base without authentication, and this keeps it reachable from the
  Mac only. If a Hierograph server already uses 8765 on the Mac, publish another port, such as `127.0.0.1:9000:8765`.
  Checked in the sandbox: the UI and GraphQL answer on its network address. The `sbx` step runs on the Mac and hasn't
  been checked.

## Git

The sandbox has no git identity: commits are made as `agent` unless you set `user.name` and `user.email`, or pass the
author and committer for the commit.
