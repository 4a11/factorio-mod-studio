using System.Net;
using System.Text.Json;

namespace FactorioModStudio.Core;

public enum PortalIdStatus { Taken, NotFound, Unknown }

/// <summary>Anonymous lookup of an exact, case-sensitive mod ID. A missing listing does not reserve the ID.</summary>
public static class ModPortal
{
    public static async Task<PortalIdStatus> CheckIdAsync(HttpClient client, string name, CancellationToken cancellationToken = default)
    {
        ModScaffolder.ValidateNewId(name);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            using var response = await client.GetAsync($"https://mods.factorio.com/api/mods/{name}", timeout.Token);
            if (response.StatusCode is not (HttpStatusCode.OK or HttpStatusCode.NotFound)) return PortalIdStatus.Unknown;

            using var json = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(timeout.Token));
            var root = json.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return PortalIdStatus.Unknown;
            // A proxy's own 404 page must never look like an available ID.
            if (response.StatusCode == HttpStatusCode.NotFound)
                return root.TryGetProperty("message", out var message) && message.ValueKind == JsonValueKind.String &&
                    message.ValueEquals("Mod not found") ? PortalIdStatus.NotFound : PortalIdStatus.Unknown;
            return root.TryGetProperty("name", out var id) && id.ValueKind == JsonValueKind.String &&
                id.ValueEquals(name) ? PortalIdStatus.Taken : PortalIdStatus.Unknown;
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { return PortalIdStatus.Unknown; }
        catch (Exception ex) when (ex is HttpRequestException or IOException or JsonException) { return PortalIdStatus.Unknown; }
    }
}
