using BoerIT.Core.Interfaces;
using System.Text.Json;
using BoerIT.Core.Models;
using BoerIT.Service.Forecasting;
using BoerIT.Service.Interfaces;

namespace BoerIT.Service.Services;

/// <summary>
/// Loads a farm's inputs, runs <see cref="ForecastEngine"/> and stores the result.
/// </summary>
public class ForecastService(
    IFarmRepository farmRepository,
    IParameterRepository parameterRepository,
    IForecastRepository forecastRepository,
    IReferencePriceRepository referencePriceRepository,
    ILoanRepository loanRepository) : IForecastService
{
    public async Task<IEnumerable<Forecast>> GetForecastsAsync(Guid farmId, Guid userId)
    {
        await AssertOwnershipAsync(farmId, userId);
        return await forecastRepository.GetByFarmIdAsync(farmId);
    }

    public async Task<Forecast?> GetForecastAsync(Guid forecastId, Guid farmId, Guid userId)
    {
        await AssertOwnershipAsync(farmId, userId);
        return await forecastRepository.GetByIdAsync(forecastId);
    }

    public async Task<Forecast> GenerateForecastAsync(Guid farmId, Guid userId, int forecastYears)
    {
        await AssertOwnershipAsync(farmId, userId);

        // Load all inputs
        var farm = await farmRepository.GetByIdAsync(farmId)
            ?? throw new KeyNotFoundException("Farm not found.");
        var parameters = (await parameterRepository.GetByFarmIdAsync(farmId)).ToList();
        var livestockGroups = (await parameterRepository.GetLivestockGroupsAsync(farmId)).ToList();
        var paramDict = parameters.ToDictionary(p => p.ParameterKey, p => p.ParameterValue);
        var prices = await referencePriceRepository.GetLatestAsync();
        var loans = await loanRepository.GetByFarmIdAsync(farmId);
        var baseYear = DateTime.UtcNow.Year;

        var forecast = new Forecast
        {
            Id = Guid.NewGuid(),
            FarmId = farmId,
            GeneratedAt = DateTime.UtcNow,
            BaseYear = baseYear,
            ForecastYears = forecastYears,
            Status = "completed",
            Inputs = JsonSerializer.Serialize(new
            {
                landHectares = farm.LandHectares,
                parameters = paramDict,
                herd = livestockGroups.Select(g => new { g.Species, g.Category, g.CurrentCount, g.AverageWeightKg }),
                prices = prices.Select(r => new { r.Species, r.SaleClass, r.Channel, r.Basis, r.Grade, r.PricePerKg, r.Source, asOf = r.AsOf.ToString("yyyy-MM-dd") }),
                loans = loans.Select(l => new { l.Name, l.Balance, l.InterestRatePct, l.YearsLeft, l.PaymentMonth }),
            }),
            Years = ForecastEngine.Run(baseYear, forecastYears, new FarmInputs(paramDict, livestockGroups, farm.LandHectares, prices, loans)),
        };

        return await forecastRepository.CreateAsync(forecast);
    }

    public async Task<ForecastPreview> PreviewAsync(
        Guid farmId, Guid userId, int years,
        IReadOnlyDictionary<string, string?>? parameterOverrides,
        IReadOnlyDictionary<string, int>? herdOverride,
        IReadOnlyList<Loan>? loansOverride)
    {
        await AssertOwnershipAsync(farmId, userId);

        var farm = await farmRepository.GetByIdAsync(farmId)
            ?? throw new KeyNotFoundException("Farm not found.");

        // Saved values, with what the farmer has typed but not saved yet on top.
        // A null value means "cleared", e.g. back to the market price.
        var paramDict = (await parameterRepository.GetByFarmIdAsync(farmId))
            .ToDictionary(p => p.ParameterKey, p => p.ParameterValue);
        foreach (var (key, value) in parameterOverrides ?? new Dictionary<string, string?>())
        {
            if (value is null) paramDict.Remove(key);
            else paramDict[key] = value;
        }

        var saved = (await parameterRepository.GetLivestockGroupsAsync(farmId)).ToList();
        var groups = herdOverride is null
            ? saved
            : herdOverride
                .Where(kv => kv.Value > 0 && kv.Key.Contains('_'))
                .Select(kv =>
                {
                    var (species, category) = (kv.Key[..kv.Key.IndexOf('_')], kv.Key[(kv.Key.IndexOf('_') + 1)..]);
                    return new LivestockGroup
                    {
                        Species = species,
                        Category = category,
                        CurrentCount = kv.Value,
                        AverageWeightKg = saved.FirstOrDefault(g => g.Species == species && g.Category == category)?.AverageWeightKg,
                    };
                })
                .ToList();

        var prices = await referencePriceRepository.GetLatestAsync();
        var loans = loansOverride ?? await loanRepository.GetByFarmIdAsync(farmId);
        return new ForecastPreview(
            ForecastEngine.Simulate(DateTime.UtcNow.Year, years, new FarmInputs(paramDict, groups, farm.LandHectares, prices, loans)),
            ModelSettings.From(paramDict, prices),
            ForecastEngine.Land(paramDict, farm.LandHectares),
            loans.Select(l => ForecastEngine.LoanSchedule(l, years)).ToList());
    }

    public async Task<(int BaseYear, IReadOnlyList<List<EngineYear>> Results)> CompareAsync(
        Guid farmId, Guid userId, int years, IReadOnlyList<Scenario> scenarios)
    {
        await AssertOwnershipAsync(farmId, userId);

        var farm = await farmRepository.GetByIdAsync(farmId)
            ?? throw new KeyNotFoundException("Farm not found.");
        var paramDict = (await parameterRepository.GetByFarmIdAsync(farmId))
            .ToDictionary(p => p.ParameterKey, p => p.ParameterValue);
        var groups = (await parameterRepository.GetLivestockGroupsAsync(farmId)).ToList();
        var prices = await referencePriceRepository.GetLatestAsync();
        var loans = await loanRepository.GetByFarmIdAsync(farmId);
        var inputs = new FarmInputs(paramDict, groups, farm.LandHectares, prices, loans);
        var baseYear = DateTime.UtcNow.Year;

        return (baseYear, scenarios.Select(s => ForecastEngine.Simulate(baseYear, years, inputs, s)).ToList());
    }

    public async Task<bool> DeleteForecastAsync(Guid forecastId, Guid farmId, Guid userId)
    {
        await AssertOwnershipAsync(farmId, userId);
        return await forecastRepository.DeleteAsync(forecastId);
    }

    private async Task AssertOwnershipAsync(Guid farmId, Guid userId)
    {
        if (!await farmRepository.BelongsToUserAsync(farmId, userId))
            throw new UnauthorizedAccessException("Farm does not belong to the current user.");
    }
}
