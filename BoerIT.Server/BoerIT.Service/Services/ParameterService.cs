using BoerIT.Core.Interfaces;
using BoerIT.Core.Models;
using BoerIT.Service.Interfaces;

namespace BoerIT.Service.Services;

public class ParameterService(
    IFarmRepository farmRepository,
    IParameterRepository parameterRepository,
    ILoanRepository loanRepository) : IParameterService
{
    public async Task<IEnumerable<FarmParameter>> GetParametersAsync(Guid farmId, Guid userId)
    {
        await AssertOwnershipAsync(farmId, userId);
        return await parameterRepository.GetByFarmIdAsync(farmId);
    }

    public async Task UpsertParametersAsync(Guid farmId, Guid userId, IEnumerable<FarmParameter> parameters)
    {
        await AssertOwnershipAsync(farmId, userId);
        await parameterRepository.UpsertAsync(farmId, parameters);
    }

    public async Task<bool> DeleteParameterAsync(Guid farmId, Guid userId, string key)
    {
        await AssertOwnershipAsync(farmId, userId);
        return await parameterRepository.DeleteByKeyAsync(farmId, key);
    }

    public async Task<IEnumerable<LivestockGroup>> GetLivestockGroupsAsync(Guid farmId, Guid userId)
    {
        await AssertOwnershipAsync(farmId, userId);
        return await parameterRepository.GetLivestockGroupsAsync(farmId);
    }

    public async Task<LivestockGroup> UpsertLivestockGroupAsync(Guid farmId, Guid userId, LivestockGroup group)
    {
        await AssertOwnershipAsync(farmId, userId);
        group.FarmId = farmId;
        return await parameterRepository.UpsertLivestockGroupAsync(group);
    }

    public async Task<bool> DeleteLivestockGroupAsync(Guid farmId, Guid userId, Guid groupId)
    {
        await AssertOwnershipAsync(farmId, userId);
        var group = await parameterRepository.GetLivestockGroupByIdAsync(groupId);

        if (group is null || group.FarmId != farmId)
            throw new KeyNotFoundException("Livestock group not found.");

        return await parameterRepository.DeleteLivestockGroupAsync(groupId);
    }

    public async Task<IReadOnlyList<Loan>> GetLoansAsync(Guid farmId, Guid userId)
    {
        await AssertOwnershipAsync(farmId, userId);
        return await loanRepository.GetByFarmIdAsync(farmId);
    }

    public async Task<IReadOnlyList<Loan>> ReplaceLoansAsync(Guid farmId, Guid userId, IReadOnlyList<Loan> loans)
    {
        await AssertOwnershipAsync(farmId, userId);
        if (loans.Count > 20) throw new ArgumentException("A farm can have at most 20 loans.");
        foreach (var loan in loans)
        {
            loan.Name = loan.Name.Trim();
            if (loan.Name.Length > 100) throw new ArgumentException("A loan name can be at most 100 characters.");
            if (loan.Balance is < 0 or > 10_000_000_000m) throw new ArgumentException("A loan balance must be between 0 and 10 000 000 000.");
            if (loan.InterestRatePct is < 0 or > 50) throw new ArgumentException("A loan interest rate must be between 0% and 50%.");
            if (loan.YearsLeft is < 1 or > 50) throw new ArgumentException("A loan must have between 1 and 50 years left.");
            if (loan.PaymentMonth is < 0 or > 12) throw new ArgumentException("A loan payment month must be between 0 (every month) and 12.");
        }
        return await loanRepository.ReplaceAsync(farmId, loans);
    }

    private async Task AssertOwnershipAsync(Guid farmId, Guid userId)
    {
        if (!await farmRepository.BelongsToUserAsync(farmId, userId))
            throw new UnauthorizedAccessException("Farm does not belong to the current user.");
    }
}
