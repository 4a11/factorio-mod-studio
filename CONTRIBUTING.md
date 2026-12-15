# Contributing to Factorio Mod Studio

Thanks for taking the time to help. Bug reports, ideas, translations and code are all welcome.

## Reporting a bug or asking for a feature

* Search the [existing issues](https://github.com/4a11/factorio-mod-studio/issues) first; adding details to an open one helps more than a duplicate.
* Use the **Bug report** or **Feature request** form when you open a new issue.
* For a bug, the most useful things are: the `fmstudio` version (`fmstudio --version`), your OS, the Factorio version, the exact command or
  the tab you were in, and what happened compared with what you expected. A small mod that shows the problem is gold.
* Questions and open-ended ideas fit better in [Discussions](https://github.com/4a11/factorio-mod-studio/discussions).
* A security problem is **not** a public issue: see [SECURITY.md](SECURITY.md).

## What gets built

Factorio Mod Studio is a tool its author uses for his own modding, shared in case it helps someone else.
It is not trying to be a general-purpose editor or a replacement for VS Code and FMTK.

* **A feature needs a real use first.** It is added when it solved an actual problem while making an actual mod,
  not because it might be useful to modders in general.
* **Sit next to the code, don't replace it.** Inspecting, checking, running and packaging are in scope. Hiding Lua behind
  visual editors or generators is not: those limit what a mod can do.
* **Small and separate beats big and integrated.** Prefer a small piece that works from the CLI or an editor over another tab in the studio.

A feature request is most convincing when it describes the mod you were making and what got in your way.

## Your first pull request

1. Pick a [good first issue](https://github.com/4a11/factorio-mod-studio/labels/good%20first%20issue).
   Check the [board](https://github.com/users/4a11/projects/2) and comments for work already in progress.
   Comment with your plan. For a test report, posting the results on the issue may be enough.
2. Read [AGENTS.md](AGENTS.md) and [the architecture guide](ARCHITECTURE.md).
   Follow [development setup](docs/DEVELOPMENT.md) for .NET 10 and Node.js 22 or use the Dev Container.
3. [Fork the repository](https://github.com/4a11/factorio-mod-studio/fork).
   Replace YOUR-USERNAME below with your GitHub login. Pick a short branch name describing the change.

```sh
git clone https://github.com/YOUR-USERNAME/factorio-mod-studio.git
cd factorio-mod-studio
git remote add upstream https://github.com/4a11/factorio-mod-studio.git
git fetch upstream
git switch -c docs/example-guide upstream/main
dotnet build
dotnet run --project src/FactorioModStudio.Cli -- validate examples/hello-mod
```

4. Make a focused change. Follow the [testing guide](docs/TESTING.md) and the checklist below.
   Review the diff, stage only the intended files and push to your fork. For example, for a new guide:

```sh
git status --short
git add examples/hello-mod/README.md
git diff --cached --check
git diff --cached
git commit -m "Explain how to validate the example mod"
git push -u origin HEAD
```

5. Choose **Compare & pull request** on GitHub. Target `4a11/factorio-mod-studio:main`.
   Fill in the template, link the issue and explain how you tested. Use a draft for early feedback.
6. Read both CI jobs. Push follow-up commits to the same branch and reply to review comments.
   If your branch needs the latest changes, run `git fetch upstream` and `git merge upstream/main`
   on your topic branch, resolve conflicts, rerun checks and push again.

## How the code is organised

The [Development and Architecture sections of the README](README.md#development) describe the projects. The short version:

* **Behaviour goes into `FactorioModStudio.Core` first, with tests.** The CLI, the server and the desktop app only translate.
* The shape of the `--json` output and of the `/api` responses is the public contract; changing it is a breaking change and needs a note in the changelog.
* The web UI is plain HTML/CSS/JS ES modules with no build step. A new module has to be added to `StaticScripts` in `UiServer.cs`.
* Tests never start the real game: Factorio is replaced by a fake process runner (`tests/FactorioModStudio.Tests/FakeFactorio.cs`).

## Making a pull request

1. For anything bigger than a small fix, open an issue or a discussion first so we can agree on the approach.
2. Keep a pull request to one topic. Small pull requests get reviewed sooner.
3. Add or update tests for what you change; `dotnet test` and the Node tests must pass (CI runs them on Linux and Windows).
4. Add a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) for anything a user would notice.
5. If you change the introduction of the English README (what it does, roadmap, why, quick start), update the translated READMEs too
   or say in the pull request that they need it.
6. Write commit messages that say what changes for the user, in plain words.

By contributing you agree that your work is released under the project's [MIT License](LICENSE).

## Translations

The interface is translated into several languages and corrections are very welcome. How to fix a translation or add a language is
described in [Translating the interface](README.md#translating-the-interface).

## Code of conduct

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
