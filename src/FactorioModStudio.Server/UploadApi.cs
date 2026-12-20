using System.Text.Json;
using FactorioModStudio.Core;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace FactorioModStudio.Server;

internal static class UploadApi
{
    private sealed record Request(string? PackId, string? SmokeId, string? Sha256, bool? Simulated, string? Key, string? Scenario,
        string? CreateMod, PortalListing? Listing);
    private sealed record RecoveryRequest(string? Action, string? Id, bool? Simulated, string? Scenario,
        string? Key, string? Sha256, bool? Create);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static IResult Error(int status, string error) => Results.Json(new { error }, statusCode: status);

    internal static void Map(WebApplication app, ModCatalog catalog, BuildJobs jobs, HttpClient portal,
        Func<string, HttpClient>? simulator)
    {
        const string route = "/api/mods/{id}/upload";
        app.MapPost(route + "/preview", (HttpContext http, string id) => Handle(http, id, false));
        app.MapPost(route, (HttpContext http, string id) => Handle(http, id, true));
        app.MapPost("/api/mods/{id}/publish", (HttpContext http, string id) => Handle(http, id, true, true));

        app.MapPost(route + "/recovery", Recover);

        async Task<IResult> Recover(HttpContext http, string id)
        {
            http.Response.Headers.CacheControl = "no-store";
            var mod = catalog.Find(id);
            if (mod == null) return Error(404, "stale");
            if (!mod.Editable) return Error(403, "readOnly");
            RecoveryRequest? request;
            try
            {
                var body = await BuildApi.ReadLimited(http.Request.Body, 8192, http.RequestAborted);
                request = JsonSerializer.Deserialize<RecoveryRequest>(body, Json);
            }
            catch (InvalidDataException) { return Error(413, "stale"); }
            catch (JsonException) { return Error(400, "stale"); }
            if (request?.Action is not ("status" or "check" or "retry" or "discard")) return Error(400, "stale");
            var status = request.Action == "status";
            var simulated = simulator != null;
            if ((!simulated && request.Scenario != null) || (request.Key != null && (simulated || request.Action != "retry")))
                return Error(400, "denied");
            if (!status && !jobs.BeginUpload(id)) return Error(409, "busy");
            try
            {
                var journal = new UploadRecovery(jobs.History.Folder(id), simulated);
                using var lease = status ? null : journal.TryAcquire();
                if (!status && lease == null) return Error(409, "busy");
                var pending = journal.Read();
                if (pending == null) return status ? Results.Ok(new { pending = false }) : Error(409, "stale");
                var entry = pending.Entry;
                var zip = pending.Zip;
                var name = pending.Receipt.Mod;
                var version = entry.ModVersion;
                var create = pending.Listing != null;
                if (status) return Results.Ok(new { pending = true, pending.Id, name, version, create, simulated,
                    archive = zip.Name, zip.Sha256, entry.StartedAt, entry.Profile, entry.GameVersion });
                if (request.Id != pending.Id || request.Simulated != simulated) return Error(409, "stale");
                if (request.Action == "retry")
                {
                    if (request.Sha256 != zip.Sha256 || request.Create != create) return Error(409, "stale");
                    if (!simulated && string.IsNullOrWhiteSpace(request.Key)) return Error(400, "denied");
                }
                var entries = jobs.History.Read(id).Entries;
                if (!entries.Any(e => e.Id == pending.Id)) jobs.History.Append(id, entry);
                if (request.Action == "discard")
                {
                    journal.Clear();
                    return Results.Ok(new { pending = false });
                }

                var scenario = request.Scenario ?? "absent";
                if (scenario is not ("absent" or "matched" or "present" or "different" or "offline"))
                    return Error(400, "stale");
                var client = simulator == null ? portal : simulator((create ? "recover-create-" : "recover-") + scenario);
                var url = PortalUpload.Page(name);
                var started = DateTime.UtcNow;
                var state = await PortalUpload.InspectAsync(client, name, version, pending.Checksum, http.RequestAborted);
                if (state == PortalReleaseState.Matched)
                {
                    var existing = entries.Any(e => e.Upload is { Outcome: UploadOutcome.Confirmed } r &&
                        r.Simulated == simulated && e.Archive == zip && r.Mod == name);
                    if (!existing && !jobs.History.Append(id, pending.Result(UploadOutcome.Confirmed, started, false)))
                        return Error(503, "journal");
                    journal.Clear();
                    return Results.Ok(new { state, simulated, url, pending = false });
                }

                var integrity = pending.Integrity(jobs, id);
                bool? changed = null;
                if (integrity == "ok")
                    try { changed = !zip.MatchesSources(mod.Path, jobs.DistDirectory); }
                    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
                var canRetry = integrity == "ok" && state == (create ? PortalReleaseState.NoPage : PortalReleaseState.Absent);
                if (request.Action == "check" || !canRetry)
                    return Results.Ok(new { state, simulated, url, integrity, changed, canRetry, pending = true, pending.Listing });
                var info = zip.ReadInfo(jobs.DistDirectory);
                if (info.Name != name || info.Version != version) return Error(409, "stale");
                return await Transfer(http, id, journal, pending, client, request.Key, false);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException or FmsException or JsonException)
            { return Error(409, "journal"); }
            finally { if (!status) jobs.EndUpload(); }
        }

        async Task<IResult> Transfer(HttpContext http, string id, UploadRecovery journal, UploadAttempt attempt,
            HttpClient client, string? apiKey, bool original)
        {
            var started = original ? attempt.Entry.StartedAt : DateTime.UtcNow;
            var simulated = attempt.Receipt.Simulated;
            var key = simulated ? "local-demo" : apiKey!.Trim();
            var outcome = attempt.Listing != null
                ? await PortalUpload.PublishAsync(client, attempt.Zip, jobs.DistDirectory, key, attempt.Listing, http.RequestAborted)
                : await PortalUpload.SendAsync(client, attempt.Zip, jobs.DistDirectory, key, http.RequestAborted);
            var saved = jobs.History.Append(id, attempt.Result(outcome, started, original));
            if ((outcome == UploadOutcome.Confirmed && saved) || (original && outcome is not (UploadOutcome.Confirmed or UploadOutcome.Uncertain)))
            {
                try { journal.Clear(); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { /* Reconcile on next check. */ }
            }
            return Results.Ok(new { outcome, simulated, url = PortalUpload.Page(attempt.Receipt.Mod) });
        }

        async Task<IResult> Handle(HttpContext http, string id, bool send, bool create = false)
        {
            http.Response.Headers.CacheControl = "no-store";
            var entry = catalog.Find(id);
            if (entry is null) return Error(404, "stale");
            if (!entry.Editable) return Error(403, "readOnly");
            Request? request;
            try
            {
                var body = await BuildApi.ReadLimited(http.Request.Body, create ? 160 * 1024 : 8192, http.RequestAborted);
                request = JsonSerializer.Deserialize<Request>(body, Json);
            }
            catch (InvalidDataException) { return Error(413, "stale"); }
            catch (JsonException) { return Error(400, "stale"); }
            if (request?.PackId is not { Length: 32 }) return Error(400, "stale");
            if (create)
            {
                if (request.Listing == null || request.CreateMod == null) return Error(400, "stale");
                if (request.Listing.InvalidField() is { } field) return Error(400, "invalid." + field);
            }
            else if (request.Listing != null || request.CreateMod != null) return Error(400, "stale");
            var simulated = simulator != null;
            if (send && (request.Simulated != simulated || (simulated ? request.Key != null :
                request.Scenario != null || string.IsNullOrWhiteSpace(request.Key)))) return Error(400, "denied");
            if (send && !jobs.BeginUpload(id)) return Error(409, "busy");
            try
            {
                var journal = new UploadRecovery(jobs.History.Folder(id), simulated);
                using var lease = send ? journal.TryAcquire() : null;
                if (send && lease == null) return Error(409, "busy");
                if (journal.Read() != null) return Error(409, "pending");
                var entries = jobs.History.Read(id).Entries;
                var pack = entries.FirstOrDefault(e => e.Id == request.PackId && BuildApi.IsPack(e));
                if (pack?.Archive is not { } zip || pack.Errors != 0) return Error(409, "stale");
                var smoke = BuildApi.LastTest(entries, pack);
                if (smoke is not { State: JobState.Succeeded, Errors: 0, PreflightOnly: false })
                    return Error(409, "untested");
                if (send && (request.SmokeId != smoke.Id || request.Sha256 != zip.Sha256)) return Error(409, "stale");

                var info = zip.ReadInfo(jobs.DistDirectory);
                var url = PortalUpload.Page(info.Name!);
                if (create && request.CreateMod != info.Name) return Error(409, "stale");
                var listed = entries.Any(e => e.Upload is { Outcome: UploadOutcome.Confirmed } receipt &&
                    receipt.Simulated == simulated && receipt.Mod == info.Name);
                if (create && listed) return Error(409, "taken");
                var previous = entries.FirstOrDefault(e => e.Upload is { Outcome: UploadOutcome.Confirmed } receipt &&
                    receipt.Simulated == simulated && receipt.Mod == info.Name && e.ModVersion == info.Version);
                var confirmed = previous != null && previous.Archive?.Sha256 == zip.Sha256;
                if (previous != null && !confirmed) return Error(409, "occupied");
                if (!send)
                {
                    bool? changed = null;
                    try { changed = !zip.MatchesSources(entry.Path, jobs.DistDirectory); }
                    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
                    return Results.Ok(new { packId = pack.Id, smokeId = smoke.Id, archive = zip.Name, zip.Sha256, changed,
                        simulated, confirmed, url, info.Name, info.Title, info.Version, smoke.Profile, smoke.GameVersion,
                        info.Description, info.Author, listed, categories = PortalListing.Categories, licenses = PortalListing.Licenses,
                        smoke.Ticks, smoke.Save, warnings = (pack.Warnings ?? 0) + (smoke.Warnings ?? 0) });
                }
                if (confirmed) return Error(409, "occupied");
                var started = DateTime.UtcNow;
                var scenario = request.Scenario ?? "ok";
                if (scenario is not ("ok" or "denied" or "uncertain") &&
                    (create ? scenario is not ("taken" or "rejected" or "unavailable") : scenario is not ("occupied" or "missing")))
                    return Error(400, "stale");
                var client = simulator is null ? portal : simulator(create ? "publish-" + scenario : scenario);
                var draft = new HistoryEntry(Guid.NewGuid().ToString("N"), create ? JobKind.Publish : JobKind.Upload,
                    JobState.Failed, started, 0, info.Version!, smoke.GameVersion, smoke.Profile, smoke.Save, smoke.Mods,
                    smoke.Ticks, smoke.Seed, null, null, [], false, null, Archive: zip, PackId: pack.Id,
                    Upload: new UploadReceipt(info.Name!, UploadOutcome.Uncertain, simulated));
                var attempt = new UploadAttempt(draft, smoke.Id, PortalUpload.PortalChecksum(zip, jobs.DistDirectory), request.Listing);
                try { journal.Save(attempt); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException or JsonException)
                { return Error(503, "journal"); }
                return await Transfer(http, id, journal, attempt, client, request.Key, true);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException or FmsException or JsonException)
            { return Error(409, "stale"); }
            finally { if (send) jobs.EndUpload(); }
        }
    }
}
