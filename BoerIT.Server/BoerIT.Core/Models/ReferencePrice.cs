namespace BoerIT.Core.Models;

/// <summary>
/// A market price per kg for one class of animal sold through one channel,
/// taken from a dated price list (for example the NAU weekly market information).
/// </summary>
public class ReferencePrice
{
    public Guid Id { get; set; }
    public string Species { get; set; } = string.Empty;    // cattle | sheep
    public string SaleClass { get; set; } = string.Empty;  // weaner_m | ox | cull_cow | lamb | ...
    public string Channel { get; set; } = string.Empty;    // auction | abattoir
    public string Basis { get; set; } = string.Empty;      // live | carcass
    public string? Grade { get; set; }
    public decimal PricePerKg { get; set; }
    public string Source { get; set; } = string.Empty;
    public DateTime AsOf { get; set; }
}
