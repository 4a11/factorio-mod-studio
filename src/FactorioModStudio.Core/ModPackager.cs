using System.IO.Compression;
using System.Security.Cryptography;

namespace FactorioModStudio.Core;

public sealed record PackResult(bool Success, string? ArchivePath, ValidationResult Validation, int FileCount, long ArchiveBytes);

public static class ModPackager
{
    /// <summary>
    /// Validates the mod and, if there are no errors (or <paramref name="force"/> is set), writes
    /// <c>{name}_{version}.zip</c> into <paramref name="outputDirectory"/>. Inside the archive everything
    /// lives under a top-level folder <c>{name}_{version}/</c>, as Factorio and the mod portal expect.
    /// </summary>
    public static PackResult Pack(string modDirectory, string outputDirectory, bool force = false)
        => PackCore(modDirectory, outputDirectory, force, null, out _);

    public static PackResult PackTracked(string modDirectory, string outputDirectory, bool force, out PackedArchive? archive)
    {
        PackedArchive.CheckDirectory(outputDirectory);
        using var manifest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        return PackCore(modDirectory, outputDirectory, force, manifest, out archive);
    }

    private static PackResult PackCore(string modDirectory, string outputDirectory, bool force, IncrementalHash? manifest,
        out PackedArchive? archive)
    {
        archive = null;
        var validation = ModValidator.Validate(modDirectory);
        var info = validation.Info;

        if (info?.Name is null || !System.Text.RegularExpressions.Regex.IsMatch(info.Name, @"\A[A-Za-z0-9_\- ]+\z") ||
            !ModVersion.TryParse(info.Version, out var version))
            return new PackResult(false, null, validation, 0, 0);
        if (validation.HasErrors && !force)
            return new PackResult(false, null, validation, 0, 0);

        Directory.CreateDirectory(outputDirectory);

        var folder = $"{info.Name}_{version}";
        var archivePath = Path.GetFullPath(Path.Combine(outputDirectory, folder + ".zip"));
        var temp = Path.Combine(outputDirectory, $"{Guid.NewGuid():N}.tmp");
        var files = ModFiles.Enumerate(modDirectory, outputDirectory);

        var created = false;
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                created = true;
                using var zip = new ZipArchive(stream, ZipArchiveMode.Create);
                foreach (var relative in files)
                {
                    var source = Path.Combine(modDirectory, relative.Replace('/', Path.DirectorySeparatorChar));
                    var entry = zip.CreateEntry($"{folder}/{relative}", CompressionLevel.Optimal);
                    entry.LastWriteTime = ClampZipTime(File.GetLastWriteTime(source));

                    using var input = File.OpenRead(source);
                    using var output = entry.Open();
                    if (manifest is null) input.CopyTo(output);
                    else
                    {
                        using var hash = SHA256.Create();
                        using var copy = new CryptoStream(output, hash, CryptoStreamMode.Write, leaveOpen: true);
                        input.CopyTo(copy);
                        copy.FlushFinalBlock();
                        PackedArchive.AddFile(manifest, relative, hash.Hash!);
                    }
                }
            }

            if (manifest is not null)
            {
                using var completed = File.OpenRead(temp);
                archive = new PackedArchive(Path.GetFileName(archivePath), Convert.ToHexString(SHA256.HashData(completed)),
                    Convert.ToHexString(manifest.GetHashAndReset()));
            }
            File.Move(temp, archivePath, overwrite: true);
        }
        finally
        {
            if (created && File.Exists(temp)) File.Delete(temp);
        }

        return new PackResult(true, archivePath, validation, files.Count, new FileInfo(archivePath).Length);
    }

    private static DateTimeOffset ClampZipTime(DateTime time)
    {
        var min = new DateTime(1980, 1, 1);
        var max = new DateTime(2107, 12, 31, 23, 59, 58);
        return time < min ? min : time > max ? max : time;
    }
}
