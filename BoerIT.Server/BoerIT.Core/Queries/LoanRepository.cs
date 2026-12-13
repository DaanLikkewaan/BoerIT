using BoerIT.Core.Interfaces;
using BoerIT.Core.Models;
using Dapper;
using Npgsql;

namespace BoerIT.Core.Queries;

public class LoanRepository(string connectionString) : ILoanRepository
{
    public async Task<IReadOnlyList<Loan>> GetByFarmIdAsync(Guid farmId)
    {
        using var conn = new NpgsqlConnection(connectionString);
        var rows = await conn.QueryAsync<Loan>(
            "SELECT * FROM farm_loans WHERE farm_id = @FarmId ORDER BY sort_order, created_at",
            new { FarmId = farmId });
        return rows.ToList();
    }

    public async Task<IReadOnlyList<Loan>> ReplaceAsync(Guid farmId, IReadOnlyList<Loan> loans)
    {
        using var conn = new NpgsqlConnection(connectionString);
        await conn.OpenAsync();
        using var tx = await conn.BeginTransactionAsync();

        await conn.ExecuteAsync("DELETE FROM farm_loans WHERE farm_id = @FarmId", new { FarmId = farmId }, tx);

        const string insertSql = """
            INSERT INTO farm_loans (id, farm_id, name, balance, interest_rate_pct, years_left, payment_month, sort_order)
            VALUES (@Id, @FarmId, @Name, @Balance, @InterestRatePct, @YearsLeft, @PaymentMonth, @SortOrder);
            """;
        for (int i = 0; i < loans.Count; i++)
        {
            var loan = loans[i];
            loan.Id = loan.Id == Guid.Empty ? Guid.NewGuid() : loan.Id;
            loan.FarmId = farmId;
            loan.SortOrder = i;
            await conn.ExecuteAsync(insertSql, loan, tx);
        }

        await tx.CommitAsync();
        return loans;
    }
}
