using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;

namespace FactorioModStudio.Core;

public enum UploadOutcome { Confirmed, Denied, Missing, Occupied, Rejected, Unavailable, Uncertain, Taken }

public enum PortalReleaseState { Unknown, NoPage, Absent, Present, Different, Matched }

/// <summary>Never return portal text, credentials or one-use URLs to the host.</summary>
public static class PortalUpload
{
    private const string Portal = "https://mods.factorio.com";

    public static string Page(string name)
    {
        ModScaffolder.ValidateNewId(name);
        return $"{Portal}/mod/{Uri.EscapeDataString(name)}";
    }

    private static UploadOutcome? Failure(HttpResponseMessage response, JsonElement root)
    {
        if (response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized) return UploadOutcome.Denied;
        if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("error", out var error)) return null;
        return (error.ValueKind == JsonValueKind.String ? error.GetString() : "") switch
        {
            "Forbidden" or "InvalidApiKey" => UploadOutcome.Denied,
            "UnknownMod" => UploadOutcome.Missing,
            "ModAlreadyExists" => UploadOutcome.Taken,
            "InvalidRequest" or "InvalidModRelease" or "InvalidModUpload" => UploadOutcome.Rejected,
            _ => null
        };
    }

    private static async Task<JsonElement> Read(HttpResponseMessage response, CancellationToken token)
    {
        if (response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized) return default;
        return JsonSerializer.Deserialize<JsonElement>(await response.Content.ReadAsByteArrayAsync(token));
    }

    private static bool Valid(HttpResponseMessage response, JsonElement root) =>
        response.IsSuccessStatusCode && root.ValueKind == JsonValueKind.Object && !root.TryGetProperty("error", out _);

    public static Task<UploadOutcome> SendAsync(HttpClient client, PackedArchive archive, string dist, string key,
        CancellationToken cancellationToken = default) => Transfer(client, archive, dist, key, null, cancellationToken);

    public static Task<UploadOutcome> PublishAsync(HttpClient client, PackedArchive archive, string dist, string key,
        PortalListing listing, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(listing);
        return listing.InvalidField() is null ? Transfer(client, archive, dist, key, listing, cancellationToken)
            : Task.FromResult(UploadOutcome.Rejected);
    }

    // The portal exposes SHA-1 for comparison. SHA-256 remains the local integrity check.
    public static string PortalChecksum(PackedArchive zip, string dist)
    {
        using var stream = zip.OpenVerified(dist);
        return Convert.ToHexString(SHA1.HashData(stream));
    }

    public static async Task<PortalReleaseState> InspectAsync(HttpClient client, string name, string version,
        string checksum, CancellationToken token = default)
    {
        ModScaffolder.ValidateNewId(name);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(12));
        try { return (await Lookup(client, name, version, checksum, timeout.Token)).State; }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or IOException or OperationCanceledException)
        { return PortalReleaseState.Unknown; }
    }

    private static async Task<(PortalReleaseState State, UploadOutcome? Error)> Lookup(HttpClient client, string name, string versionText,
        string? checksum, CancellationToken token)
    {
        using var listing = await client.GetAsync($"{Portal}/api/mods/{Uri.EscapeDataString(name)}", token);
        var mod = await Read(listing, token);
        if (Failure(listing, mod) is { } error) return (PortalReleaseState.Unknown, error);
        if (listing.StatusCode == HttpStatusCode.NotFound && mod.ValueKind == JsonValueKind.Object && !mod.TryGetProperty("error", out _) &&
            mod.TryGetProperty("message", out var message) && message.ValueKind == JsonValueKind.String &&
            message.ValueEquals("Mod not found")) return (PortalReleaseState.NoPage, UploadOutcome.Missing);
        if (!Valid(listing, mod) || !mod.TryGetProperty("name", out var id) || id.ValueKind != JsonValueKind.String ||
            !id.ValueEquals(name) || !mod.TryGetProperty("releases", out var releases) || releases.ValueKind != JsonValueKind.Array)
            return (PortalReleaseState.Unknown, UploadOutcome.Unavailable);
        var target = ModVersion.Parse(versionText);
        var state = PortalReleaseState.Absent;
        foreach (var release in releases.EnumerateArray())
        {
            if (release.ValueKind != JsonValueKind.Object || !release.TryGetProperty("version", out var v) ||
                v.ValueKind != JsonValueKind.String || !ModVersion.TryParse(v.GetString(), out var version))
                return (PortalReleaseState.Unknown, UploadOutcome.Unavailable);
            if (version != target) continue;
            if (state != PortalReleaseState.Absent) return (PortalReleaseState.Unknown, UploadOutcome.Unavailable);
            state = PortalReleaseState.Present;
            if (checksum is { Length: 40 } && release.TryGetProperty("sha1", out var hash) &&
                hash.ValueKind == JsonValueKind.String && hash.GetString() is { Length: 40 } digest && digest.All(Uri.IsHexDigit))
                state = digest.Equals(checksum, StringComparison.OrdinalIgnoreCase)
                    ? PortalReleaseState.Matched : PortalReleaseState.Different;
        }
        return (state, state == PortalReleaseState.Absent ? null : UploadOutcome.Occupied);
    }

    private static async Task<UploadOutcome> Transfer(HttpClient client, PackedArchive archive, string dist, string key,
        PortalListing? page, CancellationToken cancellationToken)
    {
        var info = archive.ReadInfo(dist);
        var name = info.Name!;
        ModScaffolder.ValidateNewId(name);
        if (string.IsNullOrWhiteSpace(key) || key.Any(c => c < 33 || c > 126)) return UploadOutcome.Denied;
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        limit.CancelAfter(TimeSpan.FromMinutes(3));
        var token = limit.Token;
        var sending = false;
        try
        {
            // Check before every attempt, including a retry after an interrupted response.
            if (page is null)
            {
                var check = await Lookup(client, name, info.Version!, null, token);
                if (check.Error is { } error) return error;
            }
            else
            {
                var status = await ModPortal.CheckIdAsync(client, name, token);
                if (status == PortalIdStatus.Taken) return UploadOutcome.Taken;
                if (status != PortalIdStatus.NotFound) return UploadOutcome.Unavailable;
            }

            var endpoint = page is null ? "releases/init_upload" : "init_publish";
            using var init = new HttpRequestMessage(HttpMethod.Post, $"{Portal}/api/v2/mods/{endpoint}");
            init.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
            init.Content = new MultipartFormDataContent { { new StringContent(name), "mod" } };
            using var response = await client.SendAsync(init, token);
            var data = await Read(response, token);
            if (Failure(response, data) is { } initError) return initError;
            if (!Valid(response, data) || !data.TryGetProperty("upload_url", out var field) || field.ValueKind != JsonValueKind.String ||
                !Uri.TryCreate(field.GetString(), UriKind.Absolute, out var url) || url.Scheme != Uri.UriSchemeHttps ||
                !url.IsDefaultPort || url.UserInfo.Length > 0 || url.Fragment.Length > 0 ||
                !(url.IdnHost == "factorio.com" || url.IdnHost.EndsWith(".factorio.com", StringComparison.OrdinalIgnoreCase)))
                return UploadOutcome.Unavailable;

            // Re-open by the server's pack record after the network round trips. Send the verified handle itself.
            using var input = archive.OpenVerified(dist);
            using var form = new MultipartFormDataContent();
            var content = new StreamContent(input);
            content.Headers.ContentType = new MediaTypeHeaderValue("application/zip");
            form.Add(content, "file", archive.Name);
            page?.AddTo(form);
            sending = true;
            using var finish = await client.PostAsync(url, form, token);
            var result = await Read(finish, token);
            if (Failure(finish, result) is { } uploadError) return uploadError;
            return Valid(finish, result) && result.TryGetProperty("success", out var success) && success.ValueKind == JsonValueKind.True
                ? UploadOutcome.Confirmed : UploadOutcome.Uncertain;
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or OperationCanceledException or FormatException ||
                                   sending && ex is IOException)
        {
            return sending ? UploadOutcome.Uncertain : UploadOutcome.Unavailable;
        }
    }
}
