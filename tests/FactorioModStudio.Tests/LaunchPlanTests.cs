using FactorioModStudio.Core;
using Xunit;

namespace FactorioModStudio.Tests;

public class LaunchPlanTests
{
    [Fact]
    public void BundledMods_IncludeRequiredLibrariesAndDisableUnselectedRecycler()
    {
        using var root = Fixtures.ValidMod();
        var exe = root.Write("bin/x64/factorio", "");
        root.Write("data/base/info.json", """{"name":"base","version":"2.0.60"}""");
        root.Write("data/recycler/info.json", """{"name":"recycler","version":"2.0.60"}""");
        root.Write("data/quality/info.json", """{"name":"quality","version":"2.0.60","dependencies":["recycler"]}""");
        var context = ProjectContext.Load(root.Path);
        var plan = new LaunchPlan(context, root.Path, [], exe, "2.0.60");
        var profile = new ProfileConfig();
        context.Config.Profiles["lab"] = profile;
        var prepared = plan.Prepare(context, "lab", profile);
        var path = Path.Combine(prepared.ModsDirectory, "mod-list.json");
        Assert.Contains("\"recycler\"", File.ReadAllText(path));
        Assert.DoesNotContain("recycler", prepared.EnabledMods);
        profile.Mods.Add("quality");
        Assert.Contains("recycler", plan.Prepare(context, "lab", profile).EnabledMods);
    }

    [Fact]
    public void LocalSaves_RequireOptInAndDoNotExposePaths()
    {
        using var root = Fixtures.ValidMod();
        var exe = root.Write("game/bin/x64/factorio.exe", "");
        root.Write("game/data/base/info.json", """{"name":"base","version":"2.0.60"}""");
        root.Write("game/config-path.cfg", "use-system-read-write-data-directories=false");
        root.Write("game/saves/game.zip", "test");
        root.Write("saves/project.zip", "test");
        var context = ProjectContext.Load(root.Path);
        var local = new LaunchPlan(context, root.Path, [], exe, "2.0.60");
        Assert.Equal("project.zip", Assert.Single(local.Saves).Name);
        var expanded = new LaunchPlan(context, root.Path, [], exe, "2.0.60", true);
        var game = expanded.Saves.Single(s => s.Name == "Factorio / game.zip");
        Assert.DoesNotContain("game.zip", game.Id);
        Assert.Throws<FmsException>(() => local.Select(new("default", [], game.Id), false));
    }

    [Fact]
    public void Resolve_PicksCompatibleTransitiveVersionAcrossSources()
    {
        using var root = Fixtures.ValidMod();
        using var extra = new TempDir();
        var exe = root.Write("bin/x64/factorio", "");
        root.Write("data/base/info.json", """{"name":"base","version":"2.0.60"}""");
        root.Write("mods/tool/info.json", Fixtures.ValidInfo.Replace("my-mod", "tool").Replace("base >= 2.0.0", "lib >= 1.0.0"));
        Fixtures.WriteModZip(extra.Path, "lib", "1.0.0");
        Fixtures.WriteModZip(extra.Path, "lib", "1.2.0", "base >= 2.0.70");
        Fixtures.WriteModZip(extra.Path, "bad", "1.0.0", "! tool");
        var plan = new LaunchPlan(ProjectContext.Load(root.Path), root.Path, [root.Combine("mods"), extra.Path], exe, "2.0.60");
        var resolution = plan.Resolve(plan.Select(new("default", ["tool"], "none"), false));
        Assert.Equal("1.0.0", resolution.Mods.Single(m => m.Name == "lib").Version.ToString());
        Assert.Throws<FmsException>(() => plan.Resolve(plan.Select(new("default", ["bad", "tool"], "none"), false)));
        Assert.Throws<FmsException>(() => plan.Resolve(new ProfileConfig { Mods = { "missing" } }));
        Assert.False(Directory.Exists(root.Combine(".fmstudio")));
    }

    [Fact]
    public void Select_ConfiguredSaveAndArgumentsCannotOverrideIsolation()
    {
        using var root = Fixtures.ValidMod();
        root.Write("saves/not-a-save.zip", "bad");
        var context = ProjectContext.Load(root.Path);
        context.Config.Profiles["unsafe"] = new ProfileConfig { Args = { "--mod-directory", "mine" } };
        context.Config.Profiles["lost"] = new ProfileConfig { Save = "gone.zip" };
        var plan = new LaunchPlan(context, root.Path, [], null, null);
        Assert.Throws<FmsException>(() => plan.Select(new("unsafe", [], "none"), false));
        Assert.Throws<FmsException>(() => plan.Select(new("lost", [], "profile"), false));
        Assert.Null(plan.Select(new("lost", [], "none"), false).Save);
        Assert.Null(plan.Select(new("lost", [], "profile"), true).Save);
        Assert.Throws<InvalidDataException>(() => plan.Select(new("default", [], plan.Saves.Single().Id), false));
        Assert.Throws<FmsException>(() => plan.Select(new("default", [], "../outside"), false));
    }
}
