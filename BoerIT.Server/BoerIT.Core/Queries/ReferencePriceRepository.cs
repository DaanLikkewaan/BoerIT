using BoerIT.Core.Interfaces;
using BoerIT.Core.Models;
using Dapper;
using Npgsql;

namespace BoerIT.Core.Queries;

public class ReferencePriceRepository(string connectionString) : IReferencePriceRepository
{
    public async Task<IReadOnlyList<ReferencePrice>> GetLatestAsync()
    {
        using var conn = new NpgsqlConnection(connectionString);
        var rows = await conn.QueryAsync<ReferencePrice>("""
            SELECT DISTINCT ON (species, sale_class, channel)
                   id, species, sale_class, channel, basis, grade, price_per_kg, source,
                   as_of::timestamp AS as_of  -- DATE reads as DateOnly, which Dapper cannot map to DateTime
            FROM reference_prices
            ORDER BY species, sale_class, channel, as_of DESC
            """);
        return rows.ToList();
    }
}
