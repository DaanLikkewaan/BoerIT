using System.Globalization;
using System.Text.Json;
using BoerIT.Core.Models;

namespace BoerIT.Service.Forecasting;

/// <summary>
/// The year-by-year farm model. Pure maths, no database: given the farm's
/// parameters, its herd and its size, it works out every forecast year.
///
/// Each year:
///  1. Breeding females (cows, ewes) give birth; some young die.
///  2. Some breeding females die and some are culled (sold).
///  3. Enough female young are kept to replace them. They spend a year as
///     heifers / hoggets and then join the breeding herd.
///  4. The rest of the young are sold: a share this year, the rest next year.
///  5. Bulls and rams are replaced over their working life: old ones are sold,
///     new ones bought.
///  6. Feed, lick and vet are charged per large stock unit (LSU), so a cow
///     costs more than a lamb. Labour, rations and other running costs are
///     farm-wide. Prices and costs rise with inflation each year.
///
/// The wizard's live preview (BoerIT.UI/src/lib/calculations.ts) mirrors the
/// first-year numbers. Keep the two in step.
/// </summary>
public static class ForecastEngine
{
    /// <summary>Live mass of one large stock unit, as used by NAU budgets</summary>
    public const decimal KgPerLsu = 450m;

    /// <summary>Employer's social security (0.9%) plus ECA (2%) on cash pay and rations, as in the NAU budgets</summary>
    public const decimal LabourOnCostPct = 2.9m;

    /// <summary>Typical live mass per animal class, used when the farmer has not entered one</summary>
    public static readonly IReadOnlyDictionary<string, decimal> DefaultWeightsKg = new Dictionary<string, decimal>
    {
        ["cattle_cow"] = 450m,
        ["cattle_bull"] = 750m,
        ["cattle_tolly"] = 200m,
        ["cattle_heifer"] = 330m,
        ["sheep_ewe"] = 55m,
        ["sheep_ram"] = 80m,
        ["sheep_lamb"] = 25m,
        ["sheep_hogget"] = 45m,
    };

    /// <summary>Running costs entered as one amount a year</summary>
    public static readonly string[] YearlyCostKeys = ["fuel", "repairs", "insurance", "electricity", "admin"];

    /// <summary>Costs that rise and fall with the herd or with sales; everything else is a fixed cost</summary>
    private static readonly HashSet<string> VariableCategories = ["Feed", "Lick", "Veterinary", "Selling Costs"];

    public static List<ForecastYear> Run(
        int baseYear,
        int years,
        IReadOnlyDictionary<string, string> parameters,
        IReadOnlyList<LivestockGroup> groups,
        decimal landHectares)
    {
        var settings = ModelSettings.From(parameters);
        var herd = groups.ToDictionary(g => $"{g.Species}_{g.Category}", g => g.CurrentCount);
        var weights = DefaultWeightsKg.ToDictionary(
            kv => kv.Key,
            kv => groups.FirstOrDefault(g => $"{g.Species}_{g.Category}" == kv.Key)?.AverageWeightKg is { } w and > 0 ? w : kv.Value);

        decimal WeightOf(string key) => weights.GetValueOrDefault(key, 0m);
        decimal LsuOf(IReadOnlyDictionary<string, int> h) => h.Sum(kv => kv.Value * WeightOf(kv.Key)) / KgPerLsu;

        var baseLsu = LsuOf(herd);
        var result = new List<ForecastYear>();

        for (int i = 0; i < years; i++)
        {
            var priceFactor = Factor(settings.PriceInflationPct, i);
            var costFactor = Factor(settings.CostInflationPct, i);
            var lines = new List<ForecastLineItem>();
            var next = new Dictionary<string, int>(herd);
            var lsu = LsuOf(herd);

            // ── Animals ──────────────────────────────────────────────────────
            var cattle = SimulateSpecies(settings.Cattle, herd, next, priceFactor, costFactor, WeightOf, lines);
            var sheep = SimulateSpecies(settings.Sheep, herd, next, priceFactor, costFactor, WeightOf, lines);

            // ── Herd costs, shared by LSU ────────────────────────────────────
            lines.Add(PerLsuCost("Feed", "feed", settings.Feed, baseLsu, lsu, costFactor));
            lines.Add(PerLsuCost("Lick", "lick", settings.Lick, baseLsu, lsu, costFactor));
            lines.Add(PerLsuCost("Veterinary", "vet", settings.Vet, baseLsu, lsu, costFactor));

            // ── Labour ───────────────────────────────────────────────────────
            var wage = Round(settings.WageMonthly * costFactor);
            var ration = Round(settings.RationMonthly * costFactor);
            var wageTotal = Round(wage * 12 * settings.Workers);
            var rationTotal = Round(ration * 12 * settings.Workers);
            lines.AddIfAny(Expense("Labour", null, new { k = "labour", n = settings.Workers, m = wage }, settings.Workers, wage * 12, wageTotal));
            lines.AddIfAny(Expense("Labour", null, new { k = "rations", n = settings.Workers, m = ration }, settings.Workers, ration * 12, rationTotal));
            var onCost = Round((wageTotal + rationTotal) * LabourOnCostPct / 100m);
            lines.AddIfAny(Expense("Labour", null, new { k = "labourOnCost", pct = LabourOnCostPct }, 1, onCost, onCost));

            // ── Other running costs ──────────────────────────────────────────
            foreach (var key in YearlyCostKeys)
            {
                var amount = Round(settings.YearlyCosts.GetValueOrDefault(key) * costFactor);
                lines.AddIfAny(Expense("Running Costs", null, new { k = "yearlyCost", c = key, amt = amount }, 1, amount, amount));
            }

            // ── Selling costs: commission, levies and insurance on sales ─────
            var salesIncome = lines.Where(l => l.Type == "income").Sum(l => l.Amount);
            var sellingPctCost = Round(salesIncome * settings.SellingCostPct / 100m);
            lines.AddIfAny(Expense("Selling Costs", null, new { k = "sellingPct", pct = settings.SellingCostPct, sales = salesIncome }, 1, sellingPctCost, sellingPctCost));

            // ── Totals and how safe the year is ──────────────────────────────
            var totalIncome = salesIncome;
            var totalExpenses = lines.Where(l => l.Type == "expense").Sum(l => l.Amount);
            var netProfit = totalIncome - totalExpenses;
            var variable = lines.Where(l => l.Type == "expense" && VariableCategories.Contains(l.Category)).Sum(l => l.Amount);
            var fixedCosts = totalExpenses - variable;
            var contribution = totalIncome - variable;

            decimal? breakEvenIncome = null, marginOfSafetyPct = null, breakEvenHead = null;
            if (totalIncome > 0 && contribution > 0)
            {
                breakEvenIncome = Round(fixedCosts * totalIncome / contribution);
                marginOfSafetyPct = Math.Round((totalIncome - breakEvenIncome.Value) / totalIncome * 100m, 1);

                // Head counts only add up when one kind of animal is sold
                var soldBySpecies = new[] { cattle, sheep }.Where(s => s.HeadSold > 0).ToList();
                if (soldBySpecies.Count == 1)
                    breakEvenHead = Math.Round(soldBySpecies[0].HeadSold * breakEvenIncome.Value / totalIncome, 1);
            }

            result.Add(new ForecastYear
            {
                Id = Guid.NewGuid(),
                Year = baseYear + i,
                TotalIncome = totalIncome,
                TotalExpenses = totalExpenses,
                NetProfit = netProfit,
                Lsu = Math.Round(lsu, 2),
                BreakEvenIncome = breakEvenIncome,
                MarginOfSafetyPct = marginOfSafetyPct,
                BreakEvenHead = breakEvenHead,
                ProfitPerHa = landHectares > 0 ? Round(netProfit / landHectares) : null,
                Herd = JsonSerializer.Serialize(herd.Where(kv => kv.Value > 0).ToDictionary(kv => kv.Key, kv => kv.Value)),
                LineItems = lines,
            });

            herd = next;
        }

        return result;
    }

    // ── One species ──────────────────────────────────────────────────────────

    private record SpeciesResult(decimal HeadSold);

    private static SpeciesResult SimulateSpecies(
        BreedingSettings s,
        IReadOnlyDictionary<string, int> herd,
        Dictionary<string, int> next,
        decimal priceFactor,
        decimal costFactor,
        Func<string, decimal> weightOf,
        List<ForecastLineItem> lines)
    {
        var flow = HerdFlow.For(s,
            herd.GetValueOrDefault(s.BreedersKey),
            herd.GetValueOrDefault(s.SiresKey));
        var youngOnHand = herd.GetValueOrDefault(s.YoungKey);
        var replacementsOnHand = herd.GetValueOrDefault(s.ReplacementsKey);

        var salesCategory = s.Species == "cattle" ? "Cattle Sales" : "Sheep Sales";

        // Young stock: those on hand now, and those born this year
        var youngPpk = Round(s.YoungPricePerKg * priceFactor);
        var youngPrice = Round(s.YoungWeightKg * youngPpk);
        lines.AddIfAny(Income(salesCategory, s.Species, new { k = s.OnHandLineKey, kg = s.YoungWeightKg, ppk = youngPpk }, youngOnHand, youngPrice));
        lines.AddIfAny(Income(salesCategory, s.Species, new { k = s.SoldLineKey, kg = s.YoungWeightKg, ppk = youngPpk }, flow.Sold, youngPrice));

        // Culled breeding females and old sires
        var cullPpk = Round(s.CullPricePerKg * priceFactor);
        var cullPrice = Round(s.CullWeightKg * cullPpk);
        lines.AddIfAny(Income(salesCategory, s.Species, new { k = s.CullLineKey, kg = s.CullWeightKg, ppk = cullPpk }, flow.Culled, cullPrice));

        var sireWeight = weightOf(s.SiresKey);
        var sirePrice = Round(sireWeight * cullPpk);
        lines.AddIfAny(Income(salesCategory, s.Species, new { k = s.OldSireLineKey, kg = sireWeight, ppk = cullPpk }, flow.SiresReplaced, sirePrice));

        // New sires bought to replace the old ones
        var newSirePrice = Round(s.SirePrice * costFactor);
        lines.AddIfAny(Expense("Animal Purchases", s.Species, new { k = s.SireBoughtLineKey, price = newSirePrice }, flow.SiresReplaced, newSirePrice, Round(flow.SiresReplaced * newSirePrice)));

        // Transport of everything sold
        var headSold = youngOnHand + flow.Sold + flow.Culled + flow.SiresReplaced;
        var transport = Round(s.TransportPerHead * costFactor);
        lines.AddIfAny(Expense("Selling Costs", s.Species, new { k = "transport", sp = s.Species, per = transport }, headSold, transport, Round(headSold * transport)));

        // The herd at the start of next year
        next[s.BreedersKey] = flow.BreedersLeft + replacementsOnHand;
        next[s.ReplacementsKey] = flow.Kept;
        next[s.YoungKey] = flow.Carried;

        return new SpeciesResult(headSold);
    }

    // ── Line helpers ─────────────────────────────────────────────────────────

    private static ForecastLineItem PerLsuCost(string category, string key, PeriodCost cost, decimal baseLsu, decimal lsu, decimal costFactor)
    {
        if (baseLsu <= 0)
        {
            var total = Round(cost.AnnualTotal * costFactor);
            return Expense(category, null, new { k = "periodCost", c = key, amt = cost.Amount, p = cost.Period }, 1, total, total);
        }

        var perLsu = cost.AnnualTotal / baseLsu * costFactor;
        return Expense(category, null,
            new { k = "periodCost", c = key, amt = cost.Amount, p = cost.Period, pl = Round(perLsu) },
            Math.Round(lsu, 2), Round(perLsu), Round(perLsu * lsu));
    }

    private static ForecastLineItem Income(string category, string species, object details, decimal quantity, decimal pricePerHead) => new()
    {
        Id = Guid.NewGuid(),
        Category = category,
        Enterprise = species,
        Description = Describe(details),
        Quantity = quantity,
        UnitPrice = pricePerHead,
        Amount = Round(quantity * pricePerHead),
        Type = "income",
    };

    private static ForecastLineItem Expense(string category, string? species, object details, decimal quantity, decimal unitPrice, decimal amount) => new()
    {
        Id = Guid.NewGuid(),
        Category = category,
        Enterprise = species ?? "farm",
        Description = Describe(details),
        Quantity = quantity,
        UnitPrice = Round(unitPrice),
        Amount = amount,
        Type = "expense",
    };

    /// <summary>
    /// Line descriptions are stored as small JSON objects ({"k": key, ...values})
    /// rather than English sentences, so the UI can show them in the user's
    /// language and currency — and switching language also updates old forecasts.
    /// </summary>
    private static string Describe(object details) => JsonSerializer.Serialize(details);

    private static decimal Factor(decimal pct, int years) => (decimal)Math.Pow((double)(1 + pct / 100m), years);

    private static decimal Round(decimal v) => Math.Round(v, 2);

    /// <summary>Adds a line only when it has something in it.</summary>
    private static void AddIfAny(this List<ForecastLineItem> items, ForecastLineItem item)
    {
        if (item.Quantity > 0 && item.Amount != 0) items.Add(item);
    }

    internal static decimal Param(IReadOnlyDictionary<string, string> p, string key, decimal fallback) =>
        p.TryGetValue(key, out var raw) &&
        decimal.TryParse(raw, NumberStyles.Number, CultureInfo.InvariantCulture, out var v)
            ? v : fallback;
}

/// <summary>
/// What happens to one breeding herd in a year. Counts are whole animals
/// (rounded the same way in the UI preview); sires replaced may be a fraction,
/// which spreads the cost of a bull or ram over its working life.
/// </summary>
public record HerdFlow(
    int Born, int Deaths, int Culled, int Kept, int Sold, int Carried, int BreedersLeft, decimal SiresReplaced)
{
    public static HerdFlow For(BreedingSettings s, int breeders, int sires)
    {
        var born = (int)(breeders * s.BirthRate * (1 - s.YoungMortality));       // young that survive, rounded down
        var deaths = (int)Math.Round(breeders * s.BreederMortality);
        var culled = Math.Min((int)Math.Round(breeders * s.CullRate), breeders - deaths);
        var kept = Math.Min(born / 2, deaths + culled);                          // females kept to hold the herd's size
        var forSale = born - kept;
        var sold = (int)Math.Round(forSale * s.YoungSoldShare);
        var siresReplaced = s.SireYears > 0 ? Math.Round(sires / s.SireYears, 2) : 0m;
        return new HerdFlow(born, deaths, culled, kept, sold, forSale - sold, breeders - deaths - culled, siresReplaced);
    }
}

/// <summary>A farm-wide cost entered per month or per quarter.</summary>
public record PeriodCost(decimal Amount, string Period)
{
    public decimal AnnualTotal => Amount * (Period == "quarter" ? 4 : 12);
}

/// <summary>Production settings for one species, with the herd keys it moves animals between.</summary>
public record BreedingSettings(
    string Species,
    string BreedersKey, string ReplacementsKey, string YoungKey, string SiresKey,
    string OnHandLineKey, string SoldLineKey, string CullLineKey, string OldSireLineKey, string SireBoughtLineKey,
    decimal BirthRate, decimal YoungMortality, decimal YoungSoldShare,
    decimal YoungWeightKg, decimal YoungPricePerKg,
    decimal BreederMortality, decimal CullRate, decimal CullWeightKg, decimal CullPricePerKg,
    decimal SirePrice, decimal SireYears, decimal TransportPerHead);

/// <summary>
/// All model inputs read from the farm parameters. The defaults mirror
/// DEFAULT_PARAMETERS in BoerIT.UI/src/constants/livestock.ts.
/// </summary>
public record ModelSettings(
    BreedingSettings Cattle,
    BreedingSettings Sheep,
    PeriodCost Feed, PeriodCost Lick, PeriodCost Vet,
    decimal Workers, decimal WageMonthly, decimal RationMonthly,
    IReadOnlyDictionary<string, decimal> YearlyCosts,
    decimal SellingCostPct,
    decimal PriceInflationPct, decimal CostInflationPct)
{
    public static ModelSettings From(IReadOnlyDictionary<string, string> p)
    {
        decimal D(string key, decimal fallback) => ForecastEngine.Param(p, key, fallback);
        decimal Pct(string key, decimal fallback) => D(key, fallback) / 100m;
        decimal Share(string key, decimal fallback) => Math.Clamp(D(key, fallback), 0m, 100m) / 100m;

        PeriodCost Period(string prefix, decimal amount, string defaultPeriod = "month") => new(
            D($"{prefix}_cost_amount", amount),
            p.TryGetValue($"{prefix}_cost_period", out var raw) ? (raw == "quarter" ? "quarter" : "month") : defaultPeriod);

        var cattle = new BreedingSettings(
            "cattle", "cattle_cow", "cattle_heifer", "cattle_tolly", "cattle_bull",
            "tolliesOnHand", "calvesSold", "cullCows", "oldBulls", "bullsBought",
            BirthRate: Pct("cattle_calving_rate_pct", 85m),
            YoungMortality: Pct("cattle_calf_mortality_pct", 3m),
            YoungSoldShare: Share("cattle_calves_sold_pct", 80m),
            YoungWeightKg: D("cattle_tolly_sale_weight_kg", 230m),
            YoungPricePerKg: D("cattle_tolly_price_per_kg", 37m),
            BreederMortality: Pct("cattle_cow_mortality_pct", 2m),
            CullRate: Pct("cattle_cow_cull_pct", 15m),
            CullWeightKg: D("cattle_cull_cow_weight_kg", 450m),
            CullPricePerKg: D("cattle_cull_cow_price_per_kg", 28m),
            SirePrice: D("cattle_bull_price", 50000m),
            SireYears: D("cattle_bull_years", 4m),
            TransportPerHead: D("cattle_transport_per_head", 400m));

        var sheep = new BreedingSettings(
            "sheep", "sheep_ewe", "sheep_hogget", "sheep_lamb", "sheep_ram",
            "lambsOnHand", "lambsSold", "cullEwes", "oldRams", "ramsBought",
            BirthRate: Pct("sheep_lambing_rate_pct", 90m),
            YoungMortality: Pct("sheep_lamb_mortality_pct", 5m),
            YoungSoldShare: Share("sheep_lambs_sold_pct", 70m),
            YoungWeightKg: D("sheep_lamb_sale_weight_kg", 40m),
            YoungPricePerKg: D("sheep_lamb_price_per_kg", 30m),
            BreederMortality: Pct("sheep_ewe_mortality_pct", 4m),
            CullRate: Pct("sheep_ewe_cull_pct", 20m),
            CullWeightKg: D("sheep_cull_ewe_weight_kg", 55m),
            CullPricePerKg: D("sheep_cull_ewe_price_per_kg", 26m),
            SirePrice: D("sheep_ram_price", 10000m),
            SireYears: D("sheep_ram_years", 4m),
            TransportPerHead: D("sheep_transport_per_head", 20m));

        var yearlyDefaults = new Dictionary<string, decimal>
        {
            ["fuel"] = 60000m, ["repairs"] = 40000m, ["insurance"] = 20000m, ["electricity"] = 15000m, ["admin"] = 40000m,
        };

        return new ModelSettings(
            cattle, sheep,
            Period("feed", 5000m), Period("lick", 3000m), Period("vet", 4000m, "quarter"),
            Workers: D("worker_count", 2m),
            WageMonthly: D("labour_cost_per_worker_monthly", 3500m),
            RationMonthly: D("ration_per_worker_monthly", 650m),
            YearlyCosts: ForecastEngine.YearlyCostKeys.ToDictionary(k => k, k => D($"{k}_cost_annual", yearlyDefaults[k])),
            SellingCostPct: D("selling_cost_pct", 7m),
            PriceInflationPct: D("price_inflation_pct", 4m),
            CostInflationPct: D("cost_inflation_pct", 5m));
    }
}
