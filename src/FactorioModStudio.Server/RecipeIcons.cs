using System.Text.Json;
using FactorioModStudio.Core;

namespace FactorioModStudio.Server;

/// <summary>Looks up recipe artwork from the mod, the game's catalog and the resolved default-profile dependencies.</summary>
internal static class RecipeIcons
{
    private static readonly HashSet<string> ItemTypes = new(StringComparer.Ordinal)
    {
        "item", "ammo", "armor", "blueprint", "blueprint-book", "capsule", "copy-paste-tool", "deconstruction-item", "gun",
        "item-with-entity-data", "item-with-inventory", "item-with-label", "item-with-tags", "module", "rail-planner",
        "repair-tool", "selection-tool", "spidertron-remote", "tool", "upgrade-item", "space-platform-starter-pack"
    };

    public static ModOverview AddTo(ModCatalog catalog, CatalogEntry entry, ModOverview overview, BuildJobs jobs)
    {
        if (overview.Recipes.Count == 0 || overview.Info is null) return overview;

        var (context, _, profile) = jobs.ContextFor(entry, overview.Info.FactorioVersion);
        var folders = context.ModsSourceDirectory is { } configured
            ? new[] { configured }
            : new[] { catalog.WorkspaceDirectory }.OfType<string>().Concat(catalog.ModFolders).Distinct();
        var info = ModInfo.Load(Path.Combine(catalog.Materialize(entry), "info.json"));
        var resolution = DependencyResolver.Resolve(info, folders.SelectMany(ModSource.Scan).ToList(), profile.Mods);

        var entries = catalog.List();
        var game = entries.Where(e => e.Source == "game" && (e.Name is "base" or "core" || resolution.Bundled.Contains(e.Name)));
        var dependencies = resolution.Mods.Select(mod => ModCatalog.IdFor(mod.Path)).ToHashSet(StringComparer.Ordinal);
        var sources = new Dictionary<string, CatalogEntry>(StringComparer.Ordinal) { [entry.Name] = entry };
        foreach (var source in game.Concat(entries.Where(e => dependencies.Contains(e.Id))))
            sources.TryAdd(source.Name, source);

        var roots = new Dictionary<string, string>(StringComparer.Ordinal);
        string? IconUrl(CatalogEntry owner, PrototypeInfo prototype)
        {
            var relative = prototype.Icon;
            if (relative is null && prototype.ExternalIcon is { } external)
            {
                var separator = external.IndexOf("__/", 2, StringComparison.Ordinal);
                if (separator <= 2 || !sources.TryGetValue(external[2..separator], out var assetOwner)) return null;
                owner = assetOwner;
                relative = external[(separator + 3)..];
            }
            if (relative is null || relative.Contains(':') || !UiServer.IsPreviewImage(relative)) return null;

            try
            {
                if (!roots.TryGetValue(owner.Id, out var root))
                    roots[owner.Id] = root = Path.GetFullPath(catalog.Materialize(owner));
                var full = UiServer.ResolveInside(root, relative);
                if (full is null || !File.Exists(full) || !UiServer.IsWritablePath(root, full)) return null;
                return $"/api/mods/{owner.Id}/file?path={Uri.EscapeDataString(relative)}";
            }
            catch (Exception ex) when (IsUnavailable(ex)) { return null; }
        }

        var needed = overview.Recipes.SelectMany(recipe => recipe.Ingredients.Concat(recipe.Results))
            .Select(item => (item.Type, item.Name)).ToHashSet();
        var icons = new Dictionary<(string Type, string Name), string>();
        foreach (var source in sources.Values)
        {
            if (needed.Count == 0) break;
            IReadOnlyList<PrototypeInfo> prototypes;
            try { prototypes = source.Id == entry.Id ? overview.Prototypes : catalog.Overview(source).Prototypes; }
            catch (Exception ex) when (IsUnavailable(ex)) { continue; }

            foreach (var prototype in prototypes)
            {
                var kind = ItemTypes.Contains(prototype.Type) ? "item" : prototype.Type == "fluid" ? "fluid" : null;
                if (kind is null) continue;
                var key = (kind, prototype.Name);
                if (needed.Contains(key) && IconUrl(source, prototype) is { } url)
                {
                    icons.Add(key, url);
                    needed.Remove(key);
                }
            }
        }

        var recipes = overview.Prototypes.Where(p => p.Type == "recipe").ToLookup(p => (p.Name, p.File, p.Line));
        RecipeItem WithIcon(RecipeItem item) => item with { IconUrl = icons.GetValueOrDefault((item.Type, item.Name)) };
        return overview with
        {
            Recipes = overview.Recipes.Select(recipe =>
            {
                var results = recipe.Results.Select(WithIcon).ToArray();
                var prototype = recipes[(recipe.Name, recipe.File, recipe.Line)].FirstOrDefault();
                return recipe with
                {
                    Ingredients = recipe.Ingredients.Select(WithIcon).ToArray(),
                    Results = results,
                    IconUrl = (prototype is null ? null : IconUrl(entry, prototype)) ?? results.Select(item => item.IconUrl).FirstOrDefault(url => url is not null)
                };
            }).ToArray()
        };
    }

    private static bool IsUnavailable(Exception ex) =>
        ex is FmsException or IOException or UnauthorizedAccessException or JsonException or ArgumentException;
}
