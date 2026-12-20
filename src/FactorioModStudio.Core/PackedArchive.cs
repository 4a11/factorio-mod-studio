using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace FactorioModStudio.Core;

/// <summary>Identity of the actual bytes emitted by ModPackager, independent of file dates.</summary>
public sealed record PackedArchive(string Name, string Sha256, string Sources)
{
    internal static void AddFile(IncrementalHash manifest, string relative, byte[] digest)
    {
        manifest.AppendData(Encoding.UTF8.GetBytes(relative));
        manifest.AppendData([0]);
        manifest.AppendData(digest);
    }

    public bool MatchesSources(string directory, string dist)
    {
        using var manifest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        foreach (var path in ModFiles.Enumerate(directory, dist))
        {
            using var input = File.OpenRead(Path.Combine(directory, path));
            AddFile(manifest, path, SHA256.HashData(input));
        }
        return Convert.ToHexString(manifest.GetHashAndReset()) == Sources;
    }

    internal static void CheckDirectory(string directory)
    {
        var folder = new DirectoryInfo(directory);
        if (folder.LinkTarget != null || (folder.Exists && folder.Attributes.HasFlag(FileAttributes.ReparsePoint)))
            throw new FmsException("Linked archive directories are not supported.");
    }

    public FileStream OpenVerified(string directory)
    {
        CheckDirectory(directory);
        if (Name is null || !Regex.IsMatch(Name, @"\A[A-Za-z0-9_ -]+_\d+\.\d+\.\d+\.zip\z", RegexOptions.CultureInvariant))
            throw new FmsException("Invalid archive name.");
        var file = new FileInfo(Path.Combine(directory, Name));
        if (!file.Exists || file.LinkTarget != null || file.Attributes.HasFlag(FileAttributes.ReparsePoint))
            throw new FileNotFoundException("ZIP missing or linked. Rebuild the archive.");
        var stream = file.OpenRead();
        try
        {
            if (Convert.ToHexString(SHA256.HashData(stream)) != Sha256)
                throw new FmsException("ZIP SHA-256 mismatch. Rebuild the archive.");
            stream.Position = 0;
            return stream;
        }
        catch { stream.Dispose(); throw; }
    }

    public ModInfo ReadInfo(string dist)
    {
        using var stream = OpenVerified(dist);
        using var zip = new ZipArchive(stream, ZipArchiveMode.Read);
        var entry = zip.GetEntry(Name[..^4] + "/info.json");
        if (entry is null || entry.Length > 2 * 1024 * 1024) throw new FmsException("Invalid info.json in ZIP.");
        using var reader = new StreamReader(entry.Open());
        var info = ModInfo.Parse(reader.ReadToEnd());
        if (!ModVersion.TryParse(info.Version, out var version) || $"{info.Name}_{version}.zip" != Name)
            throw new FmsException("ZIP identity does not match info.json.");
        return info;
    }

    internal void CopyTo(string dist, string mods)
    {
        using var source = OpenVerified(dist);
        using (var destination = new FileStream(Path.Combine(mods, Name), FileMode.CreateNew, FileAccess.Write))
            source.CopyTo(destination);
    }
}
