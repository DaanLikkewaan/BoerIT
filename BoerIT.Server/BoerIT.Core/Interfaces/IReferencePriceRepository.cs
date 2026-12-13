using BoerIT.Core.Models;

namespace BoerIT.Core.Interfaces;

public interface IReferencePriceRepository
{
    /// <summary>The newest price for every species, sale class and channel.</summary>
    Task<IReadOnlyList<ReferencePrice>> GetLatestAsync();
}
