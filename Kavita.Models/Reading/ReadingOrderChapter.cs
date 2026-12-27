namespace Kavita.Models.Reading;
#nullable enable

/// <summary>
/// A chapter's place in its series' reading order with one user's progress on it
/// </summary>
public sealed record ReadingOrderChapter(int Id, int VolumeId, bool IsSpecial, int Pages, int PagesRead)
{
    public bool HasBookPosition { get; init; }
    public System.DateTime? PositionUpdatedUtc { get; init; }
    public bool HasStarted => PagesRead > 0 || HasBookPosition;
}
