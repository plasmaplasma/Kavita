using System;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;
using Kavita.Models.Parser;

namespace Kavita.Services.Scanner;

internal readonly record struct EpubChapterSequence(string Number, string Key)
{
    private static readonly Regex Part = new(@"\b(?:part|pt)\.?[\s_-]*(?<number>[0-9]+)\b",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.NonBacktracking);

    public static EpubChapterSequence From(ParserInfo info, string hash)
    {
        var token = Parser.IsDefaultChapter(info.Chapters) ? info.Volumes : info.Chapters;
        var number = token.Trim();
        if (Parser.IsLooseLeafVolume(number) || number == Parser.SpecialVolume || info.IsSpecial || Parser.HasSpecialMarker(info.Filename))
        {
            return new EpubChapterSequence(string.Empty, hash);
        }

        var parts = number.Split('.');
        if (parts.Length > 2 || !Digits(parts[0]) || parts.Length == 2 && !Digits(parts[1]))
        {
            return new EpubChapterSequence(number, number + "/" + hash);
        }

        var fraction = parts.Length == 2 ? parts[1].TrimEnd('0') : string.Empty;
        var part = Part.Match(info.Title);
        if (!part.Success) part = Part.Match(Path.GetFileNameWithoutExtension(info.FullFilePath));
        var partNumber = part.Success ? part.Groups["number"].Value : "0";
        var key = IntegerKey(parts[0]) + "." + fraction + "/" + IntegerKey(partNumber) + "/" + hash;
        return new EpubChapterSequence(number, key);
    }

    private static bool Digits(string value) => value.Length > 0 && value.AsSpan().IndexOfAnyExceptInRange('0', '9') < 0;

    private static string IntegerKey(string digits)
    {
        var significant = digits.TrimStart('0');
        return significant.Length.ToString("D10", CultureInfo.InvariantCulture) + significant;
    }
}
