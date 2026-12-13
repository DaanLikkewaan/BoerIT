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
