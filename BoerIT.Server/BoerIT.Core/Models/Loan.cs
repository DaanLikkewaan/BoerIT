namespace BoerIT.Core.Models;

/// <summary>
/// A loan the farm is paying off. The forecast works out the yearly payment
/// from the balance, interest rate and years left, and splits it into interest
/// (a cost) and capital (money paid back).
/// </summary>
public class Loan
{
    public Guid Id { get; set; }
    public Guid FarmId { get; set; }
    /// <summary>What the loan is for, in the farmer's words, e.g. "Agribank land loan"</summary>
    public string Name { get; set; } = string.Empty;
    /// <summary>Amount still owed today</summary>
    public decimal Balance { get; set; }
    public decimal InterestRatePct { get; set; }
    public int YearsLeft { get; set; }
    /// <summary>0 = paid every month; 1–12 = paid once a year in that month</summary>
    public int PaymentMonth { get; set; }
    public int SortOrder { get; set; }
}
