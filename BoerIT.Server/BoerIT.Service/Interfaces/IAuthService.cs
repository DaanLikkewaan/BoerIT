using BoerIT.Core.Models;

namespace BoerIT.Service.Interfaces;

public interface IAuthService
{
    Task<AuthResult> RegisterAsync(string email, string password, string firstName, string lastName);
    Task<AuthResult> LoginAsync(string email, string password);
    Task<AuthResult> RefreshTokenAsync(string refreshToken);

    /// <summary>
    /// Creates the account if it does not exist, or resets its password if it
    /// no longer matches. Used to provision the demo users at startup.
    /// Returns true when anything was changed.
    /// </summary>
    Task<bool> EnsureUserAsync(string email, string password, string firstName, string lastName);

    /// <summary>
    /// Emails a password-reset link if the address belongs to an account. Always
    /// completes the same way either way, so callers cannot probe which emails exist.
    /// </summary>
    Task RequestPasswordResetAsync(string email, string language);

    /// <summary>Sets a new password using a reset token. Fails if the token is unknown, used or expired.</summary>
    Task<AuthResult> ResetPasswordAsync(string token, string newPassword);
}
