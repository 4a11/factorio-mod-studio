# Factorio Mod Studio contributor guide

These rules apply to contributors and coding agents across the repository.
See [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution process and
[README.md](README.md#architecture) for the architecture overview.

## Scope the change

- For a new feature, identify the mod being built, the step that failed or took too much work,
  and how the author will know the change helped. If the use case is missing, clarify it before building.
- For changes larger than a small fix, discuss the approach in an issue or discussion first.
  Keep each PR focused on one problem. Leave unrelated refactoring, renames and formatting alone.
- Add only the requested functionality. Prefer small tools for inspecting, checking, running and
  packaging mods. Keep authors in control of their Lua. Consider a CLI command or editor integration
  before adding a tab or setting.

## Choose the owner

Projects live under `src/FactorioModStudio.*`. Dependencies point toward Core.

| Project | Owns | May reference within the solution's application projects |
| --- | --- | --- |
| Core | Mod formats, Lua analysis, validation, dependencies, packaging and game workflows | None |
| Server | Local HTTP API, access checks, sessions, jobs, change events and embedded UI | Core |
| Cli | Arguments, console output, exit codes and starting `fmstudio ui` | Core, Server |
| Desktop | Native window, web view, platform integration and host lifetime | Core, Server |

Both graphical clients use the same Server UI. Fix shared presentation in `Server/wwwroot`.
Keep window-specific changes in Desktop. The CLI calls Core in process for mod operations.
Keep console, HTTP and window types out of Core.

## Change Core safely

1. Find the existing owner and its tests. Trace callers through the CLI, API and UI, including
   records serialized directly to JSON. For a bug, reproduce it with a small regression test.
2. Implement the rule once in Core. Extend the existing module when the responsibility fits.
   Give a new module one clear responsibility, explicit inputs and a small public surface.
   Follow nearby C# conventions, including nullable annotations and the narrowest useful visibility.
3. Return structured results. Use `FmsException` for expected user-facing failures where the caller
   follows that convention. Keep recoverable validation findings in `ValidationResult` so users can
   see multiple issues in one run. Let each host translate results into its own output.
4. Preserve existing defaults, config compatibility and semantics for supported mod sources.
   Check directory and ZIP inputs where applicable. Keep read-only operations free of writes.
   Use the existing process runner and injectable services for external operations.
5. Test the rule in Core, then test each affected host boundary. Only expose new commands or routes
   when the task calls for them.

**Example — adding a validation rule.** Check [the rule list](README.md#validation-rules) and
`ModValidator.cs` for an unused `FMSxxx` code. Never repurpose an existing code. Report severity,
file and line when known. Cover a triggering mod and a valid near miss in `ModValidatorTests.cs`.
Check how the severity affects exit codes and build actions. Document the rule in the README.

## Preserve public contracts

- Treat CLI `--json` and `/api` response shapes as public. Check field names, types, enum values,
  omitted versus null fields and error responses. Preserve CLI exit codes and HTTP status semantics.
  Keep progress and human-readable text out of machine-readable stdout.
- For an intentional shape change, describe the breaking change in the PR and
  [changelog](CHANGELOG.md), show the old and new forms, and update consumers, examples and
  contract tests together. Verify serialized output even when only a Core record changed.

## Add or edit a Server module

- Follow the closest feature module, such as `FilesApi.cs` or `BuildApi.cs`. Register routes through
  the existing host. Keep HTTP parsing, access checks and response mapping here.
- Preserve loopback binding, Host and origin checks, and the per-session `X-FMS-Token` for writes.
  Use a write method for mutations. Keep credentials and session tokens out of logs and diagnostics.
- Resolve the mod through the catalog. For mod file writes, check editability and validate every
  client path, including both ends of a move, with `UiServer.ResolveInside` and `IsWritablePath`.
  Treat installed mods, archives and game data as read-only in the mod editor.
- Preserve size limits, link protections and ETag checks where applicable. Test rejected requests
  as well as successful ones. Verify that a stale edit or invalid destination leaves files intact.

## Add or edit a web module

- Use plain HTML, CSS and JavaScript ES modules in `src/FactorioModStudio.Server/wwwroot`.
  Keep the UI build-free. Wire views into the existing routing in `app.js` or their owning view.
- Keep DOM and event handling in the view. Extract independently testable browser logic into
  `*-logic.js` when useful, as in `files-view.js` and `files-logic.js`. Core remains authoritative
  for mod rules and the server enforces permissions.
- Register each new script in `StaticScripts` in `UiServer.cs`. Embedding a resource alone does
  not expose its URL. Rebuild the host and verify imports through the running UI.
- Render untrusted mod content with `textContent` or safe DOM APIs. Preserve focus, selection and
  unsaved edits across live updates. Check keyboard navigation and [accessibility](ACCESSIBILITY.md).
- Use `t()` for interface text. Update all `wwwroot/i18n/*.json` dictionaries, preserving placeholders
  and language-specific plurals. Keep mod content and diagnostic codes intact. For a new language,
  follow [the translation guide](README.md#translating-the-interface).

## Verify and submit

Run the relevant tests while iterating. Before submitting code, run the checks from
[CI](.github/workflows/ci.yml) at the repository root with .NET 10 and Node.js 22.

```sh
dotnet test -c Release
node --test tests/js/*.test.mjs
```

- Add C# tests under `tests/FactorioModStudio.Tests` and browser logic tests under `tests/js`.
  Use temporary workspaces and fakes such as `FakeFactorio.cs` for ordinary tests. Keep real-game
  integration runs separate. Never depend on a contributor's saves, credentials or installed mods.
- CI runs on Linux and Windows. Check path separators, case sensitivity and file locks when relevant.
  For UI changes, exercise the affected flow and its error state in the browser or desktop host.
- Add user-visible changes under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md). Update affected
  documentation. If the English README introduction changes, update translations or flag them in the PR.
- Follow the [PR checklist](.github/pull_request_template.md). Describe the user impact, tests run,
  any skipped checks and remaining compatibility risks. Preserve unrelated work in the checkout.
