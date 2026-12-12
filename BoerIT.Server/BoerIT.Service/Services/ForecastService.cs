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
    IForecastRepository forecastRepository) : IForecastService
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
            }),
            Years = ForecastEngine.Run(baseYear, forecastYears, paramDict, livestockGroups, farm.LandHectares),
        };

        return await forecastRepository.CreateAsync(forecast);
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
