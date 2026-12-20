namespace FactorioModStudio.Core;

/// <summary>Optional page fields for the first publication. Never apply a license implicitly.</summary>
public sealed record PortalListing(string? Description = null, string? Category = null, string? License = null, string? SourceUrl = null)
{
    public static IReadOnlyList<string> Categories { get; } = Array.AsReadOnly<string>(
        ["content", "overhaul", "tweaks", "utilities", "scenarios", "mod-packs", "localizations", "internal"]);
    public static IReadOnlyList<string> Licenses { get; } = Array.AsReadOnly<string>(
        ["default_mit", "default_gnugplv3", "default_gnulgplv3", "default_mozilla2", "default_apache2", "default_unlicense"]);

    public string? InvalidField()
    {
        if (Description is { Length: > 20000 } || Description?.Contains('\0') == true) return "description";
        if (!string.IsNullOrEmpty(Category) && !Categories.Contains(Category)) return "category";
        if (!string.IsNullOrEmpty(License) && !Licenses.Contains(License) &&
            !(License.StartsWith("custom_", StringComparison.Ordinal) && License.Length is > 7 and <= 100 &&
              License[7..].All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_'))) return "license";
        if (!string.IsNullOrEmpty(SourceUrl) && (SourceUrl.Length > 2048 || SourceUrl.Any(c => char.IsControl(c) || char.IsWhiteSpace(c)) ||
            SourceUrl.Contains('\\') || !Uri.TryCreate(SourceUrl, UriKind.Absolute, out var url) ||
            url.Scheme is not ("http" or "https") || url.UserInfo.Length != 0 || !url.IsWellFormedOriginalString())) return "source";
        return null;
    }

    internal void AddTo(MultipartFormDataContent form)
    {
        void Add(string name, string? value)
        {
            if (!string.IsNullOrWhiteSpace(value)) form.Add(new StringContent(value), name);
        }
        Add("description", Description);
        Add("category", Category);
        Add("license", License);
        Add("source_url", SourceUrl);
    }
}
