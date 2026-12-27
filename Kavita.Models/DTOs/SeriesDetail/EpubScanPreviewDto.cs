using System.Collections.Generic;

namespace Kavita.Models.DTOs.SeriesDetail;

public sealed record EpubScanPreviewDto(int Reused, int Updated, int Moved, int Added, int Missing,
    int FileIssues, IReadOnlyList<EpubScanChangeDto> Changes, string? Conflict = null);

public sealed record EpubScanChangeDto(string Action, int? ChapterId, string FileName, string? PreviousName = null,
    int? PreviousPages = null, int? Pages = null);
