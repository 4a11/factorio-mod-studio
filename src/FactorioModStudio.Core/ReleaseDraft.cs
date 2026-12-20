using System.Globalization;
using System.Text;
using System.Text.Json;

namespace FactorioModStudio.Core;

public sealed record ReleaseChoice(string Kind, string Version, string? ExistingBody);
public sealed record ReleaseEdit(string Info, string Changelog, string Version, string? PreviousEntry, string Entry);

/// <summary>One snapshot of the two editable files. Planning a release never writes to the project.</summary>
public sealed class ReleaseDraft
{
    private readonly string _info;
    private readonly string _log;
    private readonly int _start, _end;
    private readonly Dictionary<string, (int Start, int End, string Body)> _entries = new(StringComparer.Ordinal);

    public string Current { get; }
    public string? FactorioVersion { get; }
    public IReadOnlyList<ReleaseChoice> Choices { get; }

    public ReleaseDraft(string info, string changelog)
    {
        _info = info;
        _log = changelog;
        var mod = ModInfo.Parse(info);
        if (!ModVersion.TryParse(mod.Version, out var version)) throw new FmsException("version");
        Current = mod.Version!;
        FactorioVersion = mod.FactorioVersion;

        // Change just the top-level string token. Preserve unrelated formatting, escapes and nested versions.
        var bytes = Encoding.UTF8.GetBytes(info);
        var reader = new Utf8JsonReader(bytes);
        while (reader.Read())
        {
            if (reader.CurrentDepth != 1 || reader.TokenType != JsonTokenType.PropertyName || !reader.ValueTextEquals("version")) continue;
            if (_end != 0 || !reader.Read() || reader.TokenType != JsonTokenType.String) throw new FmsException("version");
            _start = Encoding.UTF8.GetCharCount(bytes, 0, (int)reader.TokenStartIndex);
            _end = Encoding.UTF8.GetCharCount(bytes, 0, (int)reader.BytesConsumed);
        }

        var lines = changelog.Split('\n');
        var parsed = Changelog.Parse(lines);
        if (parsed.SeparatorsWithoutVersion.Count != 0 || parsed.DuplicateEntries.Any() ||
            lines.Count(l => l.TrimStart().StartsWith("Version:", StringComparison.Ordinal)) != parsed.Entries.Count)
            throw new FmsException("malformed");
        var offsets = new int[lines.Length + 1];
        for (var i = 0; i < lines.Length; i++) offsets[i + 1] = Math.Min(changelog.Length, offsets[i] + lines[i].Length + 1);
        for (var i = 0; i < parsed.Entries.Count; i++)
        {
            var entry = parsed.Entries[i];
            var end = i + 1 == parsed.Entries.Count ? changelog.Length : offsets[parsed.Entries[i + 1].Line - 2];
            var body = changelog[offsets[entry.Line]..end].TrimEnd('\r', '\n').Replace("\r\n", "\n");
            if (!ModVersion.TryParse(entry.Version, out var number) ||
                !_entries.TryAdd(number.ToString(), (offsets[entry.Line - 2], end, body)))
                throw new FmsException("malformed");
        }

        var choices = new List<ReleaseChoice>();
        void Add(string kind, ModVersion next)
        {
            var value = next.ToString();
            choices.Add(new(kind, kind == "current" ? Current : value, _entries.TryGetValue(value, out var e) ? e.Body : null));
        }
        if (version.Patch < ushort.MaxValue) Add("patch", version with { Patch = version.Patch + 1 });
        if (version.Minor < ushort.MaxValue) Add("minor", new(version.Major, version.Minor + 1, 0));
        if (version.Major < ushort.MaxValue) Add("major", new(version.Major + 1, 0, 0));
        Add("current", version);
        Choices = choices;
    }

    public ReleaseEdit Plan(string kind, string notes, string? category, string? date)
    {
        var choice = Choices.SingleOrDefault(c => c.Kind == kind) ?? throw new FmsException("version");
        var body = notes.Replace("\r\n", "\n").TrimEnd('\n');
        if (body.Contains('\r') || body.Contains('\0')) throw new FmsException("format");
        if (choice.ExistingBody is null)
        {
            if (category is not ("Changes" or "Features" or "Bugfixes" or "Balancing" or "Graphics" or "Optimizations"))
                throw new FmsException("format");
            if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
                throw new FmsException("date");
            var bullets = body.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(s => s.StartsWith("- ", StringComparison.Ordinal) ? s[2..].Trim() : s);
            body = $"Date: {date}\n  {category}:\n" + string.Join('\n', bullets.Select(s => "    - " + s));
        }
        ValidateBody(body);

        var newline = _log.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n";
        var section = $"{new string('-', Changelog.StandardSeparatorLength)}\nVersion: {choice.Version}\n{body}".Replace("\n", newline);
        string? previous = null;
        string updated;
        if (_entries.TryGetValue(ModVersion.Parse(choice.Version).ToString(), out var old))
        {
            var original = _log[old.Start..old.End];
            previous = original.TrimEnd('\r', '\n');
            if (old.Body == body) section = previous;
            updated = _log[..old.Start] + section + original[previous.Length..] + _log[old.End..];
        }
        else updated = section + newline + _log;
        var json = Current == choice.Version ? _info : _info[.._start] + JsonSerializer.Serialize(choice.Version) + _info[_end..];
        return new(json, updated, choice.Version, previous, section);
    }

    private static void ValidateBody(string body)
    {
        bool first = true, category = false, hasItem = false;
        foreach (var line in body.Split('\n'))
        {
            var text = line.Trim();
            if (text.Length == 0) continue;
            if (first && line.StartsWith("Date: ", StringComparison.Ordinal) && text.Length > 5)
            {
                first = false;
                continue;
            }
            first = false;
            if (line.StartsWith("  ", StringComparison.Ordinal) && !char.IsWhiteSpace(line[2]) &&
                text.Length > 1 && text.EndsWith(':') && text != "Version:")
            {
                if (category && !hasItem) throw new FmsException("format");
                category = true;
                hasItem = false;
            }
            else if (category && line.StartsWith("    - ", StringComparison.Ordinal) && text.Any(c => c != '-' && !char.IsWhiteSpace(c)))
                hasItem = true;
            else if (!hasItem || !line.StartsWith("      ", StringComparison.Ordinal) ||
                     text.StartsWith("Version:", StringComparison.Ordinal) || text.All(c => c == '-'))
                throw new FmsException("format");
        }
        if (!hasItem) throw new FmsException("format");
    }
}
