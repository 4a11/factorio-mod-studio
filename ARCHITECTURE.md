# Factorio Mod Studio architecture

Start with the symptom. A wrong validation result belongs in Core. A correct finding shown
against the wrong file belongs in the client or its mapping. Compare CLI JSON with the
browser network response before changing a rule.

```mermaid
flowchart TD
    D[Desktop window] -->|hosts| S[Server]
    C[CLI] -->|ui command| S
    D -->|web view| W[Embedded web UI]
    B[Browser] --> W
    W -->|HTTP| S
    S -->|change events| W
    C -->|commands| K[Core]
    S --> K
    K --> F[Mod files and profiles]
    K --> P[Process runner]
```

## From startup to shutdown

- [CLI](src/FactorioModStudio.Cli) parses arguments, calls Core and maps results to console
  output and exit codes. The `ui` command starts the local server.
- [Desktop](src/FactorioModStudio.Desktop) opens a native window and loads the same UI
  in a web view. Keep OS integration here. Both hosts own the lifetime of their server.
- [UiServer](src/FactorioModStudio.Server/UiServer.cs) binds to loopback, registers routes
  and serves embedded resources. Disposing `RunningUi` releases the workspace watcher,
  stops build jobs and shuts down the web app.
- [Core](src/FactorioModStudio.Core) contains the mod rules. It has no project reference
  to a host. External processes go through [ProcessRunner](src/FactorioModStudio.Core/ProcessRunner.cs).

## Follow a file edit

1. [app.js](src/FactorioModStudio.Server/wwwroot/app.js) coordinates navigation.
   The Files view owns the tree. [editor-tabs.js](src/FactorioModStudio.Server/wwwroot/editor-tabs.js)
   tracks open buffers. Test pure filtering and naming in `files-logic.js`.
2. The client sends the mod identity and relative path to Server. Server checks the session
   token and origin for mutations, resolves the mod and validates the path and write access.
   File management routes live in [FilesApi](src/FactorioModStudio.Server/FilesApi.cs).
3. Text saves use ETags to detect stale edits. Keep the local buffer when a save conflicts.
   Never silently retry with an unconditional overwrite.
4. Workspace changes reach clients through server-sent events. Refresh affected data without
   discarding unsaved edits. A new JS module must also be listed in `UiServer.StaticScripts`.

## Worked example — a new validation finding

Suppose a mod contains an invalid metadata value. First check whether
[an existing rule](README.md#validation-rules) already covers it.

1. In [ModValidatorTests](tests/FactorioModStudio.Tests/ModValidatorTests.cs), create
   a minimal valid mod in a temporary directory. Change only that value in a second case.
2. In [ModValidator](src/FactorioModStudio.Core/ModValidator.cs), add the check beside
   related checks. Skip dependent checks if parsing failed. Emit a `ValidationIssue` with
   a stable unused code, severity, actionable message and location when known.
3. Assert the new code on the invalid case and its absence on the valid case. Check that
   unrelated findings survive. Errors fail validation. Warnings and info alone do not.
4. Follow the result into CLI reporting and the Problems view. Test affected mappings,
   including JSON field names, before extending a public record. Document the rule.

For expected failures that prevent an operation, follow the existing `FmsException`
handling in the caller. Translate failures at the host boundary. Keep stack traces,
secrets and machine-specific paths out of public examples.

See [contributor rules](AGENTS.md), [development](docs/DEVELOPMENT.md) and [tests](docs/TESTING.md).
