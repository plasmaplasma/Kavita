using System;

namespace Kavita.Models.DTOs.Progress;

public sealed record EpubProgressRequest(ProgressDto Position, int Pages, string? ContentHash = null);

public sealed class ProgressConflictException : Exception { }
