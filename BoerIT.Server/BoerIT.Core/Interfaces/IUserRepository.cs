using BoerIT.Core.Models;

namespace BoerIT.Core.Interfaces;

public interface IUserRepository
{
    Task<User?> GetByIdAsync(Guid id);
    Task<User?> GetByEmailAsync(string email);
    Task<User> CreateAsync(User user);
    Task<User> UpdateAsync(User user);
    Task UpdatePasswordHashAsync(Guid id, string passwordHash);
    Task<bool> ExistsAsync(string email);

    // ── Password reset tokens ────────────────────────────────────────────────
    Task CreatePasswordResetTokenAsync(Guid userId, string tokenHash, DateTime expiresAt);
    /// <summary>Returns the user id for an unused, unexpired token, or null.</summary>
    Task<Guid?> GetUserIdForValidResetTokenAsync(string tokenHash);
    /// <summary>Marks every outstanding token for the user as used.</summary>
    Task InvalidatePasswordResetTokensAsync(Guid userId);
}
