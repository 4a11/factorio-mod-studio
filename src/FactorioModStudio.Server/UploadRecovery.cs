using System.Text.Json;
using FactorioModStudio.Core;

namespace FactorioModStudio.Server;

// Contains the reviewed release, never the HTTP request, API key or temporary upload URL.
internal sealed record UploadAttempt(HistoryEntry Entry, string SmokeId, string Checksum, PortalListing? Listing)
{
    internal string Id => Entry.Id;
    internal PackedArchive Zip => Entry.Archive!;
    internal UploadReceipt Receipt => Entry.Upload!;

    internal void Validate(bool simulated)
    {
        if (Entry is null || Id is not { Length: 32 } || SmokeId is not { Length: 32 } || Entry.PackId is not { Length: 32 } ||
            Receipt is null || Receipt.Simulated != simulated || Receipt.Mod is not { Length: > 0 } ||
            Receipt.Outcome != UploadOutcome.Uncertain || Entry.State != JobState.Failed || Entry.Issues == null ||
            Entry.Kind != (Listing == null ? JobKind.Upload : JobKind.Publish) || Listing?.InvalidField() != null ||
            !ModVersion.TryParse(Entry.ModVersion, out var version) || Checksum is not { Length: 40 } || !Checksum.All(Uri.IsHexDigit) ||
            Zip is not { Sha256.Length: 64, Sources.Length: 64 } || Zip.Name != $"{Receipt.Mod}_{version}.zip")
            throw new InvalidDataException();
        PortalUpload.Page(Receipt.Mod);
    }

    internal string Integrity(BuildJobs jobs, string id)
    {
        try { using var file = Zip.OpenVerified(jobs.DistDirectory); }
        catch (FileNotFoundException) { return "missing"; }
        catch (DirectoryNotFoundException) { return "missing"; }
        catch (Exception ex) when (ex is IOException or FmsException or UnauthorizedAccessException) { return "invalid"; }
        var entries = jobs.History.Read(id).Entries;
        var pack = entries.FirstOrDefault(e => e.Id == Entry.PackId && e.Archive == Zip && BuildApi.IsPack(e));
        return pack is { Errors: 0 } && BuildApi.LastTest(entries, pack) is
            { State: JobState.Succeeded, Errors: 0, PreflightOnly: false } run && run.Id == SmokeId ? "ok" : "untested";
    }

    internal HistoryEntry Result(UploadOutcome outcome, DateTime started, bool original) => Entry with
    {
        Id = original ? Id : Guid.NewGuid().ToString("N"),
        StartedAt = started,
        DurationMs = (long)(DateTime.UtcNow - started).TotalMilliseconds,
        State = outcome == UploadOutcome.Confirmed ? JobState.Succeeded : JobState.Failed,
        Upload = Receipt with { Outcome = outcome }
    };
}

// A single unresolved send per project, mod and mode. The OS releases the lease if Studio exits.
internal sealed class UploadRecovery(string folder, bool simulated)
{
    private string PathName => Path.Combine(folder, simulated ? "upload-demo.pending" : "upload.pending");

    internal FileStream? TryAcquire()
    {
        Directory.CreateDirectory(folder);
        var path = PathName + ".lock";
        if (new FileInfo(path).LinkTarget != null) throw new InvalidDataException();
        try { return File.Open(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
        catch (IOException) { return null; }
    }

    internal UploadAttempt? Read()
    {
        var file = new FileInfo(PathName);
        if (file.LinkTarget != null) throw new InvalidDataException();
        if (!file.Exists) return null;
        if (file.Length > 2 * 1024 * 1024) throw new InvalidDataException();
        using var stream = file.Open(FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        var attempt = JsonSerializer.Deserialize<UploadAttempt>(stream) ?? throw new InvalidDataException();
        attempt.Validate(simulated);
        return attempt;
    }

    internal void Save(UploadAttempt attempt)
    {
        attempt.Validate(simulated);
        var temp = PathName + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(stream, attempt);
                if (stream.Length > 2 * 1024 * 1024) throw new InvalidDataException();
                stream.Flush(true);
            }
            File.Move(temp, PathName);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    internal void Clear() => File.Delete(PathName);
}
