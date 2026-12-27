using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using Kavita.Common;
using Kavita.Common.Extensions;
using Kavita.Models.DTOs.SeriesDetail;
using Kavita.Models.Entities;
using Kavita.Models.Entities.Enums;
using Kavita.Models.Parser;
using Kavita.Services.Helpers;

namespace Kavita.Services.Scanner;

internal enum EpubScanAction
{
    Reused,
    Added,
    Updated,
    Restored,
    Moved
}

internal sealed record EpubScanEntry(ParserInfo Info, Chapter? Existing, string Hash, int Pages,
    EpubChapterSequence Sequence, EpubScanAction Action);

internal sealed record EpubScanPlan(IReadOnlyList<EpubScanEntry> Entries, IReadOnlyList<Chapter> Missing)
{
    public int Added { get; } = Entries.Count(e => e.Action == EpubScanAction.Added);
    public int Moved { get; } = Entries.Count(e => e.Action == EpubScanAction.Moved);
    public int Updated { get; } = Entries.Count(e => e.Action is EpubScanAction.Updated or EpubScanAction.Restored);

    public EpubScanPreviewDto Preview(int issues)
    {
        var changes = Entries.Where(e => e.Action != EpubScanAction.Reused)
            .Select(e => new EpubScanChangeDto(e.Action.ToString().ToLowerInvariant(), e.Existing?.Id,
                Path.GetFileName(e.Info.FullFilePath), e.Action == EpubScanAction.Moved
                    ? Path.GetFileName(e.Existing!.Files.Single().FilePath) : null,
                e.Existing?.Pages, e.Pages))
            .ToList();
        changes.AddRange(Missing.Select(c => new EpubScanChangeDto("missing", c.Id, Path.GetFileName(c.Files.Single().FilePath))));
        return new EpubScanPreviewDto(Entries.Count - Added - Moved - Updated, Updated, Moved, Added, Missing.Count, issues, changes);
    }

    public static bool Required(Series series, Library library, MangaFormat format)
    {
        return format == MangaFormat.Epub && (library.Type is LibraryType.Book or LibraryType.LightNovel) &&
            (series.EpubOrganization == EpubOrganization.Chapters ||
             series.EpubOrganization == EpubOrganization.Inherit && library.EpubsAsChapters ||
             series.Volumes.Any(v => v.Chapters.Any(c => c.EpubContentHash != null || c.EpubFileMissing)));
    }

    public static async Task<EpubScanPlan> PrepareAsync(Series series, IList<ParserInfo> infos,
        KeptFiles kept, IReadOnlyList<string> missingRoots, Func<string, int> countPages, bool force, CancellationToken ct = default)
    {
        var chapters = series.Volumes.SelectMany(v => v.Chapters).ToList();
        if (series.Volumes.GroupBy(v => v.LookupName).Any(g => g.Count() > 1))
            throw new KavitaException("Duplicate volume records need review before scanning EPUB chapters.");

        var byPath = new Dictionary<string, Chapter>(StringComparer.Ordinal);
        foreach (var chapter in chapters)
        {
            if (chapter.Files.Count != 1)
                throw new KavitaException($"Chapter {chapter.Id} has {chapter.Files.Count} files. Review its grouping before scanning as chapters.");
            if (!byPath.TryAdd(chapter.Files.Single().FilePath, chapter))
                throw new KavitaException($"Chapter {chapter.Id} shares a file with another chapter. Review the duplicate before rescanning.");
        }

        var paths = new HashSet<string>(StringComparer.Ordinal);
        foreach (var info in infos)
        {
            if (info.Format != MangaFormat.Epub || !paths.Add(info.FullFilePath))
                throw new KavitaException("The chapter scan contains duplicate paths or non-EPUB files.");
        }

        var absent = byPath.Where(pair => !paths.Contains(pair.Key) && (!kept.Contains(pair.Key) || pair.Value.EpubFileMissing))
            .Select(pair => pair.Value).ToList();
        var candidates = absent.Where(c => !missingRoots.Any(c.Files.Single().FilePath.IsInsideFolder) &&
                                           !File.Exists(c.Files.Single().FilePath))
            .ToLookup(c => c.Files.Single().Bytes);
        var claimed = new HashSet<int>();
        var entries = new List<EpubScanEntry>(infos.Count);

        foreach (var info in infos.OrderBy(i => i.FullFilePath, StringComparer.Ordinal))
        {
            ct.ThrowIfCancellationRequested();
            var stamp = info.Stamp ?? throw new KavitaException("Missing EPUB file information. Rescan after the file is available.");
            byPath.TryGetValue(info.FullFilePath, out var chapter);
            var previous = chapter?.Files.Single();
            var unchanged = !force && chapter is { EpubFileMissing: false } && previous is { Pages: > 0, FileLastWriteTimeUtc: { } written } &&
                previous.Bytes == stamp.Bytes && written == stamp.LastWriteTimeUtc;
            var hash = unchanged && chapter?.EpubContentHash is { } saved ? saved : await DigestAsync(info.FullFilePath, ct);
            var sequence = EpubChapterSequence.From(info, hash);

            if (chapter == null)
            {
                var matches = FindMoves(candidates[stamp.Bytes], info, hash).Take(2).ToList();
                if (matches.Count > 1 || matches.Count == 1 && !claimed.Add(matches[0].Id))
                    throw new KavitaException("More than one EPUB matches a moved chapter. Restore the original paths and rescan.");
                chapter = matches.SingleOrDefault();
            }
            else if (chapter.EpubContentHash is { } original && hash != original &&
                     (chapter.EpubSourceNumber != sequence.Number ||
                      !chapter.TitleNameLocked && !string.IsNullOrWhiteSpace(chapter.TitleName) &&
                      !string.IsNullOrWhiteSpace(info.Title) && !SameTitle(chapter, info)))
            {
                throw new KavitaException($"The file at chapter {chapter.Id} appears to have been replaced. Review its number and title before rescanning.");
            }

            if (chapter != null && (chapter.Volume.MinNumber != Parser.MinNumberFromRange(info.Volumes) ||
                                    chapter.Volume.MaxNumber != Parser.MaxNumberFromRange(info.Volumes)))
                throw new KavitaException($"Chapter {chapter.Id} would move between volumes. Review its metadata before rescanning.");

            var pages = unchanged ? previous!.Pages : countPages(info.FullFilePath);
            if (pages <= 0) throw new KavitaException("An EPUB has no readable pages. Wait for the file to finish writing and rescan.");
            VerifyStamp(info);
            var action = (chapter, previous) switch
            {
                (null, _) => EpubScanAction.Added,
                (_, null) => EpubScanAction.Moved,
                ({ EpubFileMissing: true }, _) => EpubScanAction.Restored,
                ({ } existing, { } file) when file.Bytes != stamp.Bytes || file.FileLastWriteTimeUtc != stamp.LastWriteTimeUtc ||
                    file.Pages != pages || existing.Pages != pages || existing.EpubContentHash != null && existing.EpubContentHash != hash
                    => EpubScanAction.Updated,
                _ => EpubScanAction.Reused
            };
            entries.Add(new EpubScanEntry(info, chapter, hash, pages, sequence, action));
        }

        var missing = absent.Where(c => !claimed.Contains(c.Id)).ToList();
        return new EpubScanPlan(entries, missing);
    }

    public static void VerifyStamp(ParserInfo info)
    {
        var file = new FileInfo(info.FullFilePath);
        if (!file.Exists || info.Stamp is not { } stamp || file.Length != stamp.Bytes ||
            file.LastWriteTimeUtc != stamp.LastWriteTimeUtc)
            throw new KavitaException("An EPUB changed while it was being scanned. Retry after the file is stable.");
    }

    private static IEnumerable<Chapter> FindMoves(IEnumerable<Chapter> candidates, ParserInfo info, string hash)
    {
        string? sampledHash = null;
        foreach (var candidate in candidates)
        {
            if (candidate.EpubContentHash != null)
            {
                if (candidate.EpubContentHash == hash) yield return candidate;
                continue;
            }

            var file = candidate.Files.Single();
            if (string.IsNullOrEmpty(file.KoreaderHash) || !SameTitle(candidate, info)) continue;
            sampledHash ??= KoreaderHelper.HashContents(info.FullFilePath);
            if (sampledHash == file.KoreaderHash) yield return candidate;
        }
    }

    private static bool SameTitle(Chapter chapter, ParserInfo info) =>
        !string.IsNullOrWhiteSpace(info.Title) &&
        string.Equals(chapter.TitleName?.Trim(), info.Title.Trim(), StringComparison.OrdinalIgnoreCase);

    private static async Task<string> DigestAsync(string path, CancellationToken ct)
    {
        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read,
            65536, FileOptions.Asynchronous | FileOptions.SequentialScan);
        return Convert.ToHexString(await SHA256.HashDataAsync(stream, ct));
    }
}
