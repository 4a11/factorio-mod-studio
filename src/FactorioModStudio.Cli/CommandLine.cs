namespace FactorioModStudio.Cli;

/// <summary>Tiny argument parser: positional values plus <c>--name value</c> options and <c>--flag</c> switches.</summary>
internal sealed class CommandLine
{
    // Validate before dispatch. Ignoring a mistyped switch can turn a preview into a write.
    private static readonly HashSet<string> ValuedOptions = new(StringComparer.Ordinal)
    {
        "--project", "-p", "--out", "-o", "--factorio", "--ticks", "--timeout", "--seed", "--port", "--mods", "--workspace",
        "--template", "--title", "--author", "--description", "--factorio-version", "--content", "--color", "--channel",
        "--notes", "--category", "--date"
    };

    private readonly Dictionary<string, string?> _options = new(StringComparer.Ordinal);

    public List<string> Positional { get; } = new();

    public static CommandLine Parse(IEnumerable<string> args)
    {
        var parsed = new CommandLine();
        using var enumerator = args.GetEnumerator();

        while (enumerator.MoveNext())
        {
            var arg = enumerator.Current;
            if (!arg.StartsWith('-') || arg == "-")
            {
                parsed.Positional.Add(arg);
            }
            else if (ValuedOptions.Contains(arg))
            {
                if (!enumerator.MoveNext() || LooksLikeOption(arg, enumerator.Current))
                    throw new Core.FmsException($"Option {arg} needs a value.");
                if (arg is "--project" or "-p" or "--out" or "-o" or "--workspace" or "--mods" or "--factorio"
                    && string.IsNullOrWhiteSpace(enumerator.Current))
                    throw new Core.FmsException($"Option {arg} needs a non-empty path.");
                parsed._options[arg] = enumerator.Current;
            }
            else
            {
                parsed._options[arg] = null;
            }
        }

        return parsed;
    }

    private static bool LooksLikeOption(string option, string value)
    {
        if (!value.StartsWith("--", StringComparison.Ordinal)) return value is "-p" or "-o" or "-v" or "-h";
        // A text field can start with a Lua comment. Keep flag-shaped tokens (including typos) reserved.
        if (option is not ("--title" or "--author" or "--description" or "--notes")) return true;
        return value.Length > 2 && char.IsAsciiLetterOrDigit(value[2]) && !value.Any(char.IsWhiteSpace);
    }

    public void Validate(string command)
    {
        var subcommand = command == "factorio" ? Positional.FirstOrDefault() : null;
        var maxArguments = command switch
        {
            "new" or "add" when Has("--list") => 0,
            "add" => 2,
            "factorio" when subcommand is "install" or "remove" => 2,
            "factorio" or "validate" or "prepare" or "run" or "log" or "smoke" or "bump" => 1,
            "init" or "pack" or "update" or "ui" => 0,
            // new and add have their own usage messages, including JSON errors.
            _ => int.MaxValue
        };
        if (Positional.Count > maxArguments)
            throw new Core.FmsException($"Unexpected argument \"{Positional[maxArguments]}\" for {command}.");
        if (command == "validate" && Positional.Count == 1 && string.IsNullOrWhiteSpace(Positional[0]))
            throw new Core.FmsException("validate needs a non-empty mod path.");

        foreach (var option in _options.Keys)
        {
            var supported = option switch
            {
                "-p" or "--project" => command is not ("log" or "update"),
                "-o" or "--out" => command is "pack" or "new",
                "--factorio" => command is "new" or "add" or "run" or "smoke" or "ui",
                "--json" => command is "new" or "add" or "validate" or "log" or "smoke" or "update" or "bump"
                    || command == "factorio" && subcommand is null or "available" or "install",
                "--list" or "--title" => command is "new" or "add",
                "--template" or "--author" or "--description" or "--factorio-version" or "--content" => command == "new",
                "--color" => command == "add",
                "--dry-run" => command is "add" or "bump",
                "--notes" or "--category" or "--date" => command == "bump",
                "--ci" => command == "init",
                "--pack" => command == "smoke",
                "--all" => subcommand == "available",
                "--game" => subcommand is "install" or "remove",
                "--force" => command == "pack",
                "--try" => command == "run",
                "--install" => command is "smoke" or "run", // run explains why the headless server cannot play
                "--ticks" or "--seed" or "--timeout" => command == "smoke",
                "--verbose" or "-v" => command == "log",
                "--check" or "--channel" => command == "update",
                "--port" or "--mods" or "--workspace" or "--no-browser" or "--create-workspace" => command == "ui",
                _ => false
            };
            if (!supported)
                throw new Core.FmsException($"Unknown or unsupported option {option} for {command}. Run `fmstudio help`.");
        }
    }

    public bool Has(params string[] names) => names.Any(_options.ContainsKey);

    public string? Get(params string[] names) =>
        names.Select(n => _options.TryGetValue(n, out var v) ? v : null).FirstOrDefault(v => v is not null);

    public int? GetInt(string name, params string[] aliases)
    {
        var text = Get(new[] { name }.Concat(aliases).ToArray());
        if (text is null) return null;
        return int.TryParse(text, out var value) && value > 0
            ? value
            : throw new Core.FmsException($"{name} expects a positive whole number, got \"{text}\".");
    }
}
