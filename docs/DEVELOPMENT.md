# Run the studio from source

Start from your [fork](../CONTRIBUTING.md#your-first-pull-request). Run commands at the
solution root. For ordinary builds, validation and tests you can leave Factorio uninstalled.

## Choose a setup

- **Local** — Git, the [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0)
  and Node.js 22 (matching CI). Check `dotnet --list-sdks` and `node --version`.
  The embedded UI uses native JavaScript modules. Only the separate [website](../website)
  needs npm packages.
- **Dev Container** — open the checkout in VS Code with Docker and the Dev Containers
  extension, then choose **Dev Containers: Reopen in Container**. The container restores
  the solution and forwards port 5757. Use it for CLI, browser and test work. Run the
  native desktop window on a machine with a graphical session and system web view.

## Check the checkout

```sh
dotnet build
dotnet run --project src/FactorioModStudio.Cli -- validate examples/hello-mod
```

Validation should exit with code 0. Make a separate copy of the example before experimenting
with writes. See [testing](TESTING.md) for targeted checks.

## Run and debug

| Goal | Command or entry point |
| --- | --- |
| Inspect CLI arguments | `dotnet run --project src/FactorioModStudio.Cli -- --help` |
| Start Server in the browser host | `dotnet run --project src/FactorioModStudio.Cli -- ui` |
| Start Desktop | `dotnet run --project src/FactorioModStudio.Desktop` |

Open the local address printed by the CLI. Keep the port private. For API work, run the
CLI project in your debugger with argument `ui`, inspect the request in the browser Network
panel, then break in the matching Server handler. For validation, pass `validate examples/hello-mod`
and break in `ModValidator`. For window startup, select Desktop and break in `MainWindow`.

## Troubleshooting

- **NU1301 mentioning a missing local package folder** — inspect `dotnet nuget list source`.
  Use `dotnet restore --configfile PATH` with a separate NuGet config listing only nuget.org,
  then `dotnet build --no-restore` and `dotnet test -c Release --no-restore`.
- **Locked output on Windows** — stop the running host with Ctrl+C or close Desktop.
  For parallel testing, set `$env:FMS_REPO_ROOT = (Get-Location).Path` in PowerShell
  and run `dotnet test --artifacts-path "$env:TEMP/fms-test-build"`.
- **Missing script or stale UI** — check filename casing and the `StaticScripts` allowlist,
  rebuild and restart the host, then reload. Browser assets are embedded at build time.
- **Desktop fails to display** — try the browser host with the same mod. Include OS, web view
  version and whether both hosts reproduce the issue in your report.
