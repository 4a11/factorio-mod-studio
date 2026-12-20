using System.Text;
using System.Text.Json;
using FactorioModStudio.Core;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace FactorioModStudio.Server;

internal static class ReleaseApi
{
    private sealed record Request(string? Revision, string? Kind, string? Notes, string? Category, string? Date, string? Preview);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private const long Limit = UiServer.MaxTextFileBytes;
    private static IResult Error(int status, string code) => Results.Json(new { error = code }, statusCode: status);

    internal static void Map(WebApplication app, ModCatalog catalog, BuildJobs jobs, object textCommit)
    {
        const string route = "/api/mods/{id}/release";
        app.MapGet(route, (HttpContext http, string id) => Handle(http, id, false));
        app.MapPost(route + "/preview", (HttpContext http, string id) => Handle(http, id, false));
        app.MapPost(route + "/apply", (HttpContext http, string id) => Handle(http, id, true));

        async Task<IResult> Handle(HttpContext http, string id, bool apply)
        {
            http.Response.Headers.CacheControl = "no-store";
            var entry = catalog.Find(id);
            if (entry is null) return Error(404, "missing");
            if (!entry.Editable) return Error(403, "readOnly");
            Request? request = null;
            if (HttpMethods.IsPost(http.Request.Method))
            {
                try
                {
                    var bytes = await UiServer.ReadLimited(http.Request.Body, Limit, http.RequestAborted);
                    request = JsonSerializer.Deserialize<Request>(bytes, Json);
                }
                catch (InvalidDataException) { return Error(413, "large"); }
                catch (JsonException) { return Error(400, "format"); }
                if (request?.Notes is null || request.Kind is null) return Error(400, "format");
                if (string.IsNullOrEmpty(request.Revision) || apply && string.IsNullOrEmpty(request.Preview))
                    return Error(428, "conflict");
            }

            var root = Path.GetFullPath(entry.Path);
            lock (textCommit)
            {
                try
                {
                    foreach (var name in new[] { "info.json", "changelog.txt" })
                    {
                        var path = UiServer.ResolveInside(root, name);
                        if (path is null || !UiServer.IsWritablePath(root, path)) return Error(403, "readOnly");
                    }
                    var files = new ReleaseFiles(root, request?.Revision);
                    var draft = files.Draft;
                    var revision = files.Revision;
                    if (request is null)
                        return Results.Ok(new { revision, draft.Current, draft.FactorioVersion, draft.Choices,
                            today = DateTime.Today.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture) });

                    var edit = draft.Plan(request.Kind!, request.Notes!, request.Category, request.Date);
                    var preview = files.Preview(edit);
                    if (!apply) return Results.Ok(new { preview, edit.Version, edit.PreviousEntry, edit.Entry,
                        infoChanged = files.InfoChanged(edit), logChanged = files.LogChanged(edit), create = files.CreatesLog });
                    if (preview != request.Preview) return Error(409, "conflict");
                    if (preview == revision) return Error(422, "unchanged");
                    if (!jobs.TryCommitRelease(id, () => files.Apply(edit)))
                        return Error(409, "busy");
                    return Results.Ok(new { edit.Version, revision = preview });
                }
                catch (DecoderFallbackException) { return Error(415, "encoding"); }
                catch (JsonException) { return Error(422, "version"); }
                catch (FmsException ex) { return Error(ex.Message switch
                    { "conflict" => 409, "large" => 413, "readOnly" => 403, "rollback" => 500, _ => 422 }, ex.Message); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return Error(500, "io"); }
            }
        }
    }
}
