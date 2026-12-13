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
