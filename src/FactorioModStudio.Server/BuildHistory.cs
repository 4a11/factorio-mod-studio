using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using FactorioModStudio.Core;

namespace FactorioModStudio.Server;

internal sealed record HistoryIssue(string Severity, string Code, string Message, string? File, int? Line);
internal sealed record HistoryMod(string Name, string? Version);
internal sealed record UploadReceipt(string Mod, UploadOutcome Outcome, bool Simulated);

/// <summary>One job's inputs and outcomes. Never serialize the job, command line, log or download links.</summary>
internal sealed record HistoryEntry(string Id, JobKind Kind, JobState State, DateTime StartedAt, long DurationMs,
    string ModVersion, string? GameVersion, string? Profile, string? Save, HistoryMod[]? Mods, int? Ticks, int? Seed,
    int? Errors, int? Warnings, HistoryIssue[] Issues, bool Truncated, string? Failure, bool PreflightOnly = false,
    PackedArchive? Archive = null, string? PackId = null, UploadReceipt? Upload = null);

internal sealed class HistoryCapture
{
    internal string Version = "";
    internal PackedArchive? Archive;
    internal string? PackId;
    internal string? Profile, Save;
    internal int? Ticks, Seed;
    internal HistoryMod[]? Mods;
    internal IReadOnlyList<ValidationIssue>? Validation;

    // Drop whole lines with likely credentials, rather than trying to guess the length of a secret.
    private static readonly Regex Sensitive = new(@"token|password|authorization|api[-_ ]?key|bearer |secret|://[^/\s]+@",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.NonBacktracking);
    private static string Clean(string text)
    {
        if (Sensitive.IsMatch(text)) return "•••";
        return text.Length <= 480 ? text : text[..479] + "…";
    }

    internal void RecordMods(PreparedProfile prepared, string primary, string? game)
    {
        var versions = ModSource.Scan(prepared.ModsDirectory).DistinctBy(m => m.Name)
            .ToDictionary(m => m.Name, m => m.Version.ToString());
        if (versions.TryGetValue(primary, out var version)) Version = version;
        Mods = prepared.EnabledMods.Where(n => n != primary).Distinct().Order().Select(name =>
            new HistoryMod(name, versions.GetValueOrDefault(name) ?? (DependencyResolver.IsBundled(name) || name == "recycler" ? game : null))).ToArray();
    }

    internal HistoryEntry Finish(BuildJob job, JobState state, string? failure, object? result, DateTime finished)
    {
        var diagnostics = result switch
        {
            RunJobResult run => run.Diagnostics,
            SmokeJobResult smoke => smoke.Diagnostics,
            DumpJobResult dump => dump.Diagnostics,
            _ => null
        };
        var known = state != JobState.Cancelled && (Validation is not null || diagnostics is not null || state == JobState.Succeeded);
        int? errors = null, warnings = null;
        var issues = new List<HistoryIssue>();
        if (known)
        {
            errors = warnings = 0;
            void Add(bool error, string code, string message, string? file, int? line)
            {
                if (error) errors++; else warnings++;
                if (issues.Count < 100) issues.Add(new(error ? "error" : "warning", Clean(code), Clean(message),
                    file is null ? null : Clean(file), line));
            }
            foreach (var issue in Validation ?? [])
                if (issue.Severity != Severity.Info)
                    Add(issue.Severity == Severity.Error, issue.Code, issue.Message, issue.File, issue.Line);
            foreach (var issue in diagnostics ?? [])
                Add(issue.Severity == DiagnosticSeverity.Error, issue.Category ?? "Factorio", issue.Message, issue.File, issue.Line);
        }
        return new(job.Id, job.Kind, state, job.StartedAt, Math.Max(0, (long)(finished - job.StartedAt).TotalMilliseconds),
            Version, job.Factorio?.Installation?.Version, Profile, Save, Mods, Ticks, Seed, errors, warnings,
            issues.ToArray(), errors + warnings > issues.Count, failure is null ? null : Clean(failure),
            job.Kind == JobKind.Smoke && (Validation is not null || Archive is not null) && result is null, Archive, PackId);
    }
}

/// <summary>Separate files allow two studio windows to append independently. No writes in the mod or project.</summary>
internal sealed class BuildHistory(string root, string project)
{
    internal const int Limit = 50;
    private readonly object _gate = new();
    private readonly Dictionary<string, List<HistoryEntry>> _pending = new();
    private static readonly Regex FilePattern = new(@"^\d{19}-[a-f0-9]{32}\.json$");

    internal string Folder(string modId)
    {
        var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(project + "\0" + modId)));
        var parent = Path.Combine(root, "build-history");
        var folder = Path.Combine(parent, key);
        if (new DirectoryInfo(parent).LinkTarget != null || new DirectoryInfo(folder).LinkTarget != null)
            throw new IOException("Linked history directory.");
        return folder;
    }

    private static IEnumerable<FileInfo> Files(string folder) =>
        new DirectoryInfo(folder).EnumerateFiles("*.json").Where(f => FilePattern.IsMatch(f.Name) && f.LinkTarget is null)
            .OrderByDescending(f => f.Name, StringComparer.Ordinal);

    internal bool Append(string modId, HistoryEntry entry)
    {
        lock (_gate)
        {
            try
            {
                var folder = Folder(modId);
                Directory.CreateDirectory(folder);
                var path = Path.Combine(folder, $"{entry.StartedAt.Ticks:D19}-{entry.Id}.json");
                var temp = path + ".tmp";
                try
                {
                    using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write))
                        JsonSerializer.Serialize(stream, entry);
                    File.Move(temp, path);
                }
                finally { if (File.Exists(temp)) File.Delete(temp); }
                foreach (var file in Files(folder).Skip(Limit)) file.Delete();
                return true;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
            {
                if (!_pending.TryGetValue(modId, out var entries)) _pending[modId] = entries = [];
                entries.Insert(0, entry);
                if (entries.Count > Limit) entries.RemoveAt(Limit);
                return false;
            }
        }
    }

    internal (HistoryEntry[] Entries, bool Incomplete) Read(string modId)
    {
        lock (_gate)
        {
            var entries = new List<HistoryEntry>(_pending.GetValueOrDefault(modId) ?? []);
            var incomplete = entries.Count > 0;
            try
            {
                var folder = Folder(modId);
                if (Directory.Exists(folder))
                    foreach (var file in Files(folder).Take(Limit))
                    {
                        try
                        {
                            if (file.Length > 2 * 1024 * 1024) { incomplete = true; continue; }
                            var item = JsonSerializer.Deserialize<HistoryEntry>(File.ReadAllBytes(file.FullName));
                            if (item is null || item.Issues is null || !Enum.IsDefined(item.Kind) ||
                                item.State is not (JobState.Succeeded or JobState.Failed or JobState.Cancelled) ||
                                item.Issues.Any(i => i is null) || item.Mods?.Any(m => m is null) == true ||
                                file.Name != $"{item.StartedAt.Ticks:D19}-{item.Id}.json")
                            { incomplete = true; continue; }
                            entries.Add(item);
                        }
                        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
                        { incomplete = true; }
                    }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { incomplete = true; }
            return (entries.DistinctBy(e => e.Id).OrderByDescending(e => e.StartedAt).Take(Limit).ToArray(), incomplete);
        }
    }
}
