using System.IO.Compression;
using System.Net;
using System.Text.Json;
using FactorioModStudio.Core;
using FactorioModStudio.Server;
using Xunit;

namespace FactorioModStudio.Tests;

public class UiServerTests
{
    [Fact]
    public async Task ExplicitFactorio_IsAvailableForBuildsOnlyInThisSession()
    {
        using var project = Fixtures.ValidMod();
        using var game = new TempDir();
        var exe = game.Write("bin/x64/factorio.exe", "");
        game.Write("data/base/info.json", """{"name":"base","version":"2.0.77"}""");
        var options = new UiOptions(Port: 0, FactorioExecutable: exe);
        var context = ProjectContext.Load(project.Path);
        await using (var ui = await UiServer.StartAsync(context, options with { ExplicitFactorio = true }))
        {
            using var http = new HttpClient { BaseAddress = new Uri(ui.Url) };
            var list = (await GetJson(http, "/api/factorio/installations")).GetProperty("installations");
            var gameEntry = Assert.Single(list.EnumerateArray(), i => i.GetProperty("path").GetString() == exe);
            Assert.False(gameEntry.GetProperty("removable").GetBoolean());
            Assert.Contains(gameEntry.GetProperty("sources").EnumerateArray(), s => s.GetString() == "cli");
            var id = gameEntry.GetProperty("id").GetString();
            var env = await GetJson(http, $"/api/environment?modId=project&installation={id}");
            var selected = env.GetProperty("factorio");
            Assert.True(selected.GetProperty("found").GetBoolean());
            Assert.Equal(exe, selected.GetProperty("path").GetString());
            Assert.Equal("cli", selected.GetProperty("source").GetString());
        }
        Assert.False(File.Exists(project.Combine(".fmstudio", "settings.json")));
        Assert.False(File.Exists(context.ConfigPath));
        await using var next = await UiServer.StartAsync(context, options);
        using var client = new HttpClient { BaseAddress = new Uri(next.Url) };
        var fresh = (await GetJson(client, "/api/factorio/installations")).GetProperty("installations");
        Assert.DoesNotContain(fresh.EnumerateArray(), i => i.GetProperty("path").GetString() == exe);
    }

    private static async Task<RunningUi> Start(TempDir project, params string[] modFolders)
    {
        var context = new ProjectContext(project.Path, new ProjectConfig(), configFileExists: false);
        return await UiServer.StartAsync(context, new UiOptions(Port: 0, ExtraModFolders: modFolders));
    }

    private static async Task<JsonElement> GetJson(HttpClient http, string url)
    {
        using var response = await http.GetAsync(url);
        response.EnsureSuccessStatusCode();
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();
    }

    [Fact]
    public async Task ServesIndexPageAndScripts_WithSecurityHeaders()
    {
        using var mod = Fixtures.ValidMod();
        await using var ui = await Start(mod);
        using var http = new HttpClient { BaseAddress = new Uri(ui.Url) };

        using var index = await http.GetAsync("/");
        Assert.Equal(HttpStatusCode.OK, index.StatusCode);
        Assert.Contains("Factorio Mod Studio", await index.Content.ReadAsStringAsync());
        Assert.True(index.Headers.Contains("Content-Security-Policy"));
        Assert.Equal(HttpStatusCode.OK, (await http.GetAsync("/app.js")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await http.GetAsync("/style.css")).StatusCode);
    }

    [Fact]
    public async Task ListsProjectModAndInstalledMods_AndReturnsOverview()
    {
        using var mod = Fixtures.ValidMod();
        using var installed = new TempDir();
        Fixtures.WriteModZip(installed.Path, "zipped-dep", "2.0.0", "base");
        await using var ui = await Start(mod, installed.Path);
        using var http = new HttpClient { BaseAddress = new Uri(ui.Url) };

        var mods = (await GetJson(http, "/api/mods")).EnumerateArray().ToList();
        Assert.Equal("project", mods[0].GetProperty("id").GetString());
        Assert.Equal("my-mod", mods[0].GetProperty("name").GetString());

        var zipped = mods.Single(m => m.GetProperty("name").GetString() == "zipped-dep");
        Assert.Equal("zip", zipped.GetProperty("kind").GetString());

        var project = await GetJson(http, "/api/mods/project");
        Assert.Equal("my-mod", project.GetProperty("info").GetProperty("name").GetString());

        var dep = await GetJson(http, "/api/mods/" + zipped.GetProperty("id").GetString());
        Assert.Equal("zipped-dep", dep.GetProperty("info").GetProperty("name").GetString());
    }

    [Fact]
    public async Task RecipesPreviewIconsFromTheGameAndTheResolvedDependencyVersion()
    {
        using var mod = Fixtures.ValidMod();
        using var game = new TempDir();
        using var installed = new TempDir();
        mod.Write("info.json", """{"name":"my-mod","version":"1.0.0","title":"Recipe mod","author":"a","factorio_version":"2.0","dependencies":["base","lib < 2.0.0"]}""");
        mod.Write("data.lua", """
            data:extend({
              { type = "recipe", name = "mixed",
                ingredients = { {type = "fluid", name = "shared", amount = 2}, {"shared", 1}, {"unknown", 1} },
                results = { {type = "item", name = "library-part", amount = 1} } },
              { type = "recipe", name = "custom-icon", icon = "__base__/graphics/fluid.png",
                ingredients = {}, results = {} }
            })
            """);
        game.Write("data/base/info.json", """{"name":"base","version":"2.0.0","title":"Base","author":"Factorio"}""");
        game.Write("data/base/data.lua", """
            data:extend({
              { type = "item", name = "shared", icon = "__base__/graphics/item.png" },
              { type = "fluid", name = "shared", icon = "__base__/graphics/fluid.png" }
            })
            """);
        game.Write("data/base/graphics/item.png", "base item icon");
        game.Write("data/base/graphics/fluid.png", "base fluid icon");
        foreach (var version in new[] { "1.0.0", "2.0.0" })
        {
            Fixtures.WriteModZip(installed.Path, "lib", version, "base");
            using var zip = ZipFile.Open(installed.Combine($"lib_{version}.zip"), ZipArchiveMode.Update);
            using (var lua = new StreamWriter(zip.GetEntry($"lib_{version}/data.lua")!.Open()))
                lua.Write("""data:extend({{type = "module", name = "library-part", icons = {{icon = "__lib__/graphics/part.png"}}}})""");
            using (var icon = new StreamWriter(zip.CreateEntry($"lib_{version}/graphics/part.png").Open()))
                icon.Write(version);
        }

        var context = new ProjectContext(mod.Path, new ProjectConfig(), configFileExists: false);
        await using var ui = await UiServer.StartAsync(context,
            new UiOptions(Port: 0, ExtraModFolders: [installed.Path], FactorioExecutable: game.Combine("bin/x64/factorio")));
        using var http = new HttpClient { BaseAddress = new Uri(ui.Url) };
        var recipes = (await GetJson(http, "/api/mods/project")).GetProperty("recipes").EnumerateArray().ToArray();
        var mixed = recipes.Single(r => r.GetProperty("name").GetString() == "mixed");
        var ingredients = mixed.GetProperty("ingredients");
        async Task<string> ReadIcon(JsonElement recipeOrItem)
        {
            using var response = await http.GetAsync(recipeOrItem.GetProperty("iconUrl").GetString());
            response.EnsureSuccessStatusCode();
            Assert.Equal("image/png", response.Content.Headers.ContentType?.MediaType);
            return await response.Content.ReadAsStringAsync();
        }
        Assert.Equal("base fluid icon", await ReadIcon(ingredients[0]));
        Assert.Equal("base item icon", await ReadIcon(ingredients[1]));
        Assert.False(ingredients[2].TryGetProperty("iconUrl", out _));
        Assert.Equal("1.0.0", await ReadIcon(mixed.GetProperty("results")[0]));
        Assert.Equal("1.0.0", await ReadIcon(mixed));
        Assert.Equal("base fluid icon", await ReadIcon(recipes.Single(r => r.GetProperty("name").GetString() == "custom-icon")));
    }

    [Fact]
    public async Task ReflectsChangesToTheProjectModWithoutRestart()
    {
        using var mod = Fixtures.ValidMod();
        await using var ui = await Start(mod);
        using var http = new HttpClient { BaseAddress = new Uri(ui.Url) };

        Assert.Equal(0, (await GetJson(http, "/api/mods/project")).GetProperty("prototypes").GetArrayLength());
        mod.Write("data.lua", "data:extend({ { type = \"item\", name = \"fresh\" } })");
        Assert.Equal(1, (await GetJson(http, "/api/mods/project")).GetProperty("prototypes").GetArrayLength());
    }

    [Fact]
    public async Task ServesFilesInsideTheModOnly()
    {
        using var mod = Fixtures.ValidMod();

        // A real file just outside the mod folder: it must stay unreachable.
        var secretName = $"fms-secret-{Guid.NewGuid():N}.txt";
        var secretPath = Path.Combine(Path.GetDirectoryName(mod.Path)!, secretName);
        File.WriteAllText(secretPath, "top-secret-content");

        try
        {
            await using var ui = await Start(mod);
            using var http = new HttpClient { BaseAddress = new Uri(ui.Url) };

            using (var ok = await http.GetAsync("/api/mods/project/file?path=data.lua"))
            {
                Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
                Assert.Contains("data:extend", await ok.Content.ReadAsStringAsync());
            }

            foreach (var attack in new[] { $"../{secretName}", $"..%2f{secretName}", secretPath, $"a/../../{secretName}", $"..\\{secretName}" })
            {
                using var response = await http.GetAsync("/api/mods/project/file?path=" + Uri.EscapeDataString(attack).Replace("%2F", "/"));
                var body = await response.Content.ReadAsStringAsync();
                Assert.True(response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.NotFound, $"{attack} -> {response.StatusCode}");
                Assert.DoesNotContain("top-secret-content", body);
            }

            using var unknown = await http.GetAsync("/api/mods/does-not-exist");
            Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        }
        finally
        {
            File.Delete(secretPath);
        }
    }

    [Fact]
    public async Task RejectsRequestsWithAForeignHostHeader()
    {
        using var mod = Fixtures.ValidMod();
        await using var ui = await Start(mod);
        using var http = new HttpClient { BaseAddress = new Uri(ui.Url) };

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/mods");
        request.Headers.Host = "attacker.example";
        using var response = await http.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Theory]
    [InlineData("data.lua", true)]
    [InlineData("sub/dir/file.png", true)]
    [InlineData("../x", false)]
    [InlineData("a/../../x", false)]
    [InlineData("a\\..\\..\\x", false)]
    [InlineData("", false)]
    [InlineData("/abs", false)]
    public void ResolveInside_AcceptsOnlyRelativePathsBelowTheRoot(string path, bool allowed)
    {
        var root = Path.Combine(Path.GetTempPath(), "fms-root");
        Assert.Equal(allowed, UiServer.ResolveInside(root, path) is not null);
    }
}
