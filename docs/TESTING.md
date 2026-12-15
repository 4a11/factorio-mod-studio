# Testing changes

Run these commands at the repository root with the [development tools](DEVELOPMENT.md).
Choose a focused check while iterating, then run both suites before submitting code.

| Change | Focused check |
| --- | --- |
| Validation rules | `dotnet test --filter FullyQualifiedName~ModValidatorTests` |
| CLI output | `dotnet test --filter FullyQualifiedName~CliTests` |
| HTTP behaviour | `dotnet test --filter FullyQualifiedName~UiServerTests` |
| File operations and links | `dotnet test --filter FullyQualifiedName~FilesApi` |
| Files view logic | `node --test tests/js/files-logic.test.mjs` |
| Translations | `node --test tests/js/i18n.test.mjs` |

## Write a regression test

- **Core** — start with the smallest valid temporary mod. Follow the fixture setup in
  [ModValidatorTests](../tests/FactorioModStudio.Tests/ModValidatorTests.cs).
  Change one input, assert the stable rule code and location, then check a valid case.
  Use [hello-mod](../examples/hello-mod) as a reference. Keep fixtures isolated from the checkout.
- **Processes** — use [FakeFactorio](../tests/FactorioModStudio.Tests/FakeFactorio.cs)
  as in [SmokeTestTests](../tests/FactorioModStudio.Tests/SmokeTestTests.cs).
  Simulate success and failure and check the arguments and reported result. Avoid real saves,
  account files, network downloads and installed mods in ordinary tests.
- **HTTP** — follow [UiServerTests](../tests/FactorioModStudio.Tests/UiServerTests.cs).
  Use a temporary workspace and port 0. Verify status, JSON shape and filesystem effects.
  For writes, include a rejected request and check that original bytes survive.
- **Browser** — import pure logic from `wwwroot` in a `.test.mjs` file with `node:test` and
  `node:assert/strict`. For DOM changes also try the workflow manually, including keyboard
  focus, live refresh with an unsaved edit and an error state. Record what you tried in the PR.

## Before opening a PR

```sh
dotnet test -c Release
node --test tests/js/*.test.mjs
git diff --check
```

[CI](../.github/workflows/ci.yml) runs both suites on Ubuntu and Windows. If only one system
fails, look for case sensitivity, path separators, line endings and open file handles.

For template, runtime or launch changes, describe any real-game checks and the Factorio version
in the PR. The separate [Game workflow](../.github/workflows/game.yml) runs headless smoke tests
on pushes to main or manual dispatch. It downloads the game server. It is separate from PR checks.
