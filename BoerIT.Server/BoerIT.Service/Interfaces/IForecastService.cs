using BoerIT.Core.Models;
using BoerIT.Service.Forecasting;

namespace BoerIT.Service.Interfaces;

public interface IForecastService
{
    Task<IEnumerable<Forecast>> GetForecastsAsync(Guid farmId, Guid userId);
    Task<Forecast?> GetForecastAsync(Guid forecastId, Guid farmId, Guid userId);
    Task<Forecast> GenerateForecastAsync(Guid farmId, Guid userId, int forecastYears);

    /// <summary>
    /// Runs the forecast without saving it, on the saved inputs with the given
    /// unsaved changes on top. Used by the setup wizard to show its numbers.
    /// </summary>
    Task<ForecastPreview> PreviewAsync(
        Guid farmId, Guid userId, int years,
        IReadOnlyDictionary<string, string?>? parameterOverrides,
        IReadOnlyDictionary<string, int>? herdOverride,
        IReadOnlyList<Loan>? loansOverride);

    /// <summary>
    /// Runs the forecast on the saved inputs once per scenario (drought,
    /// standstill, prices, ...) without saving anything, to compare them.
    /// </summary>
    Task<(int BaseYear, IReadOnlyList<List<EngineYear>> Results)> CompareAsync(
        Guid farmId, Guid userId, int years, IReadOnlyList<Scenario> scenarios);

    Task<bool> DeleteForecastAsync(Guid forecastId, Guid farmId, Guid userId);
}
