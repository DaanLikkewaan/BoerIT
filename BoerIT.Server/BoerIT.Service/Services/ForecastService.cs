using BoerIT.Core.Interfaces;
using BoerIT.Core.Models;
using BoerIT.Service.Interfaces;

namespace BoerIT.Service.Services;

/// <summary>
/// Generates year-by-year financial and herd forecasts based on farm parameters
/// and the livestock production model.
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
        var parameters = (await parameterRepository.GetByFarmIdAsync(farmId)).ToList();
        var livestockGroups = (await parameterRepository.GetLivestockGroupsAsync(farmId)).ToList();
        var paramDict = parameters.ToDictionary(p => p.ParameterKey, p => p.ParameterValue);

        // Scaffold forecast record
        var forecast = new Forecast
        {
            Id = Guid.NewGuid(),
            FarmId = farmId,
            GeneratedAt = DateTime.UtcNow,
            BaseYear = DateTime.UtcNow.Year,
            ForecastYears = forecastYears,
            Status = "pending",
            Years = []
        };

        // Run the year-by-year model
        var herdState = BuildInitialHerdState(livestockGroups);
        var costs = OperatingCostModel.From(paramDict, herdState.Values.Sum());

        for (int i = 0; i < forecastYears; i++)
        {
            int year = forecast.BaseYear + i;
            var (yearResult, nextHerdState) = SimulateYear(year, herdState, paramDict, costs);
            forecast.Years.Add(yearResult);
            herdState = nextHerdState;
        }

        forecast.Status = "completed";

        return await forecastRepository.CreateAsync(forecast);
    }

    public async Task<bool> DeleteForecastAsync(Guid forecastId, Guid farmId, Guid userId)
    {
        await AssertOwnershipAsync(farmId, userId);
        return await forecastRepository.DeleteAsync(forecastId);
    }

    // ── Forecast Engine ───────────────────────────────────────────────────────

    /// <summary>
    /// Converts current livestock groups into a mutable herd state dictionary
    /// keyed by "{species}_{category}".
    /// </summary>
    private static Dictionary<string, int> BuildInitialHerdState(List<LivestockGroup> groups) =>
        groups.ToDictionary(g => $"{g.Species}_{g.Category}", g => g.CurrentCount);

    /// <summary>
    /// Simulates one year of farm operations.
    /// Returns the ForecastYear result and the updated herd state for the next year.
    ///
    /// TODO: Expand each section as production model details are confirmed:
    ///   - Reproduction rates per species/category
    ///   - Offtake targets (lambs, tollies, ox, old ewes, old cows)
    ///   - Grazing capacity / hay
    /// </summary>
    private static (ForecastYear year, Dictionary<string, int> nextHerdState) SimulateYear(
        int year,
        Dictionary<string, int> herdState,
        Dictionary<string, string> paramDict,
        OperatingCostModel costs)
    {
        var lineItems = new List<ForecastLineItem>();
        var nextHerd = new Dictionary<string, int>(herdState);

        // ── Cattle production ─────────────────────────────────────────────
        // Tollies already on the farm are sold during the year. Calves born this
        // year are weaned and most are sold the same year at the sale weight;
        // the rest are kept and sold the following year (they become next year's
        // tollies on hand). This gives a cow-only farm income from year one.

        var tollySaleWeightKg = GetDecimalParam(paramDict, "cattle_tolly_sale_weight_kg", 230m);
        var tollyPricePerKg = GetDecimalParam(paramDict, "cattle_tolly_price_per_kg", 37m);
        var tollySalePrice = Math.Round(tollySaleWeightKg * tollyPricePerKg, 2);

        var cowCount = herdState.GetValueOrDefault("cattle_cow", 0);
        var calvingRate = GetDecimalParam(paramDict, "cattle_calving_rate_pct", 85m) / 100m;
        var calfMortality = GetDecimalParam(paramDict, "cattle_calf_mortality_pct", 3m) / 100m;
        var calvesAlive = (int)(cowCount * calvingRate * (1 - calfMortality));
        var calvesSoldShare = Math.Clamp(GetDecimalParam(paramDict, "cattle_calves_sold_pct", 80m), 0m, 100m) / 100m;
        var calvesSold = (int)Math.Round(calvesAlive * calvesSoldShare);

        var tolliesOnHand = herdState.GetValueOrDefault("cattle_tolly", 0);
        lineItems.AddIfAny(SaleLine("Cattle Sales", "tolliesOnHand", tolliesOnHand, tollySalePrice, tollySaleWeightKg, tollyPricePerKg));
        lineItems.AddIfAny(SaleLine("Cattle Sales", "calvesSold", calvesSold, tollySalePrice, tollySaleWeightKg, tollyPricePerKg));

        nextHerd["cattle_tolly"] = calvesAlive - calvesSold;

        // ── Sheep production ──────────────────────────────────────────────
        // Same pattern: lambs on hand are sold this year, and most lambs born
        // this year are sold the same year.

        var lambSaleWeightKg = GetDecimalParam(paramDict, "sheep_lamb_sale_weight_kg", 40m);
        var lambPricePerKg = GetDecimalParam(paramDict, "sheep_lamb_price_per_kg", 30m);
        var lambSalePrice = Math.Round(lambSaleWeightKg * lambPricePerKg, 2);

        var eweCount = herdState.GetValueOrDefault("sheep_ewe", 0);
        var lambingRate = GetDecimalParam(paramDict, "sheep_lambing_rate_pct", 90m) / 100m;
        var lambMortality = GetDecimalParam(paramDict, "sheep_lamb_mortality_pct", 5m) / 100m;
        var lambsAlive = (int)(eweCount * lambingRate * (1 - lambMortality));
        var lambsSoldShare = Math.Clamp(GetDecimalParam(paramDict, "sheep_lambs_sold_pct", 70m), 0m, 100m) / 100m;
        var lambsSold = (int)Math.Round(lambsAlive * lambsSoldShare);

        var lambsOnHand = herdState.GetValueOrDefault("sheep_lamb", 0);
        lineItems.AddIfAny(SaleLine("Sheep Sales", "lambsOnHand", lambsOnHand, lambSalePrice, lambSaleWeightKg, lambPricePerKg));
        lineItems.AddIfAny(SaleLine("Sheep Sales", "lambsSold", lambsSold, lambSalePrice, lambSaleWeightKg, lambPricePerKg));

        nextHerd["sheep_lamb"] = lambsAlive - lambsSold;

        // ── Operating costs ───────────────────────────────────────────────
        // Feed, lick and vet are captured as farm totals per month or quarter,
        // converted to an annual cost per animal on the base-year herd, and then
        // scaled by each year's head count. Labour is a monthly wage × 12.

        var headCount = herdState.Values.Sum();

        lineItems.Add(PerAnimalCost("Feed", "feed", costs.Feed, headCount));
        lineItems.Add(PerAnimalCost("Lick", "lick", costs.Lick, headCount));
        lineItems.Add(PerAnimalCost("Veterinary", "vet", costs.Vet, headCount));

        lineItems.Add(new ForecastLineItem
        {
            Id = Guid.NewGuid(),
            Category = "Labour",
            Description = Describe(new { k = "labour", n = costs.WorkerCount, m = costs.LabourMonthlyPerWorker }),
            Quantity = costs.WorkerCount,
            UnitPrice = costs.LabourAnnualPerWorker,
            Amount = costs.LabourAnnualTotal,
            Type = "expense"
        });

        // ── Totals ────────────────────────────────────────────────────────

        var totalIncome = lineItems.Where(l => l.Type == "income").Sum(l => l.Amount);
        var totalExpenses = lineItems.Where(l => l.Type == "expense").Sum(l => l.Amount);

        var forecastYear = new ForecastYear
        {
            Id = Guid.NewGuid(),
            Year = year,
            TotalIncome = totalIncome,
            TotalExpenses = totalExpenses,
            NetProfit = totalIncome - totalExpenses,
            LineItems = lineItems
        };

        return (forecastYear, nextHerd);
    }

    /// <summary>
    /// Builds an expense line for a cost that is entered per month/quarter and
    /// charged per animal. With no animals on the books the full annual amount is used.
    /// </summary>
    private static ForecastLineItem PerAnimalCost(string category, string key, PeriodCost cost, int headCount)
    {
        var amount = cost.PerAnimalAnnual is { } perAnimal
            ? Math.Round(perAnimal * headCount, 2)
            : cost.AnnualTotal;

        return new ForecastLineItem
        {
            Id = Guid.NewGuid(),
            Category = category,
            Description = Describe(new { k = "periodCost", c = key, amt = cost.Amount, p = cost.Period, pa = cost.PerAnimalAnnual is { } pa ? Math.Round(pa, 2) : (decimal?)null }),
            Quantity = cost.PerAnimalAnnual is null ? 1 : headCount,
            UnitPrice = Math.Round(cost.PerAnimalAnnual ?? cost.AnnualTotal, 2),
            Amount = amount,
            Type = "expense"
        };
    }


    /// <summary>
    /// Line descriptions are stored as small JSON objects ({"k": key, ...values})
    /// rather than English sentences, so the UI can show them in the user's
    /// language and currency — and switching language also updates old forecasts.
    /// </summary>
    private static string Describe(object details) =>
        System.Text.Json.JsonSerializer.Serialize(details);

    private static ForecastLineItem SaleLine(
        string category, string key, int quantity, decimal pricePerHead, decimal weightKg, decimal pricePerKg) => new()
    {
        Id = Guid.NewGuid(),
        Category = category,
        Description = Describe(new { k = key, kg = weightKg, ppk = pricePerKg }),
        Quantity = quantity,
        UnitPrice = pricePerHead,
        Amount = quantity * pricePerHead,
        Type = "income"
    };

    private static decimal GetDecimalParam(Dictionary<string, string> paramDict, string key, decimal defaultValue)
    {
        if (paramDict.TryGetValue(key, out var raw) &&
            decimal.TryParse(raw, System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var val))
            return val;
        return defaultValue;
    }

    private async Task AssertOwnershipAsync(Guid farmId, Guid userId)
    {
        if (!await farmRepository.BelongsToUserAsync(farmId, userId))
            throw new UnauthorizedAccessException("Farm does not belong to the current user.");
    }
}

/// <summary>A farm-wide cost entered per month or per quarter.</summary>
public record PeriodCost(decimal Amount, string Period, decimal? PerAnimalAnnual)
{
    public decimal AnnualTotal => Amount * (Period == "quarter" ? 4 : 12);
}

/// <summary>
/// Operating-cost inputs and the values derived from them. Mirrors
/// <c>BoerIT.UI/src/lib/calculations.ts</c>, which shows the same figures in the UI.
/// </summary>
public record OperatingCostModel(
    PeriodCost Feed,
    PeriodCost Lick,
    PeriodCost Vet,
    decimal WorkerCount,
    decimal LabourMonthlyPerWorker)
{
    public decimal LabourAnnualPerWorker => LabourMonthlyPerWorker * 12;
    public decimal LabourAnnualTotal => LabourAnnualPerWorker * WorkerCount;

    public static OperatingCostModel From(Dictionary<string, string> p, int baseHeadCount) => new(
        Period(p, "feed", 5000m, baseHeadCount),
        Period(p, "lick", 3000m, baseHeadCount),
        Period(p, "vet", 4000m, baseHeadCount, "quarter"),
        Decimal(p, "worker_count", 2m),
        Decimal(p, "labour_cost_per_worker_monthly", 6000m));

    private static PeriodCost Period(
        Dictionary<string, string> p, string prefix, decimal defaultAmount, int baseHeadCount, string defaultPeriod = "month")
    {
        var amount = Decimal(p, $"{prefix}_cost_amount", defaultAmount);
        var period = p.TryGetValue($"{prefix}_cost_period", out var raw) && raw == "quarter" ? "quarter"
                   : p.ContainsKey($"{prefix}_cost_period") ? "month"
                   : defaultPeriod;
        var annual = amount * (period == "quarter" ? 4 : 12);
        // Kept unrounded so that, for the base herd, per-animal × head count adds back up exactly
        decimal? perAnimal = baseHeadCount > 0 ? annual / baseHeadCount : null;
        return new PeriodCost(amount, period, perAnimal);
    }

    private static decimal Decimal(Dictionary<string, string> p, string key, decimal fallback) =>
        p.TryGetValue(key, out var raw) &&
        decimal.TryParse(raw, System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var v)
            ? v : fallback;
}

internal static class LineItemListExtensions
{
    /// <summary>Adds a sale line only when something was actually sold.</summary>
    public static void AddIfAny(this List<ForecastLineItem> items, ForecastLineItem item)
    {
        if (item.Quantity > 0) items.Add(item);
    }
}
