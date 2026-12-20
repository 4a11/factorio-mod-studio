using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace FactorioModStudio.Core;

public sealed record LaunchSelection(string Profile, string[] Mods, string Save, bool IncludeGameSaves = false);
public sealed record LaunchSave(string Id, string Name);

/// <summary>Read-only inputs for the studio's isolated launches. No client-supplied paths or arguments.</summary>
public sealed class LaunchPlan
{
    private readonly ProjectContext _project;
    private readonly ModInfo _info;
    private readonly List<AvailableMod> _available;
    private readonly string? _data;
    private readonly string? _version;
    private readonly Dictionary<string, string> _saves = new();
    public IEnumerable<string> Profiles => _project.Config.Profiles.Keys.Prepend("default").Distinct();
    public IEnumerable<LaunchSave> Saves => _saves.Select(kv => new LaunchSave(kv.Key,
        (kv.Key.StartsWith('G') ? "Factorio / " : "") + Path.GetFileName(kv.Value)));
    public IEnumerable<string> Extras => _available.Select(m => m.Name).Concat(_bundled.Keys.Where(n => n is not "base" and not "core"))
        .Distinct().Order(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, AvailableMod> _bundled;

    public LaunchPlan(ProjectContext project, string directory, IEnumerable<string> sources, string? executable, string? version,
        bool includeGameSaves = false)
        : this(project, ModInfo.Load(Path.Combine(directory, "info.json")), sources, executable, version, includeGameSaves) { }

    public LaunchPlan(ProjectContext project, ModInfo info, IEnumerable<string> sources, string? executable, string? version,
        bool includeGameSaves = false)
    {
        _project = project;
        _info = info;
        if (!ValidName(_info.Name) || !ModVersion.TryParse(_info.Version, out _)) throw new FmsException("Invalid mod name or version.");
        _data = GameDataDump.DataDirectoryFor(executable);
        _version = version;
        _bundled = _data is null ? new() : ModSource.Scan(_data).Where(m => DependencyResolver.IsBundled(m.Name) || m.Name == "recycler")
            .DistinctBy(m => m.Name).ToDictionary(m => m.Name);
        _available = sources.Distinct().Where(NotLink).SelectMany(ModSource.Scan)
            .Where(m => ValidName(m.Name) && m.Name != _info.Name && !IsGame(m.Name)
                && NotLink(m.Path) && !m.InvalidDependencies &&
                (m.GameVersion is null || FactorioInstallations.VersionMatches(version ?? _info.FactorioVersion, m.GameVersion)))
            .ToList();
        var saves = project.ResolvePath("saves");
        AddSaves(saves, "");
        if (includeGameSaves && executable is not null && FactorioLog.CurrentLogPath(executable) is { } log)
        {
            var folder = Path.Combine(Path.GetDirectoryName(log)!, "saves");
            if (folder != saves) AddSaves(folder, "G");
        }
    }

    private void AddSaves(string folder, string prefix)
    {
        if (!Directory.Exists(folder) || !NotLink(folder)) return;
        foreach (var path in Directory.EnumerateFiles(folder).Order(StringComparer.OrdinalIgnoreCase))
            if (path.EndsWith(".zip", StringComparison.OrdinalIgnoreCase) && NotLink(path))
                _saves[prefix + Key(path)] = path;
    }

    public string? ConfiguredId(ProfileConfig config) => config.Save is { Length: > 0 } path
        ? _saves.FirstOrDefault(e => e.Value == _project.ResolvePath(path)).Key : null;

    private static bool ValidName(string? name) => name is not null && Regex.IsMatch(name, @"\A[A-Za-z0-9_ -]+\z") && !string.IsNullOrWhiteSpace(name);
    private static bool NotLink(string path) => (!File.Exists(path) && !Directory.Exists(path))
        ? new FileInfo(path).LinkTarget is null : !File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint);
    private static string Key(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)))[..20];

    public ProfileConfig Select(LaunchSelection input, bool quick)
    {
        var original = _project.GetProfile(input.Profile);
        var missing = input.Mods.Except(Extras).ToList();
        if (missing.Count > 0) throw new FmsException("Extra mod unavailable: " + string.Join(", ", missing));
        var save = (quick ? "none" : input.Save) switch
        {
            "none" => null,
            "profile" => original.Save,
            _ => _saves.TryGetValue(input.Save, out var path) ? path : throw new FmsException("Unknown save.")
        };
        if (original.Args.Any(a => a is not ("--disable-audio" or "--fullscreen" or "--windowed" or "--disable-migration-window" or "--disable-prototype-history")))
            throw new FmsException("This profile has arguments that cannot be used in an isolated launch.");
        if (!string.IsNullOrEmpty(save))
        {
            save = _project.ResolvePath(save);
            if (!File.Exists(save) || !NotLink(save) || !save.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
                throw new FmsException($"Save unavailable: {Path.GetFileName(save)}");
            using var archive = ZipFile.OpenRead(save);
            if (!archive.Entries.Any(e => e.Length > 0 && Regex.IsMatch(e.FullName, @"\A[^/]+/level\.dat(?:0|\.zip)?\z")))
                throw new FmsException($"Invalid Factorio save: {Path.GetFileName(save)}");
        }
        return new ProfileConfig { Args = [..original.Args], Mods = [..original.Mods.Concat(input.Mods).Distinct()], Save = save };
    }

    private bool IsGame(string name) => DependencyResolver.IsBundled(name) || _bundled.ContainsKey(name);

    public DependencyResolution Resolve(ProfileConfig profile)
    {
        var result = DependencyResolver.Resolve(_info, _available, profile.Mods, CheckGame, IsGame);
        if (result.Error is not null) throw new FmsException(result.Error);
        var bundled = Expand(result.Bundled);
        return result with { Bundled = bundled.ToList() };
    }

    private HashSet<string> Expand(IEnumerable<string> names)
    {
        var enabled = new HashSet<string>(names);
        var queue = new Queue<string>(enabled);
        while (queue.TryDequeue(out var name))
            if (_bundled.TryGetValue(name, out var mod))
                foreach (var dep in mod.Dependencies.Where(d => d.Kind is DependencyKind.Required or DependencyKind.NoLoadOrder))
                    if (dep.Name is not ("base" or "core") && IsGame(dep.Name) && enabled.Add(dep.Name)) queue.Enqueue(dep.Name);
        return enabled;
    }

    private string? CheckGame(IReadOnlyList<Dependency> requirements)
    {
        var enabled = Expand(requirements.Where(d => d.Kind is DependencyKind.Required or DependencyKind.NoLoadOrder)
            .Select(d => d.Name).Where(IsGame));
        enabled.UnionWith(["base", "core"]);
        foreach (var name in enabled)
        {
            var found = _bundled.TryGetValue(name, out var bundled);
            if (!found && _data is not null && name is not "base" and not "core") return $"Missing DLC: {name}";
            var version = found ? bundled!.Version : ModVersion.TryParse(_version, out var v) ? v : (ModVersion?)null;
            foreach (var dep in requirements.Where(d => d.Name == name))
            {
                if (version is null && dep.Operator is not null) continue;
                if ((dep.Kind == DependencyKind.Incompatible) == dep.IsSatisfiedBy(version ?? default))
                    return $"Conflict: {dep} ({name} {version})";
            }
        }
        return null;
    }

    public PreparedProfile Prepare(ProjectContext context, string profileName, ProfileConfig profile)
        => Prepare(context, profileName, profile, null);

    public PreparedProfile Prepare(ProjectContext context, string profileName, ProfileConfig profile, PackedArchive? archive)
    {
        if (_data is null) throw new FmsException("Cannot isolate this launch: Factorio data folder not found.");
        var resolved = Resolve(profile);
        var folder = Path.Combine(context.ProfilesDirectory, profileName);
        if (!NotLink(context.StateDirectory) || !NotLink(context.ProfilesDirectory) || !NotLink(folder))
            throw new FmsException("Linked profile folders are not supported.");
        if (Directory.Exists(folder)) CheckTree(folder);
        var prepared = ProfileBuilder.Prepare(context, profileName, resolved, _bundled.ContainsKey("recycler"),
            archive, archive is null ? null : _info);
        if (profile.Save is { Length: > 0 } source)
        {
            var target = Path.Combine(folder, "selected-save.zip");
            var staging = Path.Combine(folder, Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                File.Copy(source, staging);
                File.Move(staging, target, true);
            }
            finally { if (File.Exists(staging)) File.Delete(staging); }
            profile.Save = target;
        }
        return prepared;
    }

    private static void CheckTree(string folder)
    {
        foreach (var item in Directory.EnumerateFileSystemEntries(folder))
        {
            if (!NotLink(item)) throw new FmsException("Linked files in launch profile.");
            if (Directory.Exists(item)) CheckTree(item);
        }
    }
}
