using System.IO.Compression;

namespace FactorioModStudio.Core;

/// <param name="Id">"thumbnail", "changelog", "locale-name", "author", "errors", "packed" or "id-length".</param>
/// <param name="Status">"ok", "warn", "fail" or "info".</param>
public sealed record ReadinessCheck(string Id, string Status, string? Version = null, int? Count = null, string? File = null, int? Line = null);

/// <summary>A short "is this mod ready to publish" checklist shown at the top of the Overview.</summary>
public static class ReleaseReadiness
{
    public const string Ok = "ok", Warn = "warn", Fail = "fail", Info = "info";

    /// <summary>Always returns the same seven checks in a fixed order.</summary>
    public static IReadOnlyList<ReadinessCheck> Evaluate(string modDirectory, ModOverview overview, string? distDirectory)
    {
        var name = overview.Info?.Name;
        var version = overview.Info?.Version;

        return new[]
        {
            Thumbnail(modDirectory, overview),
            ChangelogEntry(modDirectory, version),
            LocaleName(modDirectory, name),
            Author(overview.Info?.Author),
            Errors(overview),
            Packed(modDirectory, name, version, distDirectory),
            new ReadinessCheck("id-length", ModScaffolder.HasPortalIdLength(name) ? Ok : Fail,
                Count: name?.Length ?? 0, File: "info.json")
        };
    }

    private static ReadinessCheck Thumbnail(string modDirectory, ModOverview overview) =>
        new("thumbnail", File.Exists(Path.Combine(modDirectory, "thumbnail.png")) &&
            !overview.Issues.Any(i => i.Code == "FMS011") ? Ok : Warn);

    private static ReadinessCheck ChangelogEntry(string modDirectory, string? version)
    {
        var path = Path.Combine(modDirectory, "changelog.txt");
        if (version is not null && System.IO.File.Exists(path))
        {
            try
            {
                var parsed = Changelog.Parse(System.IO.File.ReadAllLines(path));
                var duplicate = parsed.DuplicateEntries.FirstOrDefault(e => e.Version == version);
                if (duplicate is not null) return new("changelog", Warn, version, File: "changelog.txt", Line: duplicate.Line);
                var entry = parsed.Entries.FirstOrDefault(e => e.Version == version);
                if (entry is not null) return new("changelog", Ok, version, File: "changelog.txt", Line: entry.Line);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { /* treated as missing */ }
        }

        return new("changelog", Warn, version);
    }

    private static ReadinessCheck LocaleName(string modDirectory, string? name)
    {
        if (name is not null)
        {
            try
            {
                foreach (var language in LocaleData.Languages(modDirectory))
                {
                    var data = LocaleData.Load(modDirectory, language);
                    if (!string.IsNullOrWhiteSpace(data.Find("mod-name", name)) &&
                        !string.IsNullOrWhiteSpace(data.Find("mod-description", name)))
                        return new("locale-name", Ok);
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { /* treated as missing */ }
        }

        return new("locale-name", Warn);
    }

    /// <summary>
    /// The author the mod portal shows: a warning while it is empty or still the "Your Name" a new mod starts with, which is
    /// easy to publish by mistake.
    /// </summary>
    private static ReadinessCheck Author(string? author) =>
        string.IsNullOrWhiteSpace(author) || string.Equals(author.Trim(), ModScaffolder.DefaultAuthor, StringComparison.OrdinalIgnoreCase)
            ? new("author", Warn, File: "info.json")
            : new("author", Ok);

    private static ReadinessCheck Errors(ModOverview overview)
    {
        var count = overview.Issues.Count(i => i.Severity == Severity.Error);
        return new("errors", count == 0 ? Ok : Fail, Count: count);
    }

    private static ReadinessCheck Packed(string modDirectory, string? name, string? version, string? distDirectory)
    {
        if (distDirectory is null || string.IsNullOrEmpty(name) || name.IndexOfAny(['/', '\\', ':']) >= 0 ||
            !ModVersion.TryParse(version, out var parsed)) return new("packed", Info, version);

        var folder = $"{name}_{parsed}";
        var zip = Path.Combine(distDirectory, folder + ".zip");
        if (!File.Exists(zip)) return new("packed", Info, version);

        try
        {
            if ((File.GetAttributes(zip) & FileAttributes.ReparsePoint) != 0) return new("packed", Warn, version);
            var files = ModFiles.Enumerate(modDirectory, distDirectory);
            var packedAt = File.GetLastWriteTimeUtc(zip);
            if (files.Any(f => File.GetLastWriteTimeUtc(Path.Combine(modDirectory, f)) > packedAt))
                return new("packed", Warn, version);

            using var archive = ZipFile.OpenRead(zip);
            return new("packed", MatchesProject(archive, folder, modDirectory, files) ? Ok : Warn, version);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException)
        {
            return new("packed", Warn, version);
        }
    }

    // Deletions and files restored with their original timestamps escape the date check.
    private static bool MatchesProject(ZipArchive archive, string folder, string root, IReadOnlyList<string> files)
    {
        if (archive.Entries.Count != files.Count) return false;
        var sourceBuffer = new byte[32768];
        var packedBuffer = new byte[sourceBuffer.Length];
        foreach (var file in files)
        {
            var entry = archive.GetEntry($"{folder}/{file}");
            if (entry is null) return false;
            using var source = File.OpenRead(Path.Combine(root, file));
            if (source.Length != entry.Length) return false;
            using var packed = entry.Open();
            int count;
            while ((count = source.Read(sourceBuffer)) > 0)
            {
                packed.ReadExactly(packedBuffer.AsSpan(0, count));
                if (!sourceBuffer.AsSpan(0, count).SequenceEqual(packedBuffer.AsSpan(0, count))) return false;
            }
            if (packed.ReadByte() != -1) return false;
        }
        return true;
    }
}
