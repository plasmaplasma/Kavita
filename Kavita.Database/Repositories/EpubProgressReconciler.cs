using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Kavita.Models.Entities;
using Microsoft.EntityFrameworkCore;

namespace Kavita.Database.Repositories;

internal static class EpubProgressReconciler
{
    public static async Task ApplyAsync(DataContext context, CancellationToken ct)
    {
        var changes = context.ChangeTracker.Entries<Chapter>()
            .Where(e => e.State == EntityState.Modified && e.Entity.EpubContentHash != null)
            .Select(e => new
            {
                e.Entity.Id,
                Before = e.Property(c => c.Pages).OriginalValue,
                After = e.Entity.Pages
            })
            .Where(c => c.Before > 0 && c.After > 0 && c.Before != c.After)
            .GroupBy(c => (c.Before, c.After));

        foreach (var group in changes)
        {
            var (before, after) = group.Key;
            var ids = group.Select(c => c.Id).ToArray();
            var current = await context.Chapter.CountAsync(c => ids.Contains(c.Id) && c.Pages == before, ct);
            if (current != ids.Length)
                throw new DbUpdateConcurrencyException("Chapter page counts changed during the EPUB scan.");

            var threshold = System.Math.Min(before, after);
            await context.AppUserProgresses
                .Where(p => ids.Contains(p.ChapterId) && p.PagesRead >= threshold)
                .ExecuteUpdateAsync(update => update
                    .SetProperty(p => p.BookScrollId, p => p.PagesRead < before && after == 1 &&
                        string.IsNullOrEmpty(p.BookScrollId) ? "//body" : p.BookScrollId)
                    .SetProperty(p => p.PagesRead, p => p.PagesRead >= before ? after : after - 1), ct);
        }
    }
}
