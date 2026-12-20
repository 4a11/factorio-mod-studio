using System.Text.Json;
using FactorioModStudio.Cli;
using Xunit;

namespace FactorioModStudio.Tests;

public class CliArgumentTests
{
    private static (int Code, string Out, string Err) Invoke(params string[] args)
    {
        using var output = new StringWriter();
        using var error = new StringWriter();
        var code = Program.Run(args, output, error);
        return (code, output.ToString(), error.ToString());
    }

    [Theory]
    [InlineData("--help")]
    [InlineData("-h")]
    public void PackHelpNeverWritesFiles(string option)
    {
        using var mod = Fixtures.ValidMod();
        var (code, output, error) = Invoke("pack", "-p", mod.Path, option);
        Assert.Equal(0, code);
        Assert.Contains("Usage: fmstudio", output);
        Assert.Contains("validate [mod-dir]", output);
        Assert.Empty(error);
        Assert.False(Directory.Exists(Path.Combine(mod.Path, "dist")));
    }

    [Theory]
    [InlineData("--title", "--json")]
    [InlineData("--description", "--typo")]
    [InlineData("--templte", "empty")]
    [InlineData("--dry-run", "--json")]
    [InlineData("--author", "-p")]
    public void InvalidOptionsPreventCreation(string option, string value)
    {
        using var parent = Fixtures.ValidMod();
        var (code, output, error) = Invoke("new", "example", "-o", parent.Path, option, value);
        Assert.Equal(2, code);
        Assert.Empty(output);
        Assert.Contains(option, error);
        Assert.False(Directory.Exists(Path.Combine(parent.Path, "example")));
    }

    [Theory]
    [InlineData("ui", "--port", "65536")]
    [InlineData("ui", "--workspace", "")]
    [InlineData("ui", "--mods", " ")]
    [InlineData("init", "-p", "")]
    [InlineData("pack", "--out", " ")]
    [InlineData("run", "--factorio", "")]
    [InlineData("ui", "--port", "0")]
    [InlineData("validate", "--jsoon", "example")]
    [InlineData("validate", "first", "second")]
    [InlineData("pack", "--json", "--force")]
    [InlineData("smoke", "--ticks", "0")]
    [InlineData("smoke", "--seed", "-1")]
    [InlineData("smoke", "--timeout", "wrong")]
    [InlineData("update", "--channel", "invalid")]
    [InlineData("update", "--channel", "--json")]
    [InlineData("factorio", "remove", "--all")]
    public void InvalidArgumentsReportUsageBeforeRunning(string command, string first, string second)
    {
        var (code, output, error) = Invoke(command, first, second);
        Assert.Equal(2, code);
        Assert.Empty(output);
        Assert.Contains(first.StartsWith('-') ? first : second, error);
    }

    [Fact]
    public void EmptyValidationPathIsAUsageError()
    {
        var (code, output, error) = Invoke("validate", "");
        Assert.Equal(2, code);
        Assert.Empty(output);
        Assert.Contains("path", error);
    }

    [Fact]
    public void EmptyOutputPathPreservesJsonUsageError()
    {
        var (code, output, error) = Invoke("new", "audit-demo", "-o", "", "--json");
        Assert.Equal(2, code);
        Assert.Empty(output);
        using var json = JsonDocument.Parse(error);
        Assert.Equal("usage", json.RootElement.GetProperty("kind").GetString());
        Assert.Contains("-o", json.RootElement.GetProperty("error").GetString());
    }

    [Fact]
    public void TextWithLeadingDashesSurvivesCreationAndDoesNotConsumeJsonOption()
    {
        using var parent = new TempDir();
        var (code, output, error) = Invoke("new", "audit-demo", "-o", parent.Path,
            "--title", "--[[ comment", "--description", "-- draft description", "--author", "--name with spaces", "--json");
        Assert.Equal(0, code);
        Assert.Empty(error);
        using var json = JsonDocument.Parse(output);
        Assert.Equal("audit-demo", json.RootElement.GetProperty("name").GetString());
        using var info = JsonDocument.Parse(File.ReadAllText(parent.Combine("audit-demo", "info.json")));
        Assert.Equal("--[[ comment", info.RootElement.GetProperty("title").GetString());
        Assert.Equal("-- draft description", info.RootElement.GetProperty("description").GetString());
        Assert.Equal("--name with spaces", info.RootElement.GetProperty("author").GetString());
    }

    [Fact]
    public void AddDryRunIsNeverConsumedAsTitleOrAppliedToDisk()
    {
        using var mod = Fixtures.ValidMod();
        string[] args = ["add", "chest", "demo-chest", "-p", mod.Path, "--factorio", mod.Combine("missing.exe"), "--json", "--title"];
        var files = Directory.GetFiles(mod.Path, "*", SearchOption.AllDirectories).Order().ToArray();
        var contents = files.Select(File.ReadAllBytes).ToArray();

        var missing = Invoke([.. args, "--dry-run"]);
        Assert.Equal(2, missing.Code);
        Assert.Empty(missing.Out);
        Assert.Contains("--title", missing.Err);

        var preview = Invoke([.. args, "--[[ comment", "--dry-run"]);
        Assert.Equal(0, preview.Code);
        Assert.Empty(preview.Err);
        using var json = JsonDocument.Parse(preview.Out);
        Assert.True(json.RootElement.GetProperty("dryRun").GetBoolean());
        Assert.Equal("--[[ comment", json.RootElement.GetProperty("title").GetString());
        Assert.Equal(files, Directory.GetFiles(mod.Path, "*", SearchOption.AllDirectories).Order().ToArray());
        for (var i = 0; i < files.Length; i++) Assert.Equal(contents[i], File.ReadAllBytes(files[i]));
    }

    [Fact]
    public void InitOnAFileReportsAnError()
    {
        using var mod = Fixtures.ValidMod();
        var (code, output, error) = Invoke("init", "-p", Path.Combine(mod.Path, "info.json"));
        Assert.Equal(2, code);
        Assert.Empty(output);
        Assert.Contains("info.json", error);
    }
}
