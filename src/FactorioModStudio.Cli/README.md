# Factorio Mod Studio CLI

`fmstudio` is a .NET tool for Factorio mod authors. Validate a mod, build its release ZIP and load that same ZIP in Factorio. Use the commands locally or in GitHub Actions.

## Install

Install the [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0), then run

```sh
dotnet tool install --global FactorioModStudio.Cli
fmstudio --version
```

For an existing installation, run `dotnet tool update --global FactorioModStudio.Cli`.

## Try it with a new mod

This example targets Factorio 2.1. Change `--factorio-version` to match the game you will use for testing. If you already have a mod, start in the directory containing its `info.json` and skip the first two commands.

```sh
fmstudio new copper-box --template item-recipe --factorio-version 2.1 --author "Ada"
cd mods/copper-box
fmstudio validate
fmstudio pack
```

The sample produces `dist/copper-box_0.1.0.zip`. Creating, validating and packing a mod work without Factorio installed.

## Test the release archive

With a compatible Factorio installation, run

```sh
fmstudio smoke --pack --ticks 600 --json
```

This builds a fresh ZIP and runs it in an isolated profile. The JSON report includes the archive name and SHA-256. Use `--factorio <path>` to select the game executable. A smoke test catches loading and simulation errors. Check gameplay separately.

## Prepare a release

```sh
fmstudio bump patch --notes "Fixed the copper box icon." --category Bugfixes --dry-run
```

Review the version and changelog entry, then rerun without `--dry-run` to apply them. Run `fmstudio init --ci` from your repository root to generate a GitHub Actions workflow that validates the mod, tests a ZIP and saves it as an artifact. If the mod is in a subdirectory, set `modPath` in `fmstudio.json`.

## Open the editor

Run `fmstudio ui` for the local browser editor. In **Build**, select a profile, compare runs or review a tested ZIP before publishing with your own Mod Portal API key.

For the standalone desktop app, download a [GitHub release](https://github.com/4a11/factorio-mod-studio/releases/latest).

[Command reference](https://github.com/4a11/factorio-mod-studio#commands) · [CI setup](https://github.com/4a11/factorio-mod-studio#ci-example) · [Report an issue](https://github.com/4a11/factorio-mod-studio/issues)
