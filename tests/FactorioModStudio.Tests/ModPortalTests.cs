using System.Net;
using System.Text.Json;
using FactorioModStudio.Core;
using FactorioModStudio.Server;
using FakeHttp = FactorioModStudio.Tests.FactorioDownloadsTests.FakeHttp;

namespace FactorioModStudio.Tests;

public class ModPortalTests
{
    [Theory]
    [InlineData(200, """{"name":"Demo_1"}""", PortalIdStatus.Taken)]
    [InlineData(200, """{"name":"demo_1"}""", PortalIdStatus.Unknown)]
    [InlineData(200, "{}", PortalIdStatus.Unknown)]
    [InlineData(404, """{"message":"Mod not found"}""", PortalIdStatus.NotFound)]
    [InlineData(404, "<html>Not found</html>", PortalIdStatus.Unknown)]
    [InlineData(404, """{"message":"Route not found"}""", PortalIdStatus.Unknown)]
    [InlineData(429, """{"message":"Mod not found"}""", PortalIdStatus.Unknown)]
    [InlineData(503, "", PortalIdStatus.Unknown)]
    public async Task OnlyTrustsExactPortalResponses(int code, string body, PortalIdStatus expected)
    {
        var handler = new FakeHttp(request =>
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Null(request.Headers.Authorization);
            Assert.False(request.Headers.Contains("X-FMS-Token"));
            return new HttpResponseMessage((HttpStatusCode)code) { Content = new StringContent(body) };
        });
        using var http = new HttpClient(handler);
        Assert.Equal(expected, await ModPortal.CheckIdAsync(http, "Demo_1"));
        Assert.Equal("https://mods.factorio.com/api/mods/Demo_1", Assert.Single(handler.Requests));
    }

    [Fact]
    public async Task OfflineAndTimeoutAreUnknownButUserCancellationPropagates()
    {
        using var offline = new HttpClient(new FakeHttp(_ => throw new HttpRequestException()));
        using var stalled = new HttpClient(new FakeHttp(_ => throw new TaskCanceledException()));
        Assert.Equal(PortalIdStatus.Unknown, await ModPortal.CheckIdAsync(offline, "demo"));
        Assert.Equal(PortalIdStatus.Unknown, await ModPortal.CheckIdAsync(stalled, "demo"));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            ModPortal.CheckIdAsync(stalled, "demo", new CancellationToken(true)));
    }

    [Fact]
    public async Task ApiRequiresSessionAndValidIdBeforeContactingPortal()
    {
        using var project = new TempDir();
        var handler = new FakeHttp(_ => new HttpResponseMessage(HttpStatusCode.NotFound)
        {
            Content = new StringContent("""{"message":"Mod not found"}""")
        });
        using var portal = new HttpClient(handler);
        await using var ui = await UiServer.StartAsync(new ProjectContext(project.Path, new ProjectConfig(), false),
            new UiOptions(Port: 0) { PortalClient = portal });
        using var client = new HttpClient { BaseAddress = new Uri(ui.Url) };
        const string endpoint = "/api/portal/check-id?name=";
        using var denied = await client.PostAsync(endpoint + "demo", null);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        client.DefaultRequestHeaders.Add("X-FMS-Token", ui.Token);
        foreach (var bad in new[] { "", "abc", new string('a', 50), "../example", "COM1", "demo\n" })
        {
            using var invalid = await client.PostAsync(endpoint + Uri.EscapeDataString(bad), null);
            Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        }
        Assert.Empty(handler.Requests);
        using var ok = await client.PostAsync(endpoint + "demo", null);
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        using var result = JsonDocument.Parse(await ok.Content.ReadAsStringAsync());
        Assert.Equal("notFound", result.RootElement.GetProperty("status").GetString());
        Assert.Single(handler.Requests);
        Assert.Empty(Directory.EnumerateFileSystemEntries(project.Path));
    }
}
