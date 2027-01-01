namespace Kavita.Models.DTOs.SeriesDetail;
#nullable enable

public sealed record ChapterIndexEntryDto(
    int Id,
    int VolumeId,
    string Number,
    string Title,
    bool IsSpecial,
    int FileCount,
    long Bytes,
    int Pages,
    int PagesRead,
    bool HasBookPosition,
    bool FileMissing,
    global::System.DateTime? LastModifiedUtc,
    string? EpubContentHash);
