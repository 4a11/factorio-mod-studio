using System.Net;
using FactorioModStudio.Core;
using Xunit;

namespace FactorioModStudio.Tests;

public class PortalUploadTests
{
    internal sealed class Portal(string mode, string name = "my-mod", bool publish = false) : HttpMessageHandler
    {
        public int Count;
        public string? Next;
        public int Files;
        public string? ReleaseHash;
        public byte[]? Received;
        public Action? OnInit;
        public readonly Dictionary<string, string> Fields = new();
        private static HttpResponseMessage Reply(string data, HttpStatusCode status = HttpStatusCode.OK) =>
            new(status) { Content = new StringContent(data) };

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken token)
        {
            Count++;
            var behavior = Next ?? mode;
            if (req.Method == HttpMethod.Get)
            {
                Assert.Null(req.Headers.Authorization);
                Assert.Equal("https://mods.factorio.com/api/mods/" + name, req.RequestUri!.AbsoluteUri);
                if (behavior == "offline") throw new HttpRequestException("private-test-key");
                if (behavior == "proxy") return Reply("{}", HttpStatusCode.NotFound);
                if (behavior == "published")
                    return Reply(System.Text.Json.JsonSerializer.Serialize(new { name, releases = new[] { new { version = "1.2.3", sha1 = ReleaseHash } } }));
                if (behavior == "missing" || publish && behavior != "taken")
                    return Reply("""{"message":"Mod not found"}""", HttpStatusCode.NotFound);
                var version = behavior == "occupied" ? "1.2.3" : "1.2.2";
                return Reply($$"""{"name":"{{name}}","releases":[{"version":"{{version}}"}]}""");
            }
            Assert.Equal(HttpMethod.Post, req.Method);
            var form = Assert.IsType<MultipartFormDataContent>(req.Content);
            if (req.RequestUri!.AbsolutePath.EndsWith(publish ? "/init_publish" : "/init_upload"))
            {
                var part = Assert.Single(form);
                Assert.Equal("https://mods.factorio.com/api/v2/mods/" + (publish ? "init_publish" : "releases/init_upload"), req.RequestUri.AbsoluteUri);
                Assert.Equal("Bearer private-test-key", req.Headers.Authorization!.ToString());
                Assert.Equal("mod", part.Headers.ContentDisposition!.Name!.Trim('"'));
                Assert.Equal(name, await part.ReadAsStringAsync(token));
                OnInit?.Invoke();
                return behavior switch
                {
                    "denied" => Reply("secret portal message", HttpStatusCode.Forbidden),
                    "race" => Reply("""{"error":"ModAlreadyExists"}""", HttpStatusCode.Conflict),
                    "unauthorized" => Reply("""{"error":"InvalidApiKey","message":"private-test-key"}"""),
                    "host" => Reply("""{"upload_url":"https://factorio.com.example.org/incoming"}"""),
                    "insecure" => Reply("""{"upload_url":"http://upload.factorio.com/incoming"}"""),
                    _ => Reply("""{"upload_url":"https://upload.factorio.com/incoming?signature=secret"}""")
                };
            }
            Assert.Null(req.Headers.Authorization);
            Assert.Equal("https://upload.factorio.com/incoming?signature=secret", req.RequestUri.AbsoluteUri);
            var file = Assert.Single(form, item => item.Headers.ContentDisposition!.Name!.Trim('"') == "file");
            Assert.Equal(name + "_1.2.3.zip", file.Headers.ContentDisposition!.FileName!.Trim('"'));
            Received = await file.ReadAsByteArrayAsync(token);
            Files++;
            Fields.Clear();
            foreach (var item in form.Where(item => item != file))
                Fields.Add(item.Headers.ContentDisposition!.Name!.Trim('"'), await item.ReadAsStringAsync(token));
            if (!publish) Assert.Empty(Fields);
            return behavior switch
            {
                "broken" => Reply("""{"success":true,"error":"InvalidModUpload"}"""),
                "empty" => Reply("{}"),
                "invalid" => Reply("bad response"),
                "failure" => Reply("""{"success":true}""", HttpStatusCode.InternalServerError),
                "lost" => throw new HttpRequestException("private-test-key"),
                _ => Reply("""{"success":true}""")
            };
        }
    }

    [Theory]
    [InlineData("missing", UploadOutcome.Missing, 1)]
    [InlineData("offline", UploadOutcome.Unavailable, 1)]
    [InlineData("occupied", UploadOutcome.Occupied, 1)]
    [InlineData("host", UploadOutcome.Unavailable, 2)]
    [InlineData("insecure", UploadOutcome.Unavailable, 2)]
    [InlineData("denied", UploadOutcome.Denied, 2)]
    [InlineData("unauthorized", UploadOutcome.Denied, 2)]
    [InlineData("broken", UploadOutcome.Rejected, 3)]
    [InlineData("empty", UploadOutcome.Uncertain, 3)]
    [InlineData("failure", UploadOutcome.Uncertain, 3)]
    [InlineData("invalid", UploadOutcome.Uncertain, 3)]
    [InlineData("lost", UploadOutcome.Uncertain, 3)]
    [InlineData("ok", UploadOutcome.Confirmed, 3)]
    public async Task OnlyExplicitConfirmationCounts(string mode, UploadOutcome outcome, int requests)
    {
        using var mod = Fixtures.ValidMod();
        using var dist = new TempDir();
        var result = ModPackager.PackTracked(mod.Path, dist.Path, false, out var archive);
        var handler = new Portal(mode);
        using var client = new HttpClient(handler);
        Assert.Equal(outcome, await PortalUpload.SendAsync(client, archive!, dist.Path, "private-test-key"));
        Assert.Equal(requests, handler.Count);
        if (requests == 3) Assert.Equal(File.ReadAllBytes(result.ArchivePath!), handler.Received);
        else Assert.Null(handler.Received);
    }

    [Theory]
    [InlineData("taken", UploadOutcome.Taken, 1)]
    [InlineData("offline", UploadOutcome.Unavailable, 1)]
    [InlineData("proxy", UploadOutcome.Unavailable, 1)]
    [InlineData("race", UploadOutcome.Taken, 2)]
    [InlineData("denied", UploadOutcome.Denied, 2)]
    [InlineData("host", UploadOutcome.Unavailable, 2)]
    [InlineData("broken", UploadOutcome.Rejected, 3)]
    [InlineData("lost", UploadOutcome.Uncertain, 3)]
    [InlineData("ok", UploadOutcome.Confirmed, 3)]
    public async Task FirstPublicationNeverFallsBackToUpdate(string mode, UploadOutcome outcome, int requests)
    {
        using var mod = Fixtures.ValidMod();
        using var dist = new TempDir();
        var result = ModPackager.PackTracked(mod.Path, dist.Path, false, out var archive);
        var handler = new Portal(mode, publish: true);
        using var client = new HttpClient(handler);
        var listing = new PortalListing("# Медь\n\nA **recipe**", "content", "default_mit", "https://example.org/mod");
        Assert.Equal(outcome, await PortalUpload.PublishAsync(client, archive!, dist.Path, "private-test-key", listing));
        Assert.Equal(requests, handler.Count);
        if (requests < 3) { Assert.Null(handler.Received); return; }
        Assert.Equal(File.ReadAllBytes(result.ArchivePath!), handler.Received);
        Assert.Equal(4, handler.Fields.Count);
        Assert.Equal(listing.SourceUrl, handler.Fields["source_url"]);
        Assert.Equal(listing.License, handler.Fields["license"]);
        Assert.Equal(listing.Category, handler.Fields["category"]);
        Assert.Equal(listing.Description, handler.Fields["description"]);
    }

    [Fact]
    public async Task FirstPublicationChecksFieldsBeforeAnyRequest()
    {
        using var mod = Fixtures.ValidMod();
        using var dist = new TempDir();
        ModPackager.PackTracked(mod.Path, dist.Path, false, out var archive);
        var handler = new Portal("ok", publish: true);
        using var client = new HttpClient(handler);
        foreach (var bad in new PortalListing[] { new(Category: "other"), new(License: "MIT"), new(License: "custom_"),
            new(SourceUrl: "file:///private.txt"), new(SourceUrl: "https://key@example.org"), new(new string('m', 20001)) })
            Assert.Equal(UploadOutcome.Rejected, await PortalUpload.PublishAsync(client, archive!, dist.Path, "private-test-key", bad));
        Assert.Equal(0, handler.Count);
        Assert.Null(new PortalListing(License: "custom_123").InvalidField());
        Assert.Equal(UploadOutcome.Confirmed, await PortalUpload.PublishAsync(client, archive!, dist.Path, "private-test-key", new()));
        Assert.Empty(handler.Fields);
    }

    [Fact]
    public async Task Recovery_RequiresExactVersionAndPortalDigest()
    {
        var handler = new Portal("published");
        using var client = new HttpClient(handler);
        var checksum = new string('A', 40);
        Task<PortalReleaseState> Inspect() => PortalUpload.InspectAsync(client, "my-mod", "1.2.3", checksum);
        Assert.Equal(PortalReleaseState.Present, await Inspect());
        handler.ReleaseHash = "invalid";
        Assert.Equal(PortalReleaseState.Present, await Inspect());
        handler.ReleaseHash = new string('0', 40);
        Assert.Equal(PortalReleaseState.Different, await Inspect());
        handler.ReleaseHash = checksum.ToLowerInvariant();
        Assert.Equal(PortalReleaseState.Matched, await Inspect());
        handler.Next = "proxy";
        Assert.Equal(PortalReleaseState.Unknown, await Inspect());
        Assert.Equal(0, handler.Files);
    }

    [Fact]
    public async Task RechecksAfterRequestingAddress()
    {
        using var mod = Fixtures.ValidMod();
        using var dist = new TempDir();
        var result = ModPackager.PackTracked(mod.Path, dist.Path, false, out var archive);
        var handler = new Portal("ok") { OnInit = () => File.AppendAllText(result.ArchivePath!, "replaced") };
        using var client = new HttpClient(handler);
        await Assert.ThrowsAsync<FmsException>(() => PortalUpload.SendAsync(client, archive!, dist.Path, "private-test-key"));
        Assert.Null(handler.Received);
    }
}
