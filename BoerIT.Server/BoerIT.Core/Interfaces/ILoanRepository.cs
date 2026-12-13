using BoerIT.Core.Models;

namespace BoerIT.Core.Interfaces;

public interface ILoanRepository
{
    Task<IReadOnlyList<Loan>> GetByFarmIdAsync(Guid farmId);

    /// <summary>Replaces all of a farm's loans with the given list, in one transaction.</summary>
    Task<IReadOnlyList<Loan>> ReplaceAsync(Guid farmId, IReadOnlyList<Loan> loans);
}
