using FactorioModStudio.Core;
using Xunit;

namespace FactorioModStudio.Tests;

public class SmokeTestTests
{
    private static (ProjectContext Context, PreparedProfile Profile) Setup(TempDir root)
    {
        var context = new ProjectContext(root.Path, new ProjectConfig(), configFileExists: false);
        return (context, ProfileBuilder.Prepare(context, "default"));
    }

    private static ProcessResult Ok(params string[] lines) => new(0, false, lines);

    [Fact]
    public void Passes_WhenBothStepsSucceedWithoutLogErrors()
    {
        using var root = Fixtures.ValidMod();
        var (context, profile) = Setup(root);
        var runner = new FakeRunner(args => FakeRunner.SuccessfulStep(args, "   0.1 Info Main.cpp:1: fine", "   0.2 Warning Foo.cpp:1: meh"));

        var result = SmokeTest.Run("factorio", context, profile, new ProfileConfig(), new SmokeOptions(Ticks: 300, Seed: 7), runner);

        Assert.True(result.Passed);
        Assert.Equal(1, result.Report.WarningCount);

        Assert.Equal(2, runner.Calls.Count);
        var create = runner.Calls[0];
        Assert.Equal("--create", create[0]);
        Assert.Contains("--mod-directory", create);
        Assert.Equal("7", create[create.ToList().IndexOf("--map-gen-seed") + 1]);
        Assert.Contains("--disable-audio", create); // the full game; the studio's headless servers get it left out

        var benchmark = runner.Calls[1];
        Assert.Equal("--benchmark", benchmark[0]);
        Assert.Equal("300", benchmark[benchmark.ToList().IndexOf("--benchmark-ticks") + 1]);
        Assert.Equal(profile.ModsDirectory, benchmark[benchmark.ToList().IndexOf("--mod-directory") + 1]);
    }

    [Fact]
    public void Fails_WhenLogContainsErrorsEvenIfExitCodeIsZero()
    {
        using var root = Fixtures.ValidMod();
        var (context, profile) = Setup(root);
        var runner = new FakeRunner(args => args[0] == "--benchmark"
            ? Ok("Error while running event my-mod::on_tick (ID 0)", "attempt to index a nil value")
            : FakeRunner.SuccessfulStep(args));

        var result = SmokeTest.Run("factorio", context, profile, new ProfileConfig(), new SmokeOptions(), runner);

        Assert.False(result.Passed);
        Assert.Equal(1, result.Report.ErrorCount);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void StopsWhenCreateExitsZeroWithoutWritingASave(bool emptyFile)
    {
        using var root = Fixtures.ValidMod();
        var (context, profile) = Setup(root);
        var runner = new FakeRunner(args =>
        {
            if (emptyFile) File.WriteAllText(args[1], "");
            return Ok();
        });
        var result = SmokeTest.Run("factorio", context, profile, new ProfileConfig(), new SmokeOptions(), runner);

        Assert.False(result.Passed);
        Assert.Single(runner.Calls);
        Assert.Contains("save", result.FailureReason);
    }

    [Theory]
    [InlineData("Version: 2.1.25 (build 1, win64, steam)")]
    [InlineData("  Performed 9 updates in 1.0 ms")]
    [InlineData("  Performed 900 updates in 1.0 ms")]
    public void RejectsZeroExitWithoutTheRequestedSimulation(string output)
    {
        using var root = Fixtures.ValidMod();
        var (context, profile) = Setup(root);
        var config = new ProfileConfig { Save = root.Write("scenario.zip", "save") };
        var runner = new FakeRunner(_ => Ok(output));

        var result = SmokeTest.Run("factorio", context, profile, config, new SmokeOptions(Ticks: 90), runner);
        Assert.False(result.Passed);
        Assert.Contains("90 ticks", result.FailureReason);
    }

    [Fact]
    public void FailsOnErrorWrittenOnlyToTheIsolatedLog()
    {
        using var root = Fixtures.ValidMod();
        var (context, profile) = Setup(root);
        var config = new ProfileConfig { Save = root.Write("scenario.zip", "save") };
        var runner = new FakeRunner(_ =>
        {
            File.WriteAllText(Path.Combine(profile.Directory, "smoke-data", "write", FactorioLog.FileName),
                "   0.1 Error Foo.cpp:1: runtime boom");
            return Ok("  Performed 600 updates in 1.0 ms");
        });

        var result = SmokeTest.Run(FakeGame(root), context, profile, config, new SmokeOptions(), runner);
        Assert.False(result.Passed);
        Assert.Equal("runtime boom", Assert.Single(result.Report.Diagnostics).Message);
        var repeat = new FakeRunner(_ => Ok("  Performed 600 updates in 1.0 ms"));
        Assert.True(SmokeTest.Run(FakeGame(root), context, profile, config, new SmokeOptions(), repeat).Passed);
    }

    [Fact]
    public void StopsAfterFailedMapGeneration()
    {
        using var root = Fixtures.ValidMod();
        var (context, profile) = Setup(root);
        var runner = new FakeRunner(_ => new ProcessResult(1, false,
            new[] { "   0.3 Error ModManager.cpp:1: Failed to load mod \"my-mod\": __my-mod__/data.lua:1: boom" }));

        var result = SmokeTest.Run("factorio", context, profile, new ProfileConfig(), new SmokeOptions(), runner);

        Assert.False(result.Passed);
        Assert.Single(runner.Calls); // the benchmark step was never started
        Assert.Contains("Map generation failed", result.FailureReason);
        Assert.Equal("data.lua", result.Report.Diagnostics[0].File);
    }

    [Fact]
    public void Fails_OnTimeout()
    {
        using var root = Fixtures.ValidMod();
        var (context, profile) = Setup(root);
        var runner = new FakeRunner(_ => new ProcessResult(-1, true, Array.Empty<string>()));

        var result = SmokeTest.Run("factorio", context, profile, new ProfileConfig(), new SmokeOptions(), runner);

        Assert.False(result.Passed);
        Assert.Contains("timed out", result.FailureReason);
    }

    [Fact]
    public void UsesConfiguredSave_AndSkipsMapGeneration()
    {
        using var root = Fixtures.ValidMod();
        File.WriteAllText(Path.Combine(root.Path, "scenario.zip"), "save");
        var (context, profile) = Setup(root);
        var runner = new FakeRunner(_ => Ok("  Performed 600 updates in 1.0 ms"));
        var config = new ProfileConfig { Save = "scenario.zip", Args = { "--some-flag" } };

        var result = SmokeTest.Run("factorio", context, profile, config, new SmokeOptions(), runner);

        Assert.True(result.Passed);
        var call = Assert.Single(runner.Calls);
        Assert.Equal("--benchmark", call[0]);
        Assert.Equal(Path.Combine(root.Path, "scenario.zip"), call[1]);
        Assert.Contains("--some-flag", call);
    }

    /// <summary>A game folder as installed: bin/x64/factorio(.exe) and data/base.</summary>
    private static string FakeGame(TempDir root)
    {
        var exe = Path.Combine(root.Path, "game", "bin", "x64", OperatingSystem.IsWindows() ? "factorio.exe" : "factorio");
        Directory.CreateDirectory(Path.GetDirectoryName(exe)!);
        File.WriteAllText(exe, "");
        Directory.CreateDirectory(Path.Combine(root.Path, "game", "data", "base"));
        return exe;
    }

    [Fact]
    public void Runs_WithAConfigOfItsOwn_SoThePlayersLogAndLockStayUntouched()
    {
        using var root = Fixtures.ValidMod();
        var (context, profile) = Setup(root);
        var exe = FakeGame(root);
        var runner = new FakeRunner(args => FakeRunner.SuccessfulStep(args));

        Assert.True(SmokeTest.Run(exe, context, profile, new ProfileConfig(), new SmokeOptions(), runner).Passed);

        var config = Path.Combine(profile.Directory, "smoke-data", "config.ini");
        Assert.Equal(2, runner.Calls.Count);
        foreach (var call in runner.Calls)
        {
            Assert.Equal(config, call[call.ToList().IndexOf("--config") + 1]);
            Assert.Contains(call[0], new[] { "--create", "--benchmark" }); // the step stays first
        }
        var text = File.ReadAllText(config);
        Assert.Contains("read-data=" + Path.GetFullPath(Path.Combine(root.Path, "game", "data")), text);
        Assert.Contains("write-data=" + Path.Combine(profile.Directory, "smoke-data", "write"), text);
    }

    [Theory]
    [InlineData(0, false)]
    [InlineData(250, false)]
    [InlineData(60000, true)]
    public void CustomBenchmarkConfig_ReportsErrorsWrittenOnlyToTheGameLog(int logAgeMs, bool expectPass)
    {
        using var root = Fixtures.ValidMod();
        var (context, profile) = Setup(root);
        var config = new ProfileConfig { Args = { "--config", "mine.ini" } };
        var runner = new FakeRunner(args =>
        {
            if (args[0] == "--create") return FakeRunner.SuccessfulStep(args);
            var log = root.Write("custom/factorio-current.log", "   0.1 Error Foo.cpp:1: profile failure");
            if (logAgeMs != 0) File.SetLastWriteTimeUtc(log, DateTime.UtcNow.AddMilliseconds(-logAgeMs));
            return FakeRunner.SuccessfulStep(args, $"   0.001 Write data path: {root.Combine("custom")} [100/200MB]");
        });

        var result = SmokeTest.Run(FakeGame(root), context, profile, config, new SmokeOptions(), runner);
        Assert.Equal(expectPass, result.Passed);
        if (expectPass) Assert.Empty(result.Report.Diagnostics);
        else Assert.Equal("profile failure", Assert.Single(result.Report.Diagnostics).Message);
    }

    [Fact]
    public void CustomBenchmarkConfig_LeavesMapCreationIsolated()
    {
        using var root = Fixtures.ValidMod();
        var (context, profile) = Setup(root);
        var runner = new FakeRunner(args => FakeRunner.SuccessfulStep(args));
        var config = new ProfileConfig { Args = { "--config", "mine.ini" } };

        SmokeTest.Run(FakeGame(root), context, profile, config, new SmokeOptions(), runner);

        Assert.Single(runner.Calls[0], a => a == "--config");
        Assert.Contains(Path.Combine(profile.Directory, "smoke-data", "config.ini"), runner.Calls[0]);
        Assert.Single(runner.Calls[1], a => a == "--config");
        Assert.Equal("mine.ini", runner.Calls[1][runner.Calls[1].ToList().IndexOf("--config") + 1]);
    }

    [Fact]
    public void MissingConfiguredSave_Throws()
    {
        using var root = Fixtures.ValidMod();
        var (context, profile) = Setup(root);
        var config = new ProfileConfig { Save = "does-not-exist.zip" };

        Assert.Throws<FmsException>(() =>
            SmokeTest.Run("factorio", context, profile, config, new SmokeOptions(), new FakeRunner(_ => Ok())));
    }
}
