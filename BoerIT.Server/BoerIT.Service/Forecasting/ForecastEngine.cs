using System.Globalization;
using System.Text.Json;
using BoerIT.Core.Models;

namespace BoerIT.Service.Forecasting;

/// <summary>
/// The year-by-year farm model. Pure maths, no database: given the farm's
/// parameters, its herd, its size, its loans and the market price list, it
/// works out every forecast year.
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
///     price per kg carcass), a weight, a price and a month it is sold in.
///     Prices come from the reference price list unless the farmer typed their own.
///
/// Farm-wide: feed, lick and vet are charged per large stock unit (LSU), so a
/// cow costs more than a lamb. Labour, rations, other running costs, the
/// equipment reserve and loan interest are fixed. Auction commission is charged
/// on auction sales, levies and insurance on all sales. Prices and costs rise
/// with inflation each year.
///
/// Below the profit line: loan capital repaid and the family's living costs
/// give the money left at the end of the year. Every line has the months it is
/// paid in, which gives the bank balance month by month (sales are paid a
/// month after the sale if the farmer says so, so a December sale can land in
/// the next year). The grazing hectares and hectares per LSU give what the veld
/// can carry, to compare with the LSU on the farm.
///
/// The wizard shows the first years of this same model through the preview
/// endpoint (POST /api/farms/{id}/forecasts/preview), so the two can't differ.
///
/// A <see cref="Scenario"/> runs the same model with a drought, a foot-and-mouth
/// standstill, other prices or another way of selling calves, to compare with
/// the normal forecast.
/// </summary>
public static class ForecastEngine
{
    /// <summary>Live mass of one large stock unit, as used by NAU budgets</summary>
    public const decimal KgPerLsu = 450m;

    /// <summary>Employer's social security (0.9%) plus ECA (2%) on cash pay and rations, as in the NAU budgets</summary>
    public const decimal LabourOnCostPct = 2.9m;

    /// <summary>Hectares of veld one LSU needs when the farmer has not said, roughly central Namibia in a normal year</summary>
    public const decimal DefaultHaPerLsu = 15m;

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

    private static readonly JsonSerializerOptions JsonWeb = new(JsonSerializerDefaults.Web);

    /// <summary>The forecast years only, as stored.</summary>
    public static List<ForecastYear> Run(int baseYear, int years, FarmInputs inputs, Scenario? scenario = null) =>
        Simulate(baseYear, years, inputs, scenario).Select(y => y.Year).ToList();

    /// <summary>The grazing, and how many LSU it can carry, from the farm's size and settings.</summary>
    public static LandSummary Land(IReadOnlyDictionary<string, string> parameters, decimal landHectares)
    {
        var grazing = TryParam(parameters, "grazing_ha") is { } g and > 0 ? g : landHectares;
        var haPerLsu = Param(parameters, "ha_per_lsu", DefaultHaPerLsu);
        return new LandSummary(grazing, haPerLsu, grazing > 0 && haPerLsu > 0 ? Math.Round(grazing / haPerLsu, 1) : null);
    }

    /// <summary>The forecast years with the herd flow and sales of each species, for the wizard preview.</summary>
    public static List<EngineYear> Simulate(int baseYear, int years, FarmInputs inputs, Scenario? scenario = null)
    {
        scenario ??= Scenario.Normal;
        var (parameters, groups, landHectares, prices, loans) = inputs;
        parameters = scenario.Apply(parameters);
        var settings = ModelSettings.From(parameters, prices);
        var land = Land(parameters, landHectares);
        var herd = groups.ToDictionary(g => $"{g.Species}_{g.Category}", g => g.CurrentCount);
        var weights = DefaultWeightsKg.ToDictionary(
            kv => kv.Key,
            kv => groups.FirstOrDefault(g => $"{g.Species}_{g.Category}" == kv.Key)?.AverageWeightKg is { } w and > 0 ? w : kv.Value);

        decimal WeightOf(string key) => weights.GetValueOrDefault(key, 0m);
        decimal MassOf(IReadOnlyDictionary<string, int> h) => h.Sum(kv => kv.Value * WeightOf(kv.Key));
        decimal LsuOf(IReadOnlyDictionary<string, int> h) => MassOf(h) / KgPerLsu;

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

        var loanSchedules = loans.Select(l => (Loan: l, Years: LoanSchedule(l, years))).ToList();
        var baseLsu = LsuOf(herd);
        var balance = settings.OpeningBalance;
        decimal carryIn = 0m, carryOut = 0m; // money from a December sale that only arrives in January
        var held = new List<HeldSale>();      // animals a standstill kept from being sold before the year ended
        var result = new List<EngineYear>();

        for (int i = 0; i < years; i++)
        {
            var drought = scenario.Drought is { } d && d.YearIndex == i ? d : null;
            var priceFactor = Factor(settings.PriceInflationPct, i)
                * (1 + scenario.PriceChangePct / 100m)
                * (drought is null ? 1m : 1 - drought.PriceDropPct / 100m);
            var costFactor = Factor(settings.CostInflationPct, i);
            var ledger = new Ledger();
            var next = new Dictionary<string, int>(herd);
            var lsu = LsuOf(herd);
            var rules = SaleRules.For(scenario.Standstill, i, settings.PaymentDelayMonths);
            var heldNext = new List<HeldSale>();

            // ── Animals ──────────────────────────────────────────────────────
            var cattle = SimulateSpecies(InDrought(settings.Cattle, drought), cattleRatio, cattleStart, i, herd, next, priceFactor, costFactor, rules, held, heldNext, ledger);
            var sheep = SimulateSpecies(InDrought(settings.Sheep, drought), sheepRatio, sheepStart, i, herd, next, priceFactor, costFactor, rules, held, heldNext, ledger);
            held = heldNext;

            // ── Herd costs, shared by LSU ────────────────────────────────────
            var feed = ledger.Add(PerLsuCost("Feed", "feed", settings.Feed, baseLsu, lsu, costFactor), settings.Feed.When);
            var lick = ledger.Add(PerLsuCost("Lick", "lick", settings.Lick, baseLsu, lsu, costFactor), settings.Lick.When);
            ledger.Add(PerLsuCost("Veterinary", "vet", settings.Vet, baseLsu, lsu, costFactor), settings.Vet.When);

            // More feed and lick in a drought, and for animals kept on the farm in a standstill
            var feeding = new[] { feed, lick }.OfType<ForecastLineItem>().ToList();
            if (drought is { FeedIncreasePct: > 0 })
            {
                var extra = Round(feeding.Sum(l => l.Amount) * drought.FeedIncreasePct / 100m);
                ledger.Add(Expense("Lick", null, new { k = "droughtFeed", pct = drought.FeedIncreasePct }, 1, extra, extra),
                    Months.Mix(feeding.Select(l => (l.Amount, ledger.When[l]))));
            }
            if (scenario.Standstill is { FeedIncreasePct: > 0 } standstill && rules.Blocked.Length > 0)
            {
                var inStandstill = feeding.Sum(l => l.Amount * rules.Blocked.Sum(m => ledger.When[l][m - 1]));
                var extra = Round(inStandstill * standstill.FeedIncreasePct / 100m);
                ledger.Add(Expense("Lick", null, new { k = "standstillFeed", pct = standstill.FeedIncreasePct, mo = rules.Blocked.Length }, 1, extra, extra),
                    Months.In(rules.Blocked));
            }

            // ── Labour ───────────────────────────────────────────────────────
            var wage = Round(settings.WageMonthly * costFactor);
            var ration = Round(settings.RationMonthly * costFactor);
            var wageTotal = Round(wage * 12 * settings.Workers);
            var rationTotal = Round(ration * 12 * settings.Workers);
            ledger.Add(Expense("Labour", null, new { k = "labour", n = settings.Workers, m = wage }, settings.Workers, wage * 12, wageTotal), Months.Even());
            ledger.Add(Expense("Labour", null, new { k = "rations", n = settings.Workers, m = ration }, settings.Workers, ration * 12, rationTotal), Months.Even());
            var onCost = Round((wageTotal + rationTotal) * LabourOnCostPct / 100m);
            ledger.Add(Expense("Labour", null, new { k = "labourOnCost", pct = LabourOnCostPct }, 1, onCost, onCost), Months.Even());

            // ── Other running costs, and saving for vehicles and equipment ───
            foreach (var key in YearlyCostKeys)
            {
                var amount = Round(settings.YearlyCosts.GetValueOrDefault(key) * costFactor);
                ledger.Add(Expense("Running Costs", null, new { k = "yearlyCost", c = key, amt = amount }, 1, amount, amount), Months.Even());
            }
            var reserve = Round(settings.EquipmentReserveAnnual * costFactor);
            ledger.Add(Expense("Running Costs", null, new { k = "equipment", amt = reserve }, 1, reserve, reserve), Months.Even());

            // ── Selling costs: commission on auction sales, levies on all sales ─
            var allSales = cattle.Sales.Concat(sheep.Sales).ToList();
            decimal[] PaidLike(IEnumerable<SaleLine> sales) =>
                Months.Mix(sales.Select(x => (x.Amount, Months.Shift(x.When, settings.PaymentDelayMonths))));
            var salesIncome = ledger.Lines.Where(l => l.Type == "income").Sum(l => l.Amount);
            var auctionSales = cattle.AuctionSales + sheep.AuctionSales;
            var commission = Round(auctionSales * settings.AuctionCommissionPct / 100m);
            ledger.Add(Expense("Selling Costs", null, new { k = "commission", pct = settings.AuctionCommissionPct, sales = auctionSales }, 1, commission, commission),
                PaidLike(allSales.Where(x => x.Channel == "auction")));
            var levies = Round(salesIncome * settings.SellingCostPct / 100m);
            ledger.Add(Expense("Selling Costs", null, new { k = "levies", pct = settings.SellingCostPct, sales = salesIncome }, 1, levies, levies),
                PaidLike(allSales));

            // ── Loans: interest is a cost, capital paid back is not ──────────
            foreach (var (loan, schedule) in loanSchedules)
            {
                var year = schedule[i];
                var when = loan.PaymentMonth is >= 1 and <= 12 ? Months.At(loan.PaymentMonth) : Months.Even();
                ledger.Add(Expense("Finance", null, new { k = "interest", name = loan.Name, pct = loan.InterestRatePct, bal = year.Start }, 1, year.Interest, year.Interest), when);
                ledger.Add(Cash("Finance", new { k = "capital", name = loan.Name, left = year.End }, 1, year.Capital, year.Capital), when);
            }

            // ── The family's living costs ────────────────────────────────────
            var living = Round(settings.OwnerLivingMonthly * costFactor);
            ledger.Add(Cash("Household", new { k = "living", m = living }, 12, living, Round(living * 12)), Months.Even());

            // ── Totals and how safe the year is ──────────────────────────────
            var lines = ledger.Lines;
            var totalIncome = salesIncome;
            var totalExpenses = lines.Where(l => l.Type == "expense").Sum(l => l.Amount);
            var netProfit = totalIncome - totalExpenses;
            var cashLeft = netProfit - lines.Where(l => l.Type == "cash").Sum(l => l.Amount);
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

            // ── Kg of animal produced on the veld: sold, plus herd growth, less bought ─
            var soldKg = cattle.LiveKgSold + sheep.LiveKgSold;
            var boughtKg = cattle.SiresBought * WeightOf(settings.Cattle.SiresKey) + sheep.SiresBought * WeightOf(settings.Sheep.SiresKey);
            var producedKg = soldKg + MassOf(next) - MassOf(herd) - boughtKg;

            // ── The bank balance month by month ──────────────────────────────
            var moneyIn = new decimal[Months.Slots];
            var moneyOut = new decimal[Months.Slots];
            moneyIn[0] += carryIn;
            moneyOut[0] += carryOut;
            foreach (var line in lines)
            {
                var split = Months.Allocate(line.Amount, ledger.When[line]);
                var target = line.Type == "income" ? moneyIn : moneyOut;
                for (int m = 0; m < Months.Slots; m++) target[m] += split[m];
            }
            var opening = balance;
            var months = new List<MonthCash>(12);
            for (int m = 0; m < 12; m++)
            {
                balance += moneyIn[m] - moneyOut[m];
                months.Add(new MonthCash(Round(moneyIn[m]), Round(moneyOut[m]), Round(balance)));
            }
            (carryIn, carryOut) = (moneyIn[12], moneyOut[12]);

            var forecastYear = new ForecastYear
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
                CapacityLsu = land.CapacityLsu,
                KgPerHa = land.GrazingHa > 0 ? Math.Round(producedKg / land.GrazingHa, 2) : null,
                CashLeft = cashLeft,
                CashFlow = JsonSerializer.Serialize(new CashFlow(Round(opening), months), JsonWeb),
                LineItems = lines,
            };
            result.Add(new EngineYear(forecastYear, cattle, sheep));

            herd = next;
        }

        return result;
    }

    /// <summary>A stored cash flow, read back.</summary>
    public static CashFlow? ReadCashFlow(string? json) =>
        string.IsNullOrEmpty(json) ? null : JsonSerializer.Deserialize<CashFlow>(json, JsonWeb);

    // ── Loans ────────────────────────────────────────────────────────────────

    /// <summary>
    /// Interest and capital paid in each forecast year. The payment is the same
    /// every time (an annuity) and pays the loan off in the years left on it.
    /// </summary>
    public static LoanYear[] LoanSchedule(Loan loan, int years)
    {
        var result = new LoanYear[years];
        var monthly = loan.PaymentMonth is < 1 or > 12;
        var periodsPerYear = monthly ? 12 : 1;
        var periods = Math.Max(1, loan.YearsLeft) * periodsPerYear;
        var rate = loan.InterestRatePct / 100m / periodsPerYear;
        var payment = rate == 0
            ? loan.Balance / periods
            : loan.Balance * rate / (1 - (decimal)Math.Pow((double)(1 + rate), -periods));

        var balance = loan.Balance;
        var period = 0;
        for (int y = 0; y < years; y++)
        {
            decimal start = balance, interest = 0m, capital = 0m;
            for (int p = 0; p < periodsPerYear && period < periods && balance > 0; p++, period++)
            {
                var i = Round(balance * rate);
                var c = period == periods - 1 ? balance : Math.Min(balance, Round(payment - i));
                interest += i;
                capital += c;
                balance -= c;
            }
            result[y] = new LoanYear(Round(start), Round(interest), Round(capital), Round(balance));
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
        SaleRules rules,
        IReadOnlyList<HeldSale> heldIn,
        List<HeldSale> heldOut,
        Ledger ledger)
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
        decimal liveKgSold = 0m;

        void Book(string saleClass, decimal head, int month, decimal[] when, bool afterStandstill)
        {
            if (head <= 0) return;
            var terms = s.Sales[saleClass];
            var ppk = Round(terms.PricePerKg * priceFactor * (afterStandstill ? 1 - rules.HeldPriceDropPct / 100m : 1m));
            var perHead = Round(terms.Kg * ppk);
            var line = Income(salesCategory, s.Species,
                afterStandstill
                    ? new { k = "sale", sp = s.Species, c = saleClass, ch = terms.Channel, b = terms.Basis, kg = terms.Kg, ppk, mo = month, held = rules.HeldPriceDropPct }
                    : (object)new { k = "sale", sp = s.Species, c = saleClass, ch = terms.Channel, b = terms.Basis, kg = terms.Kg, ppk, mo = month },
                head, perHead);
            if (ledger.Add(line, Months.Shift(when, rules.PaymentDelayMonths)) is null) return;
            sales.Add(new SaleLine(saleClass, head, terms.Channel, terms.Basis, terms.Kg, ppk, perHead, line.Amount, month, when));
            liveKgSold += head * terms.LiveKg;
        }

        // Animals a standstill stopped from being sold: those held back from last
        // year and this year's go together when it ends (or into next year)
        var afterStandstill = new Dictionary<string, decimal>();
        foreach (var h in heldIn.Where(h => h.Species == s.Species))
            afterStandstill[h.SaleClass] = afterStandstill.GetValueOrDefault(h.SaleClass) + h.Head;

        void Sell(string saleClass, decimal head)
        {
            if (head <= 0) return;
            var month = s.Sales[saleClass].Month;
            var when = Months.Sale(month);
            var stoppedShare = rules.Blocked.Sum(m => when[m - 1]);
            if (stoppedShare > 0)
            {
                var stopped = Math.Round(head * stoppedShare, 2);
                head -= stopped;
                when = Months.Without(when, rules.Blocked);
                if (rules.ReleaseMonth is not null)
                    afterStandstill[saleClass] = afterStandstill.GetValueOrDefault(saleClass) + stopped;
                else
                    heldOut.Add(new HeldSale(s.Species, saleClass, stopped));
            }
            Book(saleClass, head, month, when, afterStandstill: false);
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

        var releaseMonth = rules.ReleaseMonth ?? 1;
        foreach (var (saleClass, head) in afterStandstill)
            Book(saleClass, head, releaseMonth, Months.At(releaseMonth), afterStandstill: true);

        // New sires bought, in the month the old ones are sold
        var newSirePrice = Round(s.SirePrice * costFactor);
        ledger.Add(
            Expense("Animal Purchases", s.Species, new { k = s.SireBoughtLineKey, price = newSirePrice }, siresBought, newSirePrice, Round(siresBought * newSirePrice)),
            Months.Sale(s.Sales[s.OldSireClass].Month));

        // Transport of everything sold, in the months the animals go
        var headSold = sales.Sum(x => x.Head);
        var transport = Round(s.TransportPerHead * costFactor);
        ledger.Add(
            Expense("Selling Costs", s.Species, new { k = "transport", sp = s.Species, per = transport }, headSold, transport, Round(headSold * transport)),
            Months.Mix(sales.Select(x => (x.Head, x.When))));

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
            sales, sales.Sum(x => x.Amount), sales.Where(x => x.Channel == "auction").Sum(x => x.Amount), headSold,
            Round(liveKgSold));
    }

    /// <summary>A drought year: fewer young weaned and more breeding females sold</summary>
    private static BreedingSettings InDrought(BreedingSettings s, Drought? drought) => drought is null ? s : s with
    {
        BirthRate = s.BirthRate * (1 - Math.Clamp(drought.WeaningDropPct, 0m, 100m) / 100m),
        CullRate = Math.Min(1m - s.BreederMortality, s.CullRate + Math.Clamp(drought.ExtraCullPct, 0m, 100m) / 100m),
    };

    // ── Line helpers ─────────────────────────────────────────────────────────

    private static ForecastLineItem PerLsuCost(string category, string key, PeriodCost cost, decimal baseLsu, decimal lsu, decimal costFactor)
    {
        // Months fed, when not all year (lick only in winter)
        int? mo = cost.Months.Count < 12 ? cost.Months.Count : null;
        if (baseLsu <= 0)
        {
            var total = Round(cost.AnnualTotal * costFactor);
            return Expense(category, null, new { k = "periodCost", c = key, amt = cost.Amount, p = cost.Period, mo }, 1, total, total);
        }

        var perLsu = cost.AnnualTotal / baseLsu * costFactor;
        return Expense(category, null,
            new { k = "periodCost", c = key, amt = cost.Amount, p = cost.Period, pl = Round(perLsu), mo },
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

    /// <summary>Money paid out that is not a cost of farming: loan capital, the family's living costs</summary>
    private static ForecastLineItem Cash(string category, object details, decimal quantity, decimal unitPrice, decimal amount) => new()
    {
        Id = Guid.NewGuid(),
        Category = category,
        Enterprise = "farm",
        Description = Describe(details),
        Quantity = quantity,
        UnitPrice = Round(unitPrice),
        Amount = amount,
        Type = "cash",
    };

    /// <summary>
    /// Line descriptions are stored as small JSON objects ({"k": key, ...values})
    /// rather than English sentences, so the UI can show them in the user's
    /// language and currency — and switching language also updates old forecasts.
    /// </summary>
    private static string Describe(object details) => JsonSerializer.Serialize(details);

    private static decimal Factor(decimal pct, int years) => (decimal)Math.Pow((double)(1 + pct / 100m), years);

    private static decimal Round(decimal v) => Math.Round(v, 2);

    /// <summary>The year's lines, each with the months it is paid in.</summary>
    private sealed class Ledger
    {
        public List<ForecastLineItem> Lines { get; } = [];
        public Dictionary<ForecastLineItem, decimal[]> When { get; } = [];

        /// <summary>Adds a line only when it has something in it; returns it, or null when left out.</summary>
        public ForecastLineItem? Add(ForecastLineItem item, decimal[] when)
        {
            if (item.Quantity <= 0 || item.Amount == 0) return null;
            Lines.Add(item);
            When[item] = when;
            return item;
        }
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
    IReadOnlyList<SaleLine> Sales, decimal Income, decimal AuctionSales, decimal HeadSold,
    decimal LiveKgSold);

/// <summary>One class of animal sold in a year. Month 0 means spread over the year; When has the share sold in each month.</summary>
public record SaleLine(
    string SaleClass, decimal Head, string Channel, string Basis,
    decimal Kg, decimal PricePerKg, decimal PricePerHead, decimal Amount, int Month,
    [property: System.Text.Json.Serialization.JsonIgnore] decimal[] When);

/// <summary>Interest and capital paid on one loan in one forecast year, and what is owed before and after.</summary>
public record LoanYear(decimal Start, decimal Interest, decimal Capital, decimal End);

/// <summary>The bank balance at the start of a year and at the end of each month.</summary>
public record CashFlow(decimal Opening, IReadOnlyList<MonthCash> Months);

/// <summary>Money in and out in one month, and the bank balance at the end of it.</summary>
public record MonthCash(decimal In, decimal Out, decimal Balance);

/// <summary>The veld: hectares grazed, hectares one LSU needs, and how many LSU that carries.</summary>
public record LandSummary(decimal GrazingHa, decimal HaPerLsu, decimal? CapacityLsu);

/// <summary>Everything the forecast is worked out from.</summary>
public record FarmInputs(
    IReadOnlyDictionary<string, string> Parameters,
    IReadOnlyList<LivestockGroup> Groups,
    decimal LandHectares,
    IReadOnlyList<ReferencePrice> Prices,
    IReadOnlyList<Loan> Loans);

// ── Settings ─────────────────────────────────────────────────────────────────

/// <summary>
/// A farm-wide cost entered per month or per quarter, paid in the given months
/// (1–12). Lick fed only in winter is paid in May to October and costs 6 months' worth.
/// </summary>
public record PeriodCost(decimal Amount, string Period, IReadOnlyList<int> Months)
{
    public static readonly int[] AllYear = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    public static readonly int[] Winter = [5, 6, 7, 8, 9, 10];

    public decimal AnnualTotal => Amount * (Period == "quarter" ? Months.Count / 3m : Months.Count);

    /// <summary>The months it is paid in: once a quarter (Jan, Apr, Jul, Oct) or spread over the months it is fed</summary>
    public decimal[] When => Period == "quarter" && Months.Count == 12
        ? Forecasting.Months.In([1, 4, 7, 10])
        : Forecasting.Months.In(Months);
}

/// <summary>
/// Shares of an amount per month: slots 0–11 are January to December of the
/// year, slot 12 is January of the next year (a December sale paid a month later).
/// </summary>
public static class Months
{
    public const int Slots = 13;

    public static decimal[] Even() => In(PeriodCost.AllYear);

    public static decimal[] In(IReadOnlyCollection<int> months)
    {
        var w = new decimal[Slots];
        if (months.Count == 0) return Even();
        foreach (var m in months) w[Math.Clamp(m, 1, 12) - 1] += 1m / months.Count;
        return w;
    }

    public static decimal[] At(int month) => In([month]);

    /// <summary>A sale month: 1–12, or 0 for spread over the year</summary>
    public static decimal[] Sale(int month) => month is >= 1 and <= 12 ? At(month) : Even();

    /// <summary>The same shares without the given months (1–12), scaled back up to the whole</summary>
    public static decimal[] Without(decimal[] w, IReadOnlyCollection<int> months)
    {
        var r = (decimal[])w.Clone();
        foreach (var m in months) r[Math.Clamp(m, 1, 12) - 1] = 0m;
        var total = r.Sum();
        if (total == 0) return r;
        for (int i = 0; i < Slots; i++) r[i] /= total;
        return r;
    }

    /// <summary>The same shares, some months later (money paid after the sale)</summary>
    public static decimal[] Shift(decimal[] w, int by)
    {
        var r = new decimal[Slots];
        for (int i = 0; i < Slots; i++) r[Math.Min(i + Math.Max(by, 0), Slots - 1)] += w[i];
        return r;
    }

    /// <summary>Shares weighted by amount, e.g. commission paid when the auction sales it is on are paid</summary>
    public static decimal[] Mix(IEnumerable<(decimal Weight, decimal[] When)> parts)
    {
        var r = new decimal[Slots];
        decimal total = 0m;
        foreach (var (weight, when) in parts)
        {
            if (weight <= 0) continue;
            total += weight;
            for (int i = 0; i < Slots; i++) r[i] += weight * when[i];
        }
        if (total == 0) return Even();
        for (int i = 0; i < Slots; i++) r[i] /= total;
        return r;
    }

    /// <summary>An amount split by the shares, in cents, adding up exactly</summary>
    public static decimal[] Allocate(decimal amount, decimal[] w)
    {
        var r = new decimal[Slots];
        var last = -1;
        for (int i = 0; i < Slots; i++)
        {
            if (w[i] == 0) continue;
            r[i] = Math.Round(amount * w[i], 2);
            last = i;
        }
        if (last >= 0) r[last] += amount - r.Sum();
        return r;
    }
}

/// <summary>
/// A class of animal that can be sold, with the channels it can go through
/// and the defaults used when the farmer has not entered anything.
/// </summary>
public record SaleClassDef(
    string Species, string Key, string[] Channels, string DefaultChannel,
    decimal DefaultLiveKg, decimal DefaultCarcassKg,
    decimal FallbackAuctionPricePerKg, decimal FallbackAbattoirPricePerKg,
    int DefaultMonth)
{
    /// <summary>Default months: weaners in May, cull cows and old bulls in June, oxen in September; sheep spread over the year (0)</summary>
    public static readonly SaleClassDef[] All =
    [
        new("cattle", "weaner_m",   ["auction"],             "auction",  230m, 0m,   37.98m, 0m,     5),
        new("cattle", "weaner_f",   ["auction"],             "auction",  210m, 0m,   33.53m, 0m,     5),
        new("cattle", "ox",         ["auction", "abattoir"], "abattoir", 400m, 215m, 38.25m, 74.00m, 9),
        new("cattle", "cull_cow",   ["auction", "abattoir"], "abattoir", 450m, 225m, 31.51m, 64.00m, 6),
        new("cattle", "old_bull",   ["auction", "abattoir"], "abattoir", 750m, 400m, 34.92m, 60.00m, 6),
        new("sheep",  "lamb",       ["auction", "abattoir"], "abattoir", 40m,  18m,  38.80m, 93.04m, 0),
        new("sheep",  "older_lamb", ["auction", "abattoir"], "abattoir", 50m,  23m,  38.80m, 66.96m, 0),
        new("sheep",  "cull_ewe",   ["auction", "abattoir"], "abattoir", 55m,  25m,  38.80m, 62.61m, 0),
        new("sheep",  "old_ram",    ["auction", "abattoir"], "abattoir", 80m,  36m,  38.80m, 52.61m, 0),
    ];
}

/// <summary>
/// How one class is sold: through which channel, the weight paid on (live at
/// auction, carcass at the abattoir) and the price per kg. Where the price came
/// from is kept so the wizard can show it. LiveKg is the live weight whatever
/// the channel, for kg produced per hectare. Month 0 means spread over the year.
/// </summary>
public record SaleTerms(
    string SaleClass, string Channel, string Basis, decimal Kg, decimal PricePerKg,
    bool OwnPrice, decimal? MarketPricePerKg, string? Grade, string? Source, DateTime? AsOf,
    decimal LiveKg, int Month)
{
    public decimal PricePerHead => Math.Round(Kg * PricePerKg, 2);

    public static SaleTerms Resolve(SaleClassDef def, IReadOnlyDictionary<string, string> p, IReadOnlyList<ReferencePrice> prices)
    {
        var prefix = $"{def.Species}_{def.Key}";
        var channel = p.TryGetValue($"{prefix}_channel", out var c) && def.Channels.Contains(c) ? c : def.DefaultChannel;
        var basis = channel == "abattoir" ? "carcass" : "live";
        var liveKg = ForecastEngine.Param(p, $"{prefix}_live_kg", def.DefaultLiveKg);
        var kg = channel == "abattoir" ? ForecastEngine.Param(p, $"{prefix}_carcass_kg", def.DefaultCarcassKg) : liveKg;
        var month = (int)Math.Clamp(ForecastEngine.Param(p, $"{prefix}_month", def.DefaultMonth), 0m, 12m);

        var market = prices.FirstOrDefault(r => r.Species == def.Species && r.SaleClass == def.Key && r.Channel == channel);
        var marketPrice = market?.PricePerKg
            ?? (channel == "abattoir" ? def.FallbackAbattoirPricePerKg : def.FallbackAuctionPricePerKg);
        var own = ForecastEngine.TryParam(p, $"{prefix}_price_{channel}");

        return new SaleTerms(def.Key, channel, basis, kg, own ?? marketPrice, own is not null,
            marketPrice, market?.Grade, market?.Source, market?.AsOf, liveKg, month);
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
    decimal PriceInflationPct, decimal CostInflationPct,
    decimal EquipmentReserveAnnual, decimal OwnerLivingMonthly,
    decimal OpeningBalance, int PaymentDelayMonths)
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

        PeriodCost Period(string prefix, decimal amount, string defaultPeriod = "month", int[]? months = null) => new(
            D($"{prefix}_cost_amount", amount),
            p.TryGetValue($"{prefix}_cost_period", out var raw) ? (raw == "quarter" ? "quarter" : "month") : defaultPeriod,
            months ?? PeriodCost.AllYear);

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
            Period("feed", 5000m),
            Period("lick", 3000m, months: p.GetValueOrDefault("lick_months") == "winter" ? PeriodCost.Winter : PeriodCost.AllYear),
            Period("vet", 4000m, "quarter"),
            Workers: D("worker_count", 2m),
            WageMonthly: D("labour_cost_per_worker_monthly", 3500m),
            RationMonthly: D("ration_per_worker_monthly", 650m),
            YearlyCosts: ForecastEngine.YearlyCostKeys.ToDictionary(k => k, k => D($"{k}_cost_annual", yearlyDefaults[k])),
            SellingCostPct: D("selling_cost_pct", 1m),
            AuctionCommissionPct: D("auction_commission_pct", 6m),
            PriceInflationPct: D("price_inflation_pct", 4m),
            CostInflationPct: D("cost_inflation_pct", 5m),
            EquipmentReserveAnnual: Math.Max(0m, D("equipment_reserve_annual", 30000m)),
            OwnerLivingMonthly: Math.Max(0m, D("owner_living_monthly", 0m)),
            OpeningBalance: D("opening_bank_balance", 0m),
            PaymentDelayMonths: D("sale_payment_delay_months", 1m) >= 1 ? 1 : 0);
    }
}

/// <summary>An unsaved forecast run, with the settings and veld it used.</summary>
public record ForecastPreview(IReadOnlyList<EngineYear> Years, ModelSettings Settings, LandSummary Land, IReadOnlyList<LoanYear[]> Loans);

// ── Scenarios ────────────────────────────────────────────────────────────────

/// <summary>
/// "What if?": the normal forecast with something changed. Prices up or down
/// every year; a drought in one year; a foot-and-mouth standstill; or another
/// way of selling calves (all at weaning, or all raised as oxen).
/// </summary>
public record Scenario(
    decimal PriceChangePct = 0m,
    Drought? Drought = null,
    Standstill? Standstill = null,
    string? CattleSystem = null)
{
    public static readonly Scenario Normal = new();

    /// <summary>The farm's settings with the scenario's way of selling calves</summary>
    public IReadOnlyDictionary<string, string> Apply(IReadOnlyDictionary<string, string> parameters)
    {
        if (CattleSystem is not ("weaners" or "oxen")) return parameters;
        var p = parameters.ToDictionary(kv => kv.Key, kv => kv.Value);
        p["cattle_calves_sold_pct"] = CattleSystem == "weaners" ? "100" : "0";
        return p;
    }
}

/// <summary>
/// A drought in one forecast year (0 = the first): fewer young weaned, more
/// feed and lick, more breeding females sold and lower prices for all sales.
/// </summary>
public record Drought(
    int YearIndex,
    decimal WeaningDropPct = 30m,
    decimal FeedIncreasePct = 100m,
    decimal ExtraCullPct = 15m,
    decimal PriceDropPct = 15m);

/// <summary>
/// A foot-and-mouth standstill: no animals sold for some months from a month
/// in one forecast year (it can run into the next year). Animals that could not
/// be sold go when it ends, at a lower price, and need more feed and lick meanwhile.
/// </summary>
public record Standstill(
    int YearIndex,
    int StartMonth = 9,
    int Months = 6,
    decimal PriceDropPct = 10m,
    decimal FeedIncreasePct = 50m)
{
    private int Start => Math.Clamp(StartMonth, 1, 12);
    private int End => Start + Math.Clamp(Months, 1, 12) - 1; // can be past December (13 = January next year)

    /// <summary>The months (1–12) of a forecast year with no sales</summary>
    public int[] Blocked(int yearIndex) =>
        yearIndex == YearIndex ? Enumerable.Range(Start, Math.Min(End, 12) - Start + 1).ToArray()
        : yearIndex == YearIndex + 1 && End > 12 ? Enumerable.Range(1, End - 12).ToArray()
        : [];

    /// <summary>The forecast year and month when sales start again</summary>
    public (int YearIndex, int Month) Release => End < 12 ? (YearIndex, End + 1) : (YearIndex + 1, End - 11);
}

/// <summary>Animals the standstill kept from being sold, carried into the next year.</summary>
public record HeldSale(string Species, string SaleClass, decimal Head);

/// <summary>
/// How sales work in one forecast year: months with no sales, the month held
/// animals are sold (when that is in this year), their lower price, and how
/// long after a sale the money comes in.
/// </summary>
public record SaleRules(int[] Blocked, int? ReleaseMonth, decimal HeldPriceDropPct, int PaymentDelayMonths)
{
    public static SaleRules For(Standstill? standstill, int yearIndex, int paymentDelayMonths)
    {
        if (standstill is null) return new([], null, 0m, paymentDelayMonths);
        var release = standstill.Release;
        return new(
            standstill.Blocked(yearIndex),
            release.YearIndex == yearIndex ? release.Month : null,
            Math.Clamp(standstill.PriceDropPct, 0m, 100m),
            paymentDelayMonths);
    }
}
