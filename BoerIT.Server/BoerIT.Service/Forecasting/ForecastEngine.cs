using System.Globalization;
using System.Text.Json;
using BoerIT.Core.Models;

namespace BoerIT.Service.Forecasting;

/// <summary>
/// The year-by-year farm model. Pure maths, no database: given the farm's
/// parameters, its herd, its size and the market price list, it works out
/// every forecast year.
///
/// Each year, per species:
///  1. Breeding females (cows, ewes) give birth; some young die. Half the
///     young that survive are male, half female.
///  2. Some breeding females die and some are culled (sold).
///  3. Female young are kept to reach the herd target (grow, hold or reduce
///     from today's size) two years on: they spend a year as heifers /
///     hoggets and then join the breeding herd.
///  4. Of the other young, a share is sold at weaning; the rest are raised and
///     sold older (oxen, older lambs). Oxen can be raised one or two years.
///  5. Bulls and rams are replaced over their working life, and bought or sold
///     to keep the same number per breeding female as the farm has today.
///  6. Every class sold has a channel (auction: price per kg live; abattoir:
///     price per kg carcass), a weight and a price. Prices come from the
///     reference price list unless the farmer typed their own.
///
/// Farm-wide: feed, lick and vet are charged per large stock unit (LSU), so a
/// cow costs more than a lamb. Labour, rations and other running costs are
/// fixed. Auction commission is charged on auction sales, levies and insurance
/// on all sales. Prices and costs rise with inflation each year.
///
/// The wizard shows the first years of this same model through the preview
/// endpoint (POST /api/farms/{id}/forecasts/preview), so the two can't differ.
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
        ["cattle_tolly"] = 300m,
        ["cattle_heifer"] = 330m,
        ["cattle_ox"] = 420m,
        ["sheep_ewe"] = 55m,
        ["sheep_ram"] = 80m,
        ["sheep_lamb"] = 30m,
        ["sheep_hogget"] = 45m,
    };

    /// <summary>Running costs entered as one amount a year</summary>
    public static readonly string[] YearlyCostKeys = ["fuel", "repairs", "insurance", "electricity", "admin"];

    /// <summary>Costs that rise and fall with the herd or with sales; everything else is a fixed cost</summary>
    private static readonly HashSet<string> VariableCategories = ["Feed", "Lick", "Veterinary", "Selling Costs"];

    /// <summary>The forecast years only, as stored.</summary>
    public static List<ForecastYear> Run(
        int baseYear,
        int years,
        IReadOnlyDictionary<string, string> parameters,
        IReadOnlyList<LivestockGroup> groups,
        decimal landHectares,
        IReadOnlyList<ReferencePrice> prices) =>
        Simulate(baseYear, years, parameters, groups, landHectares, prices).Select(y => y.Year).ToList();

    /// <summary>The forecast years with the herd flow and sales of each species, for the wizard preview.</summary>
    public static List<EngineYear> Simulate(
        int baseYear,
        int years,
        IReadOnlyDictionary<string, string> parameters,
        IReadOnlyList<LivestockGroup> groups,
        decimal landHectares,
        IReadOnlyList<ReferencePrice> prices)
    {
        var settings = ModelSettings.From(parameters, prices);
        var herd = groups.ToDictionary(g => $"{g.Species}_{g.Category}", g => g.CurrentCount);
        var weights = DefaultWeightsKg.ToDictionary(
            kv => kv.Key,
            kv => groups.FirstOrDefault(g => $"{g.Species}_{g.Category}" == kv.Key)?.AverageWeightKg is { } w and > 0 ? w : kv.Value);

        decimal WeightOf(string key) => weights.GetValueOrDefault(key, 0m);
        decimal LsuOf(IReadOnlyDictionary<string, int> h) => h.Sum(kv => kv.Value * WeightOf(kv.Key)) / KgPerLsu;

        // Bulls and rams per breeding female today; kept the same as the herd changes
        decimal SireRatio(BreedingSettings s)
        {
            var breeders = herd.GetValueOrDefault(s.BreedersKey);
            return breeders > 0 ? (decimal)herd.GetValueOrDefault(s.SiresKey) / breeders : 0m;
        }
        var cattleRatio = SireRatio(settings.Cattle);
        var sheepRatio = SireRatio(settings.Sheep);
        var cattleStart = herd.GetValueOrDefault(settings.Cattle.BreedersKey);
        var sheepStart = herd.GetValueOrDefault(settings.Sheep.BreedersKey);

        var baseLsu = LsuOf(herd);
        var result = new List<EngineYear>();

        for (int i = 0; i < years; i++)
        {
            var priceFactor = Factor(settings.PriceInflationPct, i);
            var costFactor = Factor(settings.CostInflationPct, i);
            var lines = new List<ForecastLineItem>();
            var next = new Dictionary<string, int>(herd);
            var lsu = LsuOf(herd);

            // ── Animals ──────────────────────────────────────────────────────
            var cattle = SimulateSpecies(settings.Cattle, cattleRatio, cattleStart, i, herd, next, priceFactor, costFactor, lines);
            var sheep = SimulateSpecies(settings.Sheep, sheepRatio, sheepStart, i, herd, next, priceFactor, costFactor, lines);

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

            // ── Selling costs: commission on auction sales, levies on all sales ─
            var salesIncome = lines.Where(l => l.Type == "income").Sum(l => l.Amount);
            var auctionSales = cattle.AuctionSales + sheep.AuctionSales;
            var commission = Round(auctionSales * settings.AuctionCommissionPct / 100m);
            lines.AddIfAny(Expense("Selling Costs", null, new { k = "commission", pct = settings.AuctionCommissionPct, sales = auctionSales }, 1, commission, commission));
            var levies = Round(salesIncome * settings.SellingCostPct / 100m);
            lines.AddIfAny(Expense("Selling Costs", null, new { k = "levies", pct = settings.SellingCostPct, sales = salesIncome }, 1, levies, levies));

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

            var year = new ForecastYear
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
            };
            result.Add(new EngineYear(year, cattle, sheep));

            herd = next;
        }

        return result;
    }

    // ── One species ──────────────────────────────────────────────────────────

    private static SpeciesYear SimulateSpecies(
        BreedingSettings s,
        decimal sireRatio,
        int startBreeders,
        int yearIndex,
        IReadOnlyDictionary<string, int> herd,
        Dictionary<string, int> next,
        decimal priceFactor,
        decimal costFactor,
        List<ForecastLineItem> lines)
    {
        var breeders = herd.GetValueOrDefault(s.BreedersKey);
        var replacements = herd.GetValueOrDefault(s.ReplacementsKey);
        var young = herd.GetValueOrDefault(s.YoungKey);
        var older = s.OlderKey is null ? 0 : herd.GetValueOrDefault(s.OlderKey);
        var sires = herd.GetValueOrDefault(s.SiresKey);

        // Births, deaths and culls
        var born = (int)(breeders * s.BirthRate * (1 - s.YoungMortality));      // young that survive, rounded down
        var males = born / 2;
        var females = born - males;
        var deaths = (int)Math.Round(breeders * s.BreederMortality);
        var culled = Math.Min((int)Math.Round(breeders * s.CullRate), breeders - deaths);

        // Female young kept now join the breeding herd in two years. Keep enough
        // to reach the herd target then, after next year's deaths and culls.
        var breedersNext = breeders - deaths - culled + replacements;
        var baseSize = startBreeders > 0 ? startBreeders : breedersNext;
        var target = (decimal)baseSize * (decimal)Math.Pow((double)(1 + s.HerdChangePct / 100m), yearIndex + 2);
        var survivingNextYear = breedersNext * (1 - s.BreederMortality - s.CullRate);
        var kept = Math.Clamp((int)Math.Round(target - survivingNextYear), 0, females);
        var spareFemales = females - kept;

        // The rest: a share sold at weaning, the others raised and sold older
        var weanersMale = (int)Math.Round(males * s.WeanedSoldShare);
        var weanersFemale = (int)Math.Round(spareFemales * s.WeanedSoldShare);
        var carried = males - weanersMale + spareFemales - weanersFemale;

        // Young stock raised for sale: sold this year, or (oxen kept 2 years) moved up a class
        var twoYears = s.OlderKey is not null && s.GrowOutYears >= 2;
        var grownSold = twoYears ? older : young + older;

        // Bulls and rams: replace those at the end of their working life, and
        // keep the same number per breeding female as the herd grows or shrinks
        var siresNeeded = sireRatio > 0 && breedersNext > 0
            ? Math.Max(1, (int)Math.Round(breedersNext * sireRatio))
            : sireRatio > 0 ? 0 : sires;
        var siresReplaced = s.SireYears > 0 ? Math.Round(Math.Min(sires, siresNeeded) / s.SireYears, 2) : 0m;
        var siresBought = siresReplaced + Math.Max(0, siresNeeded - sires);
        var siresSold = siresReplaced + Math.Max(0, sires - siresNeeded);

        // ── Sales ────────────────────────────────────────────────────────────
        var sales = new List<SaleLine>();
        var salesCategory = s.Species == "cattle" ? "Cattle Sales" : "Sheep Sales";

        void Sell(string saleClass, decimal head)
        {
            if (head <= 0) return;
            var terms = s.Sales[saleClass];
            var ppk = Round(terms.PricePerKg * priceFactor);
            var perHead = Round(terms.Kg * ppk);
            var line = Income(salesCategory, s.Species,
                new { k = "sale", sp = s.Species, c = saleClass, ch = terms.Channel, b = terms.Basis, kg = terms.Kg, ppk },
                head, perHead);
            lines.AddIfAny(line);
            sales.Add(new SaleLine(saleClass, head, terms.Channel, terms.Basis, terms.Kg, ppk, perHead, line.Amount));
        }

        if (s.YoungMaleClass == s.YoungFemaleClass)
            Sell(s.YoungMaleClass, weanersMale + weanersFemale);
        else
        {
            Sell(s.YoungMaleClass, weanersMale);
            Sell(s.YoungFemaleClass, weanersFemale);
        }
        Sell(s.GrownClass, grownSold);
        Sell(s.CullClass, culled);
        Sell(s.OldSireClass, siresSold);

        // New sires bought
        var newSirePrice = Round(s.SirePrice * costFactor);
        lines.AddIfAny(Expense("Animal Purchases", s.Species, new { k = s.SireBoughtLineKey, price = newSirePrice }, siresBought, newSirePrice, Round(siresBought * newSirePrice)));

        // Transport of everything sold
        var headSold = sales.Sum(x => x.Head);
        var transport = Round(s.TransportPerHead * costFactor);
        lines.AddIfAny(Expense("Selling Costs", s.Species, new { k = "transport", sp = s.Species, per = transport }, headSold, transport, Round(headSold * transport)));

        // The herd at the start of next year
        next[s.BreedersKey] = breedersNext;
        next[s.ReplacementsKey] = kept;
        next[s.YoungKey] = carried;
        if (s.OlderKey is not null) next[s.OlderKey] = twoYears ? young : 0;
        next[s.SiresKey] = siresNeeded;

        return new SpeciesYear(
            s.Species, breeders, replacements, young, older, sires,
            born, deaths, culled, kept, weanersMale, weanersFemale, carried, grownSold,
            siresBought, siresSold, breedersNext,
            sales, sales.Sum(x => x.Amount), sales.Where(x => x.Channel == "auction").Sum(x => x.Amount), headSold);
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
        TryParam(p, key) ?? fallback;

    internal static decimal? TryParam(IReadOnlyDictionary<string, string> p, string key) =>
        p.TryGetValue(key, out var raw) &&
        decimal.TryParse(raw, NumberStyles.Number, CultureInfo.InvariantCulture, out var v)
            ? v : null;
}

// ── Results ──────────────────────────────────────────────────────────────────

/// <summary>One forecast year with the detail of each species behind it.</summary>
public record EngineYear(ForecastYear Year, SpeciesYear Cattle, SpeciesYear Sheep);

/// <summary>What happened to one species in a year: the herd at the start, the flow and the sales.</summary>
public record SpeciesYear(
    string Species,
    int Breeders, int Replacements, int Young, int Older, int Sires,
    int Born, int Deaths, int Culled, int Kept,
    int WeanersMaleSold, int WeanersFemaleSold, int Carried, int GrownSold,
    decimal SiresBought, decimal SiresSold, int BreedersNext,
    IReadOnlyList<SaleLine> Sales, decimal Income, decimal AuctionSales, decimal HeadSold);

/// <summary>One class of animal sold in a year.</summary>
public record SaleLine(
    string SaleClass, decimal Head, string Channel, string Basis,
    decimal Kg, decimal PricePerKg, decimal PricePerHead, decimal Amount);

// ── Settings ─────────────────────────────────────────────────────────────────

/// <summary>A farm-wide cost entered per month or per quarter.</summary>
public record PeriodCost(decimal Amount, string Period)
{
    public decimal AnnualTotal => Amount * (Period == "quarter" ? 4 : 12);
}

/// <summary>
/// A class of animal that can be sold, with the channels it can go through
/// and the defaults used when the farmer has not entered anything.
/// </summary>
public record SaleClassDef(
    string Species, string Key, string[] Channels, string DefaultChannel,
    decimal DefaultLiveKg, decimal DefaultCarcassKg,
    decimal FallbackAuctionPricePerKg, decimal FallbackAbattoirPricePerKg)
{
    public static readonly SaleClassDef[] All =
    [
        new("cattle", "weaner_m",   ["auction"],             "auction",  230m, 0m,   37.98m, 0m),
        new("cattle", "weaner_f",   ["auction"],             "auction",  210m, 0m,   33.53m, 0m),
        new("cattle", "ox",         ["auction", "abattoir"], "abattoir", 400m, 215m, 38.25m, 74.00m),
        new("cattle", "cull_cow",   ["auction", "abattoir"], "abattoir", 450m, 225m, 31.51m, 64.00m),
        new("cattle", "old_bull",   ["auction", "abattoir"], "abattoir", 750m, 400m, 34.92m, 60.00m),
        new("sheep",  "lamb",       ["auction", "abattoir"], "abattoir", 40m,  18m,  38.80m, 93.04m),
        new("sheep",  "older_lamb", ["auction", "abattoir"], "abattoir", 50m,  23m,  38.80m, 66.96m),
        new("sheep",  "cull_ewe",   ["auction", "abattoir"], "abattoir", 55m,  25m,  38.80m, 62.61m),
        new("sheep",  "old_ram",    ["auction", "abattoir"], "abattoir", 80m,  36m,  38.80m, 52.61m),
    ];
}

/// <summary>
/// How one class is sold: through which channel, the weight paid on (live at
/// auction, carcass at the abattoir) and the price per kg. Where the price came
/// from is kept so the wizard can show it.
/// </summary>
public record SaleTerms(
    string SaleClass, string Channel, string Basis, decimal Kg, decimal PricePerKg,
    bool OwnPrice, decimal? MarketPricePerKg, string? Grade, string? Source, DateTime? AsOf)
{
    public decimal PricePerHead => Math.Round(Kg * PricePerKg, 2);

    public static SaleTerms Resolve(SaleClassDef def, IReadOnlyDictionary<string, string> p, IReadOnlyList<ReferencePrice> prices)
    {
        var prefix = $"{def.Species}_{def.Key}";
        var channel = p.TryGetValue($"{prefix}_channel", out var c) && def.Channels.Contains(c) ? c : def.DefaultChannel;
        var basis = channel == "abattoir" ? "carcass" : "live";
        var kg = channel == "abattoir"
            ? ForecastEngine.Param(p, $"{prefix}_carcass_kg", def.DefaultCarcassKg)
            : ForecastEngine.Param(p, $"{prefix}_live_kg", def.DefaultLiveKg);

        var market = prices.FirstOrDefault(r => r.Species == def.Species && r.SaleClass == def.Key && r.Channel == channel);
        var marketPrice = market?.PricePerKg
            ?? (channel == "abattoir" ? def.FallbackAbattoirPricePerKg : def.FallbackAuctionPricePerKg);
        var own = ForecastEngine.TryParam(p, $"{prefix}_price_{channel}");

        return new SaleTerms(def.Key, channel, basis, kg, own ?? marketPrice, own is not null,
            marketPrice, market?.Grade, market?.Source, market?.AsOf);
    }
}

/// <summary>Production and sales settings for one species, with the herd keys it moves animals between.</summary>
public record BreedingSettings(
    string Species,
    string BreedersKey, string ReplacementsKey, string YoungKey, string? OlderKey, string SiresKey,
    string YoungMaleClass, string YoungFemaleClass, string GrownClass, string CullClass, string OldSireClass,
    string SireBoughtLineKey,
    decimal BirthRate, decimal YoungMortality, decimal WeanedSoldShare, int GrowOutYears,
    decimal BreederMortality, decimal CullRate, decimal HerdChangePct,
    decimal SirePrice, decimal SireYears, decimal TransportPerHead,
    IReadOnlyDictionary<string, SaleTerms> Sales);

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
    decimal SellingCostPct, decimal AuctionCommissionPct,
    decimal PriceInflationPct, decimal CostInflationPct)
{
    public static ModelSettings From(IReadOnlyDictionary<string, string> p, IReadOnlyList<ReferencePrice> prices)
    {
        decimal D(string key, decimal fallback) => ForecastEngine.Param(p, key, fallback);
        decimal Pct(string key, decimal fallback) => D(key, fallback) / 100m;
        decimal Share(string key, decimal fallback) => Math.Clamp(D(key, fallback), 0m, 100m) / 100m;

        // Grow or reduce the breeding herd by a % a year; "hold" keeps it the same
        decimal HerdChange(string species)
        {
            var plan = p.GetValueOrDefault($"{species}_herd_plan", "hold");
            var pct = Math.Clamp(D($"{species}_herd_change_pct", 5m), 0m, 50m);
            return plan switch { "grow" => pct, "reduce" => -pct, _ => 0m };
        }

        IReadOnlyDictionary<string, SaleTerms> Sales(string species) => SaleClassDef.All
            .Where(d => d.Species == species)
            .ToDictionary(d => d.Key, d => SaleTerms.Resolve(d, p, prices));

        PeriodCost Period(string prefix, decimal amount, string defaultPeriod = "month") => new(
            D($"{prefix}_cost_amount", amount),
            p.TryGetValue($"{prefix}_cost_period", out var raw) ? (raw == "quarter" ? "quarter" : "month") : defaultPeriod);

        var cattle = new BreedingSettings(
            "cattle", "cattle_cow", "cattle_heifer", "cattle_tolly", "cattle_ox", "cattle_bull",
            "weaner_m", "weaner_f", "ox", "cull_cow", "old_bull", "bullsBought",
            BirthRate: Pct("cattle_calving_rate_pct", 85m),
            YoungMortality: Pct("cattle_calf_mortality_pct", 3m),
            WeanedSoldShare: Share("cattle_calves_sold_pct", 80m),
            GrowOutYears: D("cattle_ox_years", 1m) >= 2 ? 2 : 1,
            BreederMortality: Pct("cattle_cow_mortality_pct", 2m),
            CullRate: Pct("cattle_cow_cull_pct", 15m),
            HerdChangePct: HerdChange("cattle"),
            SirePrice: D("cattle_bull_price", 50000m),
            SireYears: D("cattle_bull_years", 4m),
            TransportPerHead: D("cattle_transport_per_head", 400m),
            Sales: Sales("cattle"));

        var sheep = new BreedingSettings(
            "sheep", "sheep_ewe", "sheep_hogget", "sheep_lamb", null, "sheep_ram",
            "lamb", "lamb", "older_lamb", "cull_ewe", "old_ram", "ramsBought",
            BirthRate: Pct("sheep_lambing_rate_pct", 90m),
            YoungMortality: Pct("sheep_lamb_mortality_pct", 5m),
            WeanedSoldShare: Share("sheep_lambs_sold_pct", 70m),
            GrowOutYears: 1,
            BreederMortality: Pct("sheep_ewe_mortality_pct", 4m),
            CullRate: Pct("sheep_ewe_cull_pct", 20m),
            HerdChangePct: HerdChange("sheep"),
            SirePrice: D("sheep_ram_price", 10000m),
            SireYears: D("sheep_ram_years", 4m),
            TransportPerHead: D("sheep_transport_per_head", 20m),
            Sales: Sales("sheep"));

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
            SellingCostPct: D("selling_cost_pct", 1m),
            AuctionCommissionPct: D("auction_commission_pct", 6m),
            PriceInflationPct: D("price_inflation_pct", 4m),
            CostInflationPct: D("cost_inflation_pct", 5m));
    }
}

/// <summary>An unsaved forecast run, with the settings it used.</summary>
public record ForecastPreview(IReadOnlyList<EngineYear> Years, ModelSettings Settings);
