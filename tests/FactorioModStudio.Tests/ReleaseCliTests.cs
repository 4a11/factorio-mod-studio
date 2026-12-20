using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FactorioModStudio.Cli;
using FactorioModStudio.Core;
using Xunit;

namespace FactorioModStudio.Tests;

public class ReleaseCliTests
{
    private static (int Code, string Out, string Error) Invoke(TempDir project, string command, params string[] args)
    {
        using var output = new StringWriter();
        using var error = new StringWriter();
        var code = Program.Run([command, "-p", project.Path, .. args], output, error);
        return (code, output.ToString(), error.ToString());
    }

    [Theory]
    [InlineData("patch", "1.2.4")]
    [InlineData("minor", "1.3.0")]
    [InlineData("major", "2.0.0")]
    public void Bump_PreviewAndApplyMatchDraft(string kind, string target)
    {
        using var project = new TempDir();
        project.Write("fmstudio.json", """{"modPath":"nested"}""");
        var info = project.Write("nested/info.json", Fixtures.ValidInfo);
        var file = project.Combine("nested", "changelog.txt");
        var notes = "Исправлен рецепт.\nNew icon.";
        var expected = new ReleaseDraft(Fixtures.ValidInfo, "").Plan(kind, notes, "Changes", "2026-12-19");
        string[] options = [kind, "--notes", notes, "--date", "2026-12-19", "--json"];
        var preview = Invoke(project, "bump", [.. options, "--dry-run"]);
        Assert.Equal(0, preview.Code);
        Assert.Empty(preview.Error);
        Assert.Equal(Fixtures.ValidInfo, File.ReadAllText(info));
        Assert.False(File.Exists(file));
        using var json = JsonDocument.Parse(preview.Out);
        Assert.True(json.RootElement.GetProperty("dryRun").GetBoolean());
        Assert.Equal(expected.Entry, json.RootElement.GetProperty("entry").GetString());
        var applied = Invoke(project, "bump", options);
        Assert.Equal(0, applied.Code);
        Assert.Empty(applied.Error);
        using var result = JsonDocument.Parse(applied.Out);
        Assert.False(result.RootElement.GetProperty("dryRun").GetBoolean());
        Assert.Equal(target, result.RootElement.GetProperty("version").GetString());
        Assert.Equal(expected.Info, File.ReadAllText(info));
        Assert.Equal(expected.Changelog, File.ReadAllText(file));
    }

    [Fact]
    public void Bump_ReusesExistingSectionWithoutOverwritingNotes()
    {
        using var project = Fixtures.ValidMod();
        var file = project.Combine("changelog.txt");
        var entry = File.ReadAllText(file).Replace("1.2.3", "1.2.4").ReplaceLineEndings("\r\n");
        File.WriteAllText(file, entry, new UTF8Encoding(true));
        var original = File.ReadAllBytes(file);
        Assert.Equal(2, Invoke(project, "bump", "patch", "--notes", "replace").Code);
        Assert.Equal(Fixtures.ValidInfo, File.ReadAllText(project.Combine("info.json")));
        Assert.Equal(0, Invoke(project, "bump", "patch").Code);
        Assert.Equal(original, File.ReadAllBytes(file));
        Assert.Equal("1.2.4", ModInfo.Load(project.Combine("info.json")).Version);
    }

    [Theory]
    [InlineData("current", "--json")]
    [InlineData("patch", "--notes", " ")]
    [InlineData("minor", "--category", "Nope")]
    [InlineData("major", "--date", "2026-02-29")]
    [InlineData("patch", "--dryrun")]
    [InlineData("patch", "minor")]
    public void Bump_InvalidInputNeverWrites(params string[] args)
    {
        using var project = Fixtures.ValidMod();
        var log = project.Combine("changelog.txt");
        var bytes = File.ReadAllBytes(log);
        var answer = Invoke(project, "bump", args);
        Assert.Equal(2, answer.Code);
        Assert.Empty(answer.Out);
        Assert.NotEmpty(answer.Error);
        Assert.Equal(Fixtures.ValidInfo, File.ReadAllText(project.Combine("info.json")));
        Assert.Equal(bytes, File.ReadAllBytes(log));
    }

    [Fact]
    public void Bump_StaleRevisionAndFailureDoNotSplitFiles()
    {
        using var project = Fixtures.ValidMod();
        var snapshot = new ReleaseFiles(project.Path);
        var edit = snapshot.Draft.Plan("patch", "Fix", "Bugfixes", "2026-12-19");
        var file = project.Combine("changelog.txt");
        File.AppendAllText(file, "    - Edit.\n");
        var before = File.ReadAllBytes(file);
        Assert.Throws<FmsException>(() => snapshot.Apply(edit));
        var info = project.Combine("info.json");
        if (OperatingSystem.IsWindows())
        {
            using var locked = File.Open(info, FileMode.Open, FileAccess.Read, FileShare.Read);
            Assert.Equal(2, Invoke(project, "bump", "patch").Code);
        }
        Assert.Equal(Fixtures.ValidInfo, File.ReadAllText(info));
        Assert.Equal(before, File.ReadAllBytes(file));
        Assert.Empty(Directory.GetFiles(project.Path, ".release-*"));
    }

    [Fact]
    public void InitCi_IsRepeatablePreservesConfigAndIsExcludedFromPack()
    {
        using var project = Fixtures.ValidMod();
        var config = project.Write("fmstudio.json", """{"modPath":".","workspace":"custom"}""");
        var before = File.ReadAllBytes(config);
        var workflow = project.Combine(".github", "workflows", "fmstudio.yml");
        Assert.Equal(0, Invoke(project, "init", "--ci").Code);
        var yaml = File.ReadAllText(workflow);
        Assert.Contains("push:", yaml);
        Assert.Contains("contents: read", yaml);
        Assert.Contains("validate", yaml);
        Assert.Contains("\"smoke\", \"--pack\", \"--install\"", yaml);
        Assert.Contains("report[\"sha256\"]", yaml);
        Assert.Contains("steps.test.outputs.zip", yaml);
        Assert.DoesNotContain("publish", yaml, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(0, Invoke(project, "init", "--ci").Code);
        Assert.Equal(yaml, File.ReadAllText(workflow));
        Assert.Equal(before, File.ReadAllBytes(config));
        Assert.DoesNotContain(".github/workflows/fmstudio.yml", ModFiles.Enumerate(project.Path));
    }

    [Fact]
    public void InitCi_FreshProjectAndBlockedParent()
    {
        using var project = new TempDir();
        Assert.Equal(0, Invoke(project, "init", "--ci").Code);
        Assert.True(File.Exists(project.Combine("fmstudio.json")));
        Assert.True(File.Exists(project.Combine(".github", "workflows", "fmstudio.yml")));
        using var other = new TempDir();
        other.Write(".github/workflows", "occupied");
        Assert.Equal(2, Invoke(other, "init", "--ci").Code);
        Assert.False(File.Exists(other.Combine("fmstudio.json")));
    }

    [Fact]
    public void SmokePack_FailedValidationNeverRunsOldArchive()
    {
        using var project = Fixtures.ValidMod();
        var dist = project.Combine("dist");
        var previous = ModPackager.Pack(project.Path, dist).ArchivePath!;
        var before = File.ReadAllBytes(previous);
        project.Write("data.lua", "require(\"missing-module\")\n");
        var runner = new FakeRunner(args => FakeRunner.SuccessfulStep(args));
        using var output = new StringWriter();
        using var error = new StringWriter();
        var code = Program.Run(["smoke", "--pack", "--install", "-p", project.Path], output, error, runner);
        Assert.Equal(1, code);
        Assert.Empty(runner.Calls);
        Assert.Equal(before, File.ReadAllBytes(previous));
    }

    [Fact]
    public void InitCi_ConflictingWorkflowStopsBeforeConfigCreation()
    {
        using var project = new TempDir();
        var path = project.Write(".github/workflows/fmstudio.yml", "# mine");
        Assert.Equal(2, Invoke(project, "init", "--ci").Code);
        Assert.Equal("# mine", File.ReadAllText(path));
        Assert.False(File.Exists(project.Combine("fmstudio.json")));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void SmokePack_UsesOnlyTheVerifiedZipAndRequiresGameConfirmation(bool loaded)
    {
        using var project = Fixtures.ValidMod();
        using var game = new TempDir();
        var exe = game.Write("fake-factorio", "");
        game.Write("data/base/info.json", """{"name":"base","version":"2.0.76"}""");
        var runner = new FakeRunner(args => FakeRunner.SuccessfulStep(args, loaded ? "0.011 Checksum of my-mod: 12" : "no mod"));
        using var output = new StringWriter();
        using var error = new StringWriter();
        var code = Program.Run(["smoke", "--pack", "--json", "--factorio", exe, "-p", project.Path], output, error, runner);
        Assert.Equal(loaded ? 0 : 1, code);
        using var json = JsonDocument.Parse(output.ToString());
        Assert.Equal(loaded, json.RootElement.GetProperty("passed").GetBoolean());
        var archive = json.RootElement.GetProperty("archive").GetString()!;
        Assert.Equal("my-mod_1.2.3.zip", archive);
        var bytes = File.ReadAllBytes(project.Combine("dist", archive));
        Assert.Equal(Convert.ToHexString(SHA256.HashData(bytes)), json.RootElement.GetProperty("sha256").GetString());
        Assert.Equal(2, runner.Calls.Count);
        foreach (var call in runner.Calls)
        {
            var mods = call[call.ToList().IndexOf("--mod-directory") + 1];
            Assert.Equal(bytes, File.ReadAllBytes(Path.Combine(mods, archive)));
            Assert.False(Directory.Exists(Path.Combine(mods, "my-mod_1.2.3")));
        }
    }
}
