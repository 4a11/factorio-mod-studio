namespace FactorioModStudio.Core;

public sealed record SmokeOptions(int Ticks = 600, int Seed = 1, TimeSpan? StepTimeout = null);

public sealed record SmokeResult(bool Passed, string? FailureReason, LogReport Report, IReadOnlyList<string> Lines, bool Cancelled = false);

/// <summary>
/// Headless smoke test: load the mods (by generating a map, or loading the profile's save) and simulate N ticks.
/// It requires a completed benchmark and fails on a non-zero exit code, a timeout or any error in the log. This catches data-stage failures
/// and errors thrown from <c>control.lua</c> during the first ticks; it is not a replacement for real unit tests.
/// </summary>
public static class SmokeTest
{
    public static SmokeResult Run(
        string factorioExecutable,
        ProjectContext context,
        PreparedProfile profile,
        ProfileConfig profileConfig,
        SmokeOptions options,
        IProcessRunner runner,
        Action<string>? onLine = null,
        CancellationToken cancellationToken = default)
        => RunChecked(factorioExecutable, context, profile, profileConfig, options, runner, onLine, cancellationToken, null);

    /// <summary>Verify the isolated copy before starting and both copies after a successful simulation.</summary>
    public static SmokeResult RunPacked(string factorioExecutable, ProjectContext context, PreparedProfile profile,
        ProfileConfig profileConfig, SmokeOptions options, IProcessRunner runner, PackedArchive archive, string modName,
        Action<string>? onLine = null, CancellationToken cancellationToken = default)
    {
        using var tested = archive.OpenVerified(profile.ModsDirectory);
        onLine?.Invoke($"Verified profile ZIP SHA-256: {archive.Sha256}");
        var result = RunChecked(factorioExecutable, context, profile, profileConfig, options, runner, onLine, cancellationToken, modName);
        if (result.Passed)
        {
            cancellationToken.ThrowIfCancellationRequested();
            using var profileCheck = archive.OpenVerified(profile.ModsDirectory);
            using var outputCheck = archive.OpenVerified(Path.Combine(context.Root, "dist"));
        }
        return result;
    }

    private static SmokeResult RunChecked(string factorioExecutable, ProjectContext context, PreparedProfile profile,
        ProfileConfig profileConfig, SmokeOptions options, IProcessRunner runner, Action<string>? onLine,
        CancellationToken cancellationToken, string? expectedMod)
    {
        var timeout = options.StepTimeout ?? TimeSpan.FromMinutes(5);
        var allLines = new List<string>();
        // The headless server has no sound and rejects --disable-audio (it prints its help and exits with 1).
        var audio = FactorioDownloads.IsHeadlessInstall(factorioExecutable) ? Array.Empty<string>() : new[] { "--disable-audio" };
        // A config and write-data folder of the studio (profiles/<name>/smoke-data): the player's factorio-current.log is
        // not overwritten, and the test runs while the player has the game open (its lock is elsewhere).
        // Profile arguments apply only to the benchmark. Map creation still needs its own isolated config.
        var customConfig = FactorioLog.HasCustomConfig(profileConfig.Args);
        var isolation = Array.Empty<string>();
        var workDirectory = Path.Combine(profile.Directory, "smoke-data");
        string? logPath = null;
        if ((!customConfig || string.IsNullOrEmpty(profileConfig.Save)) &&
            IsolatedFactorioConfig.Write(factorioExecutable, workDirectory, "smoke tests") is { } config)
        {
            isolation = ["--config", config];
            logPath = Path.Combine(IsolatedFactorioConfig.WriteDirectory(workDirectory), FactorioLog.FileName);
        }

        string save;
        if (profileConfig.Save is { Length: > 0 } configured)
        {
            save = context.ResolvePath(configured);
            if (!File.Exists(save)) throw new FmsException($"Save file \"{save}\" from profile \"{profile.Name}\" does not exist.");
        }
        else
        {
            save = Path.Combine(profile.Directory, "smoke-save.zip");
            if (File.Exists(save)) File.Delete(save);

            if (cancellationToken.IsCancellationRequested) return Finish(false, CancelledReason, allLines, cancelled: true);

            var create = Run(runner, factorioExecutable, timeout, onLine, allLines, logPath, cancellationToken,
                ["--create", save,
                 "--map-gen-seed", options.Seed.ToString(),
                 "--mod-directory", profile.ModsDirectory,
                 ..audio, ..isolation]);

            if (create.Cancelled) return Finish(false, CancelledReason, allLines, cancelled: true);
            var failure = Failure("Map generation", create);
            if (failure is not null) return Finish(false, failure, allLines);
            if (!File.Exists(save) || new FileInfo(save).Length == 0)
                return Finish(false, "Map generation did not produce a non-empty save file.", allLines);
        }

        var args = new List<string>
        {
            "--benchmark", save,
            "--benchmark-ticks", options.Ticks.ToString(),
            "--mod-directory", profile.ModsDirectory
        };
        args.AddRange(audio);
        if (!customConfig) args.AddRange(isolation);
        args.AddRange(profileConfig.Args);

        if (cancellationToken.IsCancellationRequested) return Finish(false, CancelledReason, allLines, cancelled: true);
        var benchmarkStart = allLines.Count;
        var bench = Run(runner, factorioExecutable, timeout, onLine, allLines, customConfig ? null : logPath, cancellationToken, args.ToArray());
        if (bench.Cancelled) return Finish(false, CancelledReason, allLines, cancelled: true);
        var benchFailure = Failure($"Simulation of {options.Ticks} ticks", bench);
        var result = Finish(benchFailure is null, benchFailure, allLines);
        // Flags such as --version can exit successfully without loading the save.
        var summary = $"Performed {options.Ticks} updates in ";
        if (result.Passed && !bench.Lines.Any(line => line.TrimStart().StartsWith(summary, StringComparison.Ordinal)))
            return result with { Passed = false, FailureReason = $"Factorio did not confirm simulation of {options.Ticks} ticks." };
        if (result.Passed && expectedMod != null && !allLines.Skip(benchmarkStart).Any(line =>
            System.Text.RegularExpressions.Regex.IsMatch(line, @"^\s*(?:\d+\.\d+\s+)?Checksum of " +
                System.Text.RegularExpressions.Regex.Escape(expectedMod) + @":\s*\d+\s*$")))
            return result with { Passed = false, FailureReason = $"Factorio did not confirm loading {expectedMod} during simulation." };
        return result;
    }

    private const string CancelledReason = "Cancelled.";

    private static ProcessResult Run(IProcessRunner runner, string exe, TimeSpan timeout, Action<string>? onLine,
        List<string> sink, string? logPath, CancellationToken cancellationToken, params string[] args)
    {
        // Factorio rotates the log on each launch. Collect each step before the next one starts.
        var previousWrite = logPath is null ? default : File.GetLastWriteTimeUtc(logPath);
        var started = DateTime.UtcNow;
        var result = runner is ICancellableProcessRunner cancellable
            ? cancellable.Run(exe, args, timeout, onLine, cancellationToken)
            : runner.Run(exe, args, timeout, onLine);
        sink.AddRange(result.Lines);
        // A custom config's write directory is known only after Factorio reports it.
        // Let ReadIfWrittenSince account for coarse file timestamps as it does for isolated logs.
        if (logPath is null && FactorioLog.HasCustomConfig(args))
            logPath = FactorioLog.RunLogPath(exe, args, result.Lines);
        if (logPath is not null && File.GetLastWriteTimeUtc(logPath) != previousWrite &&
            FactorioLog.ReadIfWrittenSince(logPath, started) is { } log)
        {
            var console = result.Lines.ToHashSet(StringComparer.Ordinal);
            sink.AddRange(log.Where(line => !console.Contains(line)));
        }
        return result;
    }

    private static string? Failure(string step, ProcessResult result)
    {
        if (result.TimedOut) return $"{step} timed out.";
        if (result.ExitCode != 0) return $"{step} failed (Factorio exit code {result.ExitCode}).";
        return null;
    }

    private static SmokeResult Finish(bool ok, string? reason, List<string> lines, bool cancelled = false)
    {
        var report = LogParser.Parse(lines);
        if (cancelled) return new SmokeResult(false, reason, report, lines, Cancelled: true);
        if (ok && report.HasErrors) return new SmokeResult(false, $"{report.ErrorCount} error(s) found in the Factorio log.", report, lines);
        return new SmokeResult(ok, reason, report, lines);
    }
}
