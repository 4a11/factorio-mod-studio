## What this changes

<!-- What a user notices, and why. Link the issue if there is one: "Fixes #123". -->

## How I verified it

<!-- Commands, results, manual steps and anything skipped. For UI changes include the host and OS. -->

## Checklist

- [ ] `dotnet test -c Release` passes
- [ ] `node --test tests/js/*.test.mjs` passes (for code changes)
- [ ] Tests added or updated for the change
- [ ] A line under `## [Unreleased]` in CHANGELOG.md (if a user would notice)
- [ ] Translated READMEs updated, or noted here (if the README introduction changed)
- [ ] No change to the `--json` / `/api` shape, or it is described above as a breaking change
