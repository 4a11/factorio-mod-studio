using System.Security.Cryptography;
using System.Text;

namespace FactorioModStudio.Core;

/// <summary>One revision of the release files, shared by Desktop, the web UI and the CLI.</summary>
public sealed class ReleaseFiles
{
    private const int Limit = 2 * 1024 * 1024;
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private readonly string _root;
    private readonly Source _info;
    private readonly Source _log;

    public ReleaseDraft Draft { get; }
    public string Revision { get; }
    public bool CreatesLog => _log.Bytes is null;
    public bool InfoChanged(ReleaseEdit edit) => edit.Info != _info.Text;
    public bool LogChanged(ReleaseEdit edit) => edit.Changelog != _log.Text;

    public ReleaseFiles(string root, string? expectedRevision = null)
    {
        _root = Path.GetFullPath(root);
        _info = Read(_root, "info.json");
        _log = Read(_root, "changelog.txt");
        Revision = Tag(_info.Bytes, _log.Bytes);
        if (expectedRevision != null && Revision != expectedRevision) throw new FmsException("conflict");
        if (_info.Bytes is null) throw new FmsException("version");
        Draft = new ReleaseDraft(_info.Text, _log.Text);
    }

    public string Preview(ReleaseEdit edit)
    {
        var (info, log) = Encode(edit);
        return Tag(info, log);
    }

    public void Apply(ReleaseEdit edit)
    {
        var (info, log) = Encode(edit);
        Commit(_root, _info, info, _log, log);
    }

    private (byte[] Info, byte[] Log) Encode(ReleaseEdit edit)
    {
        var info = _info.Encode(edit.Info);
        var log = _log.Encode(edit.Changelog);
        if (info.Length > Limit || log.Length > Limit) throw new FmsException("large");
        return (info, log);
    }

    private static string TextTag(byte[] bytes) => $"\"{Convert.ToHexString(SHA256.HashData(bytes))}\"";

    private static string Tag(byte[]? info, byte[]? log) =>
        (info is null ? "-" : TextTag(info)) + ":" + (log is null ? "-" : TextTag(log));

    private sealed record Source(string Path, byte[]? Bytes)
    {
        private bool Bom => Bytes is not null && Bytes.AsSpan().StartsWith(Encoding.UTF8.Preamble);
        public string Text => Bytes is null ? "" : Utf8.GetString(Bytes.AsSpan(Bom ? 3 : 0));
        public byte[] Encode(string value) => Bom ? [.. Encoding.UTF8.Preamble, .. Utf8.GetBytes(value)] : Utf8.GetBytes(value);
    }

    private static Source Read(string root, string name)
    {
        var path = Path.Combine(root, name);
        if (new FileInfo(path).LinkTarget is not null ||
            Directory.Exists(path) || (File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0)
            throw new FmsException("readOnly");
        if (!File.Exists(path)) return new(path, null);
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) throw new FmsException("readOnly");
        if (new FileInfo(path).Length > Limit) throw new FmsException("large");
        var data = File.ReadAllBytes(path);
        if (data.Length > Limit) throw new FmsException("large");
        return new(path, data);
    }

    // Stage both files before replacing either. Restore the original changelog if the version cannot be committed.
    private static void Commit(string root, Source info, byte[] nextInfo, Source log, byte[] nextLog)
    {
        bool changeInfo = !nextInfo.AsSpan().SequenceEqual(info.Bytes);
        bool changeLog = !nextLog.AsSpan().SequenceEqual(log.Bytes);
        var stagedInfo = Path.Combine(root, $".release-{Guid.NewGuid():N}.tmp");
        var stagedLog = Path.Combine(root, $".release-{Guid.NewGuid():N}.tmp");
        var backup = Path.Combine(root, $".release-{Guid.NewGuid():N}.tmp");
        try
        {
            if (changeInfo) File.WriteAllBytes(stagedInfo, nextInfo);
            if (changeLog) File.WriteAllBytes(stagedLog, nextLog);
            if (Tag(Read(root, "info.json").Bytes, Read(root, "changelog.txt").Bytes) != Tag(info.Bytes, log.Bytes))
                throw new FmsException("conflict");
            if (changeLog)
            {
                if (log.Bytes is null) File.Move(stagedLog, log.Path);
                else File.Replace(stagedLog, log.Path, backup);
            }
            try
            {
                if (changeInfo) File.Move(stagedInfo, info.Path, overwrite: true);
            }
            catch (Exception ex) when (changeLog && ex is IOException or UnauthorizedAccessException)
            {
                try
                {
                    if (log.Bytes is null) File.Delete(log.Path);
                    else File.Move(backup, log.Path, overwrite: true);
                }
                catch (Exception undo) when (undo is IOException or UnauthorizedAccessException)
                {
                    throw new FmsException("rollback", undo);
                }
                throw;
            }
            if (File.Exists(backup)) File.Delete(backup);
        }
        finally
        {
            if (File.Exists(stagedInfo)) File.Delete(stagedInfo);
            if (File.Exists(stagedLog)) File.Delete(stagedLog);
        }
    }
}
