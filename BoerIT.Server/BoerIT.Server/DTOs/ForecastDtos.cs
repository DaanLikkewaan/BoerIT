using BoerIT.Service.Forecasting;

namespace BoerIT.Server.DTOs;

public record GenerateForecastRequest(int ForecastYears);

/// <summary>
/// Unsaved changes from the setup wizard. Parameters override the saved ones
/// (null clears one, e.g. back to the market price); Herd replaces the saved
/// herd counts when given ({ "cattle_cow": 120, ... }); Loans replaces the
/// saved loans when given.
/// </summary>
public record PreviewForecastRequest(
    int? Years,
    Dictionary<string, string?>? Parameters,
    Dictionary<string, int>? Herd,
    List<LoanDto>? Loans);

/// <summary>Scenarios to compare, each with a key the UI chose (e.g. "normal", "drought").</summary>
public record CompareForecastRequest(int? Years, List<ScenarioDto> Scenarios);

/// <summary>
/// One "what if?". Years are calendar years. Leave out what does not change:
/// an empty scenario is the normal forecast.
/// </summary>
public record ScenarioDto(
    string Key,
    decimal? PriceChangePct,
    DroughtDto? Drought,
    StandstillDto? Standstill,
    string? CattleSystem);

public record DroughtDto(int Year, decimal? WeaningDropPct, decimal? FeedIncreasePct, decimal? ExtraCullPct, decimal? PriceDropPct);

public record StandstillDto(int Year, int StartMonth, int Months, decimal? PriceDropPct, decimal? FeedIncreasePct);

/// <summary>One forecast year of a scenario, in short. Months are 1–12.</summary>
public record ScenarioYearResponse(
    int Year,
    decimal Income,
    decimal Expenses,
    decimal Profit,
    decimal? CashLeft,
    decimal? Lsu,
    decimal? ClosingBalance,
    decimal? LowestBalance,
    int? LowestMonth,
    decimal HeadSold);

public record ScenarioResultResponse(string Key, List<ScenarioYearResponse> Years);

public record CompareForecastResponse(int BaseYear, List<ScenarioResultResponse> Scenarios);

public record ForecastSummaryResponse(
    Guid Id,
    Guid FarmId,
    DateTime GeneratedAt,
    int BaseYear,
    int ForecastYears,
    string Status);

public record ForecastResponse(
    Guid Id,
    Guid FarmId,
    DateTime GeneratedAt,
    int BaseYear,
    int ForecastYears,
    string Status,
    List<ForecastYearResponse> Years);

public record ForecastYearResponse(
    Guid Id,
    int Year,
    decimal TotalIncome,
    decimal TotalExpenses,
    decimal NetProfit,
    decimal? Lsu,
    decimal? BreakEvenIncome,
    decimal? MarginOfSafetyPct,
    decimal? BreakEvenHead,
    decimal? ProfitPerHa,
    Dictionary<string, int>? Herd,
    decimal? CapacityLsu,
    decimal? KgPerHa,
    decimal? CashLeft,
    CashFlow? CashFlow,
    List<ForecastLineItemResponse> LineItems);

public record ForecastLineItemResponse(
    Guid Id,
    string Category,
    string? Enterprise,
    string Description,
    decimal Quantity,
    decimal UnitPrice,
    decimal Amount,
    string Type);
