# hello-mod in five minutes

`hello-mod` is the smallest mod that passes every check in this repository. It is safe to
run, easy to copy and needs no Factorio installation to validate: the checks read the files
statically.

## The files

```text
examples/hello-mod/
  info.json                    # who the mod is and what it needs
  data.lua                     # prototypes, loaded when the game starts
  control.lua                  # runtime events, loaded when a save starts
  locale/en/hello-mod.cfg      # English names for the prototypes
  changelog.txt                # versions, required by the mod portal
  thumbnail.png                # 144x144, required by the mod portal
  graphics/icons/hello-item.png
```

**`info.json`** identifies the mod. `name` must match the folder name and is also the
`__hello-mod__` prefix used inside Lua paths. `version` must have a matching entry in
`changelog.txt`. `factorio_version` says which game line the mod targets, and
`dependencies` lists `base >= 2.0.0`, so the mod only loads with a compatible base game.

**`data.lua`** runs in the prototype stage, before a save exists. Here it adds one item
type, `hello-item`. The icon points at `__hello-mod__/graphics/icons/hello-item.png`;
`__hello-mod__` is replaced by the mod's root folder at load time. `icon_size` is 64 and
must match the PNG. `subgroup`, `order` and `stack_size` control where the item appears in
the inventory and how it stacks.

**`control.lua`** runs in the runtime stage, when a save starts. It registers one event,
`script.on_init`, and writes a line to the Factorio log. It changes no game state, which
makes it a safe starting point.

**`locale/en/hello-mod.cfg`** gives the item its display name. The section is the
translation type (`[item-name]`) and the key is the prototype name (`hello-item`); without
it the game would show the raw key. Other languages use the same keys under
`locale/<code>/`.

## Validate it

From the repository root, with the .NET 10 SDK but **without Factorio**:

```sh
dotnet run --project src/FactorioModStudio.Cli -- validate examples/hello-mod
```

Expected result:

```text
No problems found.
```

The command exits with `0`. Warnings and info findings never change the exit code; only
errors make it exit with `1`. If the CLI is installed, `fmstudio validate examples/hello-mod`
runs the same static checks.

To try a failure, copy the folder somewhere else, break one file (for example, point the
icon at a missing PNG) and run `validate` on the copy. The report names the file and, for
Lua, the line. The example itself is used by tests, so keep it unchanged.

## Next

- `fmstudio new <name>` creates a mod with a ready `info.json`, `changelog.txt`, thumbnail
  and locale file (see [Creating a mod](../../README.md#creating-a-mod)).
- [Validation rules](../../README.md#validation-rules) lists every check and its code.
- `fmstudio pack` validates and builds the distributable ZIP from the same folder.
