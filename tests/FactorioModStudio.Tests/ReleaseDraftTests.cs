using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using FactorioModStudio.Core;
using FactorioModStudio.Server;
using Xunit;

namespace FactorioModStudio.Tests;

public class ReleaseDraftTests
{
    private const string Date = "2026-12-19";
    private static readonly string Rule = new('-', 99);
    private static readonly string Original = Rule + "\r\nVersion: 1.2.3\r\nDate: 2026-12-18\r\n  Changes:\r\n    - First.\r\n";

    [Fact]
    public void Plan_ReplacesOnlyVersionAndPrependsOneSection()
    {
        var info = Fixtures.ValidInfo.Replace("\"name\"", "\"custom\":{\"version\":\"9.9.9\",\"text\":\"Медь\"}, \"name\"");
        var draft = new ReleaseDraft(info, Original);
        Assert.Equal(new[] { "1.2.4", "1.3.0", "2.0.0", "1.2.3" }, draft.Choices.Select(c => c.Version));
        var edit = draft.Plan("minor", "Медь\n\n- Fix", "Bugfixes", Date);
        Assert.Equal(info.Replace("1.2.3", "1.3.0"), edit.Info);
        Assert.Equal(Rule + "\r\nVersion: 1.3.0\r\nDate: " + Date + "\r\n  Bugfixes:\r\n    - Медь\r\n    - Fix\r\n" + Original, edit.Changelog);
        Assert.Null(edit.PreviousEntry);
    }

    [Fact]
    public void Current_KeepsOtherEntriesAndAvoidsDuplicates()
    {
        var log = Original + "\r\n" + Original.Replace("1.2.3", "1.2.2").TrimEnd();
        var draft = new ReleaseDraft(Fixtures.ValidInfo, log);
        var body = draft.Choices.Single(c => c.Kind == "current").ExistingBody!;
        Assert.Equal(log, draft.Plan("current", body, null, null).Changelog);
        var edit = draft.Plan("current", body.Replace("First.", "Second."), null, null);
        Assert.Equal(Fixtures.ValidInfo, edit.Info);
        Assert.Equal(Original.TrimEnd(), edit.PreviousEntry);
        Assert.Equal(Original.Replace("First.", "Second.") + log[Original.Length..], edit.Changelog);
        Assert.Throws<FmsException>(() => draft.Plan("current", body + "\nVersion: 2.0.0", null, null));
        Assert.Throws<FmsException>(() => draft.Plan("current", body + "\ninvalid line", null, null));
    }

    [Fact]
    public void InvalidOrAmbiguousInput_IsRejected()
    {
        Assert.Throws<FmsException>(() => new ReleaseDraft(Fixtures.ValidInfo, Original + Original));
        Assert.Throws<FmsException>(() => new ReleaseDraft(Fixtures.ValidInfo, "Version: 1.2.3"));
        var draft = new ReleaseDraft(Fixtures.ValidInfo.Replace("1.2.3", "65535.65535.65535"), "");
        Assert.Equal("current", Assert.Single(draft.Choices).Kind);
        Assert.Throws<FmsException>(() => draft.Plan("patch", "Fix", "Changes", Date));
        Assert.Throws<FmsException>(() => draft.Plan("current", "Fix", "Changes", "2026-02-29"));
        Assert.Throws<FmsException>(() => draft.Plan("current", " - ", "Changes", Date));
        Assert.Throws<FmsException>(() => draft.Plan("current", "", "Changes", Date));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Api_PreviewIsReadOnlyAndApplyRequiresExactDraft(bool hasLog)
    {
        using var mod = Fixtures.ValidMod();
        using var installed = new TempDir();
        Fixtures.WriteModZip(installed.Path, "read-only", "1.0.0");
        var info = mod.Combine("info.json");
        var log = mod.Combine("changelog.txt");
        File.WriteAllText(info, Fixtures.ValidInfo, Encoding.UTF8);
        if (hasLog) File.WriteAllText(log, Original, Encoding.UTF8);
        else File.Delete(log);
        var originalInfo = File.ReadAllBytes(info);
        await using var server = await UiServer.StartAsync(new ProjectContext(mod.Path, new ProjectConfig(), configFileExists: false),
            new UiOptions(Port: 0, ExtraModFolders: new[] { installed.Path }));
        using var http = new HttpClient { BaseAddress = new Uri(server.Url) };
        var mods = (await http.GetFromJsonAsync<JsonElement[]>("/api/mods"))!;
        string Route(string name) => "/api/mods/" + mods.Single(m => m.GetProperty("name").GetString() == name).GetProperty("id").GetString() + "/release";
        var route = Route("my-mod");
        var revision = (await http.GetFromJsonAsync<JsonElement>(route)).GetProperty("revision").GetString();
        object Input(string? preview = null, string notes = "Медь") => new { revision, kind = "patch", notes, date = Date, category = "Changes", preview };
        async Task<HttpStatusCode> Apply(object body) => (await http.PostAsJsonAsync(route + "/apply", body)).StatusCode;
        Assert.Equal(HttpStatusCode.Forbidden, await Apply(Input()));
        http.DefaultRequestHeaders.Add("X-FMS-Token", server.Token);
        Assert.Equal(HttpStatusCode.Forbidden, (await http.PostAsJsonAsync(Route("read-only") + "/apply", Input())).StatusCode);
        Assert.Equal(HttpStatusCode.PreconditionRequired, await Apply(Input()));
        var preview = await http.PostAsJsonAsync(route + "/preview", Input());
        preview.EnsureSuccessStatusCode();
        var plan = await preview.Content.ReadFromJsonAsync<JsonElement>();
        var tag = plan.GetProperty("preview").GetString();
        Assert.Equal(!hasLog, plan.GetProperty("create").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, await Apply(Input(tag, "Other")));
        Assert.Equal(originalInfo, File.ReadAllBytes(info));
        Assert.Equal(hasLog, File.Exists(log));
        if (hasLog) Assert.Equal(Original, File.ReadAllText(log));

        if (OperatingSystem.IsWindows())
        {
            using var locked = File.Open(info, FileMode.Open, FileAccess.Read, FileShare.Read);
            Assert.Equal(HttpStatusCode.InternalServerError, await Apply(Input(tag)));
            Assert.Equal(originalInfo, File.ReadAllBytes(info));
            Assert.Equal(hasLog, File.Exists(log));
            if (hasLog) Assert.Equal(Original, File.ReadAllText(log));
        }

        var results = await Task.WhenAll(Apply(Input(tag)), Apply(Input(tag)));
        Assert.Contains(HttpStatusCode.OK, results);
        Assert.Contains(HttpStatusCode.Conflict, results);
        Assert.Equal(Fixtures.ValidInfo.Replace("1.2.3", "1.2.4"), File.ReadAllText(info));
        Assert.True(File.ReadAllBytes(info).AsSpan().StartsWith(Encoding.UTF8.Preamble));
        Assert.Equal(hasLog, File.ReadAllBytes(log).AsSpan().StartsWith(Encoding.UTF8.Preamble));
        Assert.Equal(plan.GetProperty("entry").GetString() + (hasLog ? "\r\n" + Original : "\n"), File.ReadAllText(log));
        Assert.Empty(Directory.GetFiles(mod.Path, ".release-*"));
    }

    [Theory]
    [InlineData("changelog.txt")]
    [InlineData("info.json")]
    public async Task Api_RejectsChangesSincePreview(string filename)
    {
        using var mod = Fixtures.ValidMod();
        await using var server = await UiServer.StartAsync(new ProjectContext(mod.Path, new ProjectConfig(), configFileExists: false),
            new UiOptions(Port: 0, ExtraModFolders: Array.Empty<string>()));
        using var http = new HttpClient { BaseAddress = new Uri(server.Url) };
        http.DefaultRequestHeaders.Add("X-FMS-Token", server.Token);
        var id = (await http.GetFromJsonAsync<JsonElement[]>("/api/mods"))!.Single(m => m.GetProperty("name").GetString() == "my-mod").GetProperty("id").GetString();
        var route = "/api/mods/" + id + "/release";
        var revision = (await http.GetFromJsonAsync<JsonElement>(route)).GetProperty("revision").GetString();
        var args = new { revision, kind = "patch", notes = "Fix", category = "Changes", date = Date };
        var response = await http.PostAsJsonAsync(route + "/preview", args);
        var preview = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("preview").GetString();
        var file = mod.Combine(filename);
        File.WriteAllText(file, File.ReadAllText(file).Replace("1.2.3", "1.2.5"));
        var before = File.ReadAllText(file);
        Assert.Equal(HttpStatusCode.Conflict, (await http.PostAsJsonAsync(route + "/apply",
            new { args.revision, args.kind, args.notes, args.category, args.date, preview })).StatusCode);
        Assert.Equal(before, File.ReadAllText(file));
        Assert.DoesNotContain("1.2.4", File.ReadAllText(mod.Combine("info.json")) + File.ReadAllText(mod.Combine("changelog.txt")));
        File.WriteAllBytes(mod.Combine("changelog.txt"), [0xff, 0xfd]);
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await http.GetAsync(route)).StatusCode);
    }
}
