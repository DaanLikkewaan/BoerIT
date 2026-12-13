using System.Text.Json;
using BoerIT.Core.Models;
using BoerIT.Server.DTOs;
using BoerIT.Service.Forecasting;
using BoerIT.Service.Interfaces;
using Microsoft.AspNetCore.Mvc;

namespace BoerIT.Server.Controllers;

[Route("api/farms/{farmId:guid}/forecasts")]
public class ForecastsController(IForecastService forecastService) : AuthenticatedController
{
    [HttpGet]
    public async Task<IActionResult> GetForecasts(Guid farmId)
    {
        var forecasts = await forecastService.GetForecastsAsync(farmId, CurrentUserId);
        return Ok(forecasts.Select(MapToSummary));
    }

    [HttpGet("{forecastId:guid}")]
    public async Task<IActionResult> GetForecast(Guid farmId, Guid forecastId)
    {
        var forecast = await forecastService.GetForecastAsync(forecastId, farmId, CurrentUserId);
        return forecast is null ? NotFound() : Ok(MapToFullResponse(forecast));
    }

    [HttpPost]
    public async Task<IActionResult> GenerateForecast(Guid farmId, [FromBody] GenerateForecastRequest request)
    {
        if (request.ForecastYears is < 1 or > 20)
            return BadRequest(new { error = "Forecast years must be between 1 and 20." });

        var forecast = await forecastService.GenerateForecastAsync(farmId, CurrentUserId, request.ForecastYears);
        return CreatedAtAction(nameof(GetForecast),
            new { farmId, forecastId = forecast.Id },
            MapToFullResponse(forecast));
    }

    /// <summary>
    /// Runs the forecast on the wizard's unsaved values without storing it, and
    /// returns the herd flow and sales per species next to the yearly totals.
    /// </summary>
    [HttpPost("preview")]
    public async Task<IActionResult> Preview(Guid farmId, [FromBody] PreviewForecastRequest request)
    {
        var years = Math.Clamp(request.Years ?? 5, 1, 20);
        var loans = request.Loans?.Select(ParametersController.ToModel).ToList();
        var preview = await forecastService.PreviewAsync(farmId, CurrentUserId, years, request.Parameters, request.Herd, loans);
        return Ok(new
        {
            years = preview.Years.Select(y => MapYear(y.Year)),
            land = preview.Land,
            loans = preview.Loans, // per loan, in the order sent: interest and capital each year
            cattle = new { years = preview.Years.Select(y => y.Cattle), sales = preview.Settings.Cattle.Sales.Values },
            sheep = new { years = preview.Years.Select(y => y.Sheep), sales = preview.Settings.Sheep.Sales.Values },
        });
    }

    /// <summary>
    /// "What if?": runs the saved setup once per scenario (drought, foot-and-mouth
    /// standstill, other prices, another way of selling calves) without storing
    /// anything, and returns each year in short to put side by side.
    /// </summary>
    [HttpPost("compare")]
    public async Task<IActionResult> Compare(Guid farmId, [FromBody] CompareForecastRequest request)
    {
        var years = Math.Clamp(request.Years ?? 5, 1, 20);
        if (request.Scenarios is not { Count: > 0 and <= 10 })
            return BadRequest(new { error = "Send between 1 and 10 scenarios." });

        var baseYear = DateTime.UtcNow.Year;
        var scenarios = new List<Scenario>();
        foreach (var s in request.Scenarios)
        {
            if (ToScenario(s, baseYear, years) is not { } scenario)
                return BadRequest(new { error = $"Scenario '{s.Key}' has a value out of range." });
            scenarios.Add(scenario);
        }

        var (startYear, results) = await forecastService.CompareAsync(farmId, CurrentUserId, years, scenarios);
        return Ok(new CompareForecastResponse(startYear, request.Scenarios.Zip(results, (s, r) =>
            new ScenarioResultResponse(s.Key, r.Select(y =>
            {
                var flow = ForecastEngine.ReadCashFlow(y.Year.CashFlow);
                var lowest = flow?.Months.Select((m, i) => (m.Balance, Month: i + 1)).MinBy(x => x.Balance);
                return new ScenarioYearResponse(
                    y.Year.Year, y.Year.TotalIncome, y.Year.TotalExpenses, y.Year.NetProfit, y.Year.CashLeft, y.Year.Lsu,
                    flow?.Months.LastOrDefault()?.Balance, lowest?.Balance, lowest?.Month,
                    y.Cattle.HeadSold + y.Sheep.HeadSold);
            }).ToList())).ToList()));
    }

    /// <summary>The engine's scenario, or null when a value is out of range</summary>
    private static Scenario? ToScenario(ScenarioDto s, int baseYear, int years)
    {
        static bool Pct(decimal? v, decimal min, decimal max) => v is null || (v >= min && v <= max);

        if (string.IsNullOrWhiteSpace(s.Key) || s.Key.Length > 40) return null;
        if (!Pct(s.PriceChangePct, -90m, 200m)) return null;
        if (s.CattleSystem is not (null or "weaners" or "oxen")) return null;

        Drought? drought = null;
        if (s.Drought is { } d)
        {
            if (d.Year < baseYear || d.Year >= baseYear + years) return null;
            if (!Pct(d.WeaningDropPct, 0m, 100m) || !Pct(d.FeedIncreasePct, 0m, 500m) ||
                !Pct(d.ExtraCullPct, 0m, 100m) || !Pct(d.PriceDropPct, 0m, 90m)) return null;
            drought = new Drought(d.Year - baseYear,
                d.WeaningDropPct ?? 30m, d.FeedIncreasePct ?? 100m, d.ExtraCullPct ?? 15m, d.PriceDropPct ?? 15m);
        }

        Standstill? standstill = null;
        if (s.Standstill is { } f)
        {
            if (f.Year < baseYear || f.Year >= baseYear + years) return null;
            if (f.StartMonth is < 1 or > 12 || f.Months is < 1 or > 12) return null;
            if (!Pct(f.PriceDropPct, 0m, 90m) || !Pct(f.FeedIncreasePct, 0m, 500m)) return null;
            standstill = new Standstill(f.Year - baseYear, f.StartMonth, f.Months, f.PriceDropPct ?? 10m, f.FeedIncreasePct ?? 50m);
        }

        return new Scenario(s.PriceChangePct ?? 0m, drought, standstill, s.CattleSystem);
    }

    [HttpDelete("{forecastId:guid}")]
    public async Task<IActionResult> DeleteForecast(Guid farmId, Guid forecastId)
    {
        await forecastService.DeleteForecastAsync(forecastId, farmId, CurrentUserId);
        return NoContent();
    }

    private static ForecastSummaryResponse MapToSummary(Forecast f) =>
        new(f.Id, f.FarmId, f.GeneratedAt, f.BaseYear, f.ForecastYears, f.Status);

    private static ForecastResponse MapToFullResponse(Forecast f) =>
        new(f.Id, f.FarmId, f.GeneratedAt, f.BaseYear, f.ForecastYears, f.Status,
            f.Years.Select(MapYear).ToList());

    private static ForecastYearResponse MapYear(ForecastYear y) =>
        new(y.Id, y.Year, y.TotalIncome, y.TotalExpenses, y.NetProfit,
            y.Lsu, y.BreakEvenIncome, y.MarginOfSafetyPct, y.BreakEvenHead, y.ProfitPerHa,
            y.Herd is null ? null : JsonSerializer.Deserialize<Dictionary<string, int>>(y.Herd),
            y.CapacityLsu, y.KgPerHa, y.CashLeft, ForecastEngine.ReadCashFlow(y.CashFlow),
            y.LineItems.Select(l => new ForecastLineItemResponse(
                l.Id, l.Category, l.Enterprise, l.Description, l.Quantity, l.UnitPrice, l.Amount, l.Type
            )).ToList());
}
