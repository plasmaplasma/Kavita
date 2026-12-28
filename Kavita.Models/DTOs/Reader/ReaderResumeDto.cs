namespace Kavita.Models.DTOs.Reader;

public sealed record ReaderResumeDto(ChapterDto? Chapter, bool HasProgress, bool FullyRead);
