namespace BoerIT.Core.Models;

public class Forecast
{
    public Guid Id { get; set; }
    public Guid FarmId { get; set; }
    public DateTime GeneratedAt { get; set; }
    public int BaseYear { get; set; }
    public int ForecastYears { get; set; }
    public string Status { get; set; } = string.Empty; // pending | completed | failed
    /// <summary>JSON copy of the parameters, herd and farm size used, so a forecast can always be explained</summary>
    public string? Inputs { get; set; }
    public List<ForecastYear> Years { get; set; } = [];
}

public class ForecastYear
{
    public Guid Id { get; set; }
    public Guid ForecastId { get; set; }
    public int Year { get; set; }
    public decimal TotalIncome { get; set; }
    public decimal TotalExpenses { get; set; }
    public decimal NetProfit { get; set; }
    /// <summary>Large stock units on the farm at the start of the year</summary>
    public decimal? Lsu { get; set; }
    /// <summary>Sales income needed to cover all costs</summary>
    public decimal? BreakEvenIncome { get; set; }
    /// <summary>How far sales income can fall, in percent, before the year makes a loss</summary>
    public decimal? MarginOfSafetyPct { get; set; }
    /// <summary>Animals that must be sold to cover all costs (only when one kind of animal is sold)</summary>
    public decimal? BreakEvenHead { get; set; }
    public decimal? ProfitPerHa { get; set; }
    /// <summary>JSON map of animals per class at the start of the year, e.g. {"cattle_cow":120}</summary>
    public string? Herd { get; set; }
    /// <summary>Large stock units the grazing can carry (grazing hectares ÷ hectares per LSU)</summary>
    public decimal? CapacityLsu { get; set; }
    /// <summary>Kg of live animal produced per hectare of grazing: sold, plus herd growth, less animals bought</summary>
    public decimal? KgPerHa { get; set; }
    /// <summary>Profit less loan capital repaid and the family's living costs</summary>
    public decimal? CashLeft { get; set; }
    /// <summary>JSON of the bank balance month by month: {"opening":0,"months":[{"in":0,"out":0,"balance":0}, …]}</summary>
    public string? CashFlow { get; set; }
    public List<ForecastLineItem> LineItems { get; set; } = [];
}

public class ForecastLineItem
{
    public Guid Id { get; set; }
    public Guid ForecastYearId { get; set; }
    public string Category { get; set; } = string.Empty;
    public string? Enterprise { get; set; } // cattle | sheep | farm
    public string Description { get; set; } = string.Empty;
    public decimal Quantity { get; set; }
    public decimal UnitPrice { get; set; }
    public decimal Amount { get; set; }
    /// <summary>income | expense | cash (money out that is not a cost: loan capital, family living costs)</summary>
    public string Type { get; set; } = string.Empty;
}
