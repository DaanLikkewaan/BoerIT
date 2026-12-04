using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using BoerIT.Core.Interfaces;
using BoerIT.Core.Models;
using BoerIT.Service.Email;
using BoerIT.Service.Interfaces;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;

namespace BoerIT.Service.Services;

public class AuthService(IUserRepository userRepository, IConfiguration configuration, IEmailSender emailSender) : IAuthService
{
    private readonly string _jwtSecret = configuration["Jwt:Secret"]
        ?? throw new InvalidOperationException("JWT secret is not configured.");
    private readonly string _jwtIssuer = configuration["Jwt:Issuer"] ?? "BoerIT";
    private readonly string _jwtAudience = configuration["Jwt:Audience"] ?? "BoerIT";
    private readonly int _jwtExpiryMinutes = int.Parse(configuration["Jwt:ExpiryMinutes"] ?? "60");

    public async Task<AuthResult> RegisterAsync(string email, string password, string firstName, string lastName)
    {
        if (await userRepository.ExistsAsync(email))
            return AuthResult.Fail("An account with this email already exists.");

        var user = new User
        {
            Id = Guid.NewGuid(),
            Email = email.ToLower().Trim(),
            PasswordHash = HashPassword(password),
            FirstName = firstName.Trim(),
            LastName = lastName.Trim(),
            CreatedAt = DateTime.UtcNow
        };

        var created = await userRepository.CreateAsync(user);
        return BuildAuthResult(created);
    }

    public async Task<AuthResult> LoginAsync(string email, string password)
    {
        var user = await userRepository.GetByEmailAsync(email.ToLower().Trim());

        if (user is null || !VerifyPassword(password, user.PasswordHash))
            return AuthResult.Fail("Invalid email or password.");

        return BuildAuthResult(user);
    }

    public async Task<bool> EnsureUserAsync(string email, string password, string firstName, string lastName)
    {
        var existing = await userRepository.GetByEmailAsync(email.ToLower().Trim());

        if (existing is null)
        {
            var result = await RegisterAsync(email, password, firstName, lastName);
            return result.Success;
        }

        // The configured password is the source of truth, so rotating it in the
        // deployment secrets is all it takes to change a demo user's password.
        if (VerifyPassword(password, existing.PasswordHash))
            return false;

        await userRepository.UpdatePasswordHashAsync(existing.Id, HashPassword(password));
        return true;
    }

    // ── Forgot password ──────────────────────────────────────────────────────

    private static readonly TimeSpan ResetTokenLifetime = TimeSpan.FromHours(1);
    public const int MinimumPasswordLength = 8;

    public async Task RequestPasswordResetAsync(string email, string language)
    {
        var user = await userRepository.GetByEmailAsync(email.ToLower().Trim());
        if (user is null) return; // Same outcome as success: never reveal which emails have accounts

        // A new request replaces any earlier link
        await userRepository.InvalidatePasswordResetTokensAsync(user.Id);

        var token = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');
        await userRepository.CreatePasswordResetTokenAsync(user.Id, HashToken(token), DateTime.UtcNow.Add(ResetTokenLifetime));

        var link = $"{PublicUrl()}/reset-password?token={token}";
        var afrikaans = language.StartsWith("af", StringComparison.OrdinalIgnoreCase);

        var subject = afrikaans ? "Stel jou BoerIT-wagwoord terug" : "Reset your BoerIT password";
        var body = afrikaans
            ? $"""
              Hallo {user.FirstName},

              Iemand het gevra om jou BoerIT-wagwoord terug te stel. Klik op die skakel hieronder om 'n nuwe wagwoord te kies:

              {link}

              Die skakel werk vir 1 uur en kan net een keer gebruik word.
              As jy dit nie gevra het nie, ignoreer gerus hierdie e-pos. Jou wagwoord bly dieselfde.

              BoerIT
              """
            : $"""
              Hello {user.FirstName},

              Someone asked to reset your BoerIT password. Click the link below to choose a new password:

              {link}

              The link works for 1 hour and can only be used once.
              If you did not ask for this, you can ignore this email. Your password stays the same.

              BoerIT
              """;

        await emailSender.SendAsync(user.Email, subject, body);
    }

    public async Task<AuthResult> ResetPasswordAsync(string token, string newPassword)
    {
        if (string.IsNullOrWhiteSpace(newPassword) || newPassword.Length < MinimumPasswordLength)
            return AuthResult.Fail("weak_password");

        var userId = await userRepository.GetUserIdForValidResetTokenAsync(HashToken(token ?? ""));
        if (userId is null)
            return AuthResult.Fail("invalid_token");

        var user = await userRepository.GetByIdAsync(userId.Value);
        if (user is null)
            return AuthResult.Fail("invalid_token");

        await userRepository.UpdatePasswordHashAsync(user.Id, HashPassword(newPassword));
        await userRepository.InvalidatePasswordResetTokensAsync(user.Id);

        // Sign the user straight in with their new password
        return BuildAuthResult(user);
    }

    private string PublicUrl() =>
        (configuration["App:PublicUrl"]
         ?? configuration["Cors:AllowedOrigins"]?.Split(',').LastOrDefault()
         ?? "http://localhost:3001").Trim().TrimEnd('/');

    private static string HashToken(string token) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    public Task<AuthResult> RefreshTokenAsync(string refreshToken)
    {
        // Refresh token validation will be implemented in Phase 2
        // For now, clients should re-authenticate on token expiry
        throw new NotImplementedException("Refresh token flow not yet implemented.");
    }

    // ── Private helpers ──────────────────────────────────────────────────────

    private AuthResult BuildAuthResult(User user)
    {
        var (token, expiresAt) = GenerateJwt(user);
        return new AuthResult
        {
            Success = true,
            AccessToken = token,
            RefreshToken = GenerateRefreshToken(),
            ExpiresAt = expiresAt,
            UserId = user.Id,
            Email = user.Email,
            FirstName = user.FirstName,
            LastName = user.LastName
        };
    }

    private (string token, DateTime expiresAt) GenerateJwt(User user)
    {
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_jwtSecret));
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);
        var expiresAt = DateTime.UtcNow.AddMinutes(_jwtExpiryMinutes);

        var claims = new[]
        {
            new Claim(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
            new Claim(JwtRegisteredClaimNames.Email, user.Email),
            new Claim(JwtRegisteredClaimNames.GivenName, user.FirstName),
            new Claim(JwtRegisteredClaimNames.FamilyName, user.LastName),
            new Claim(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString())
        };

        var token = new JwtSecurityToken(
            issuer: _jwtIssuer,
            audience: _jwtAudience,
            claims: claims,
            expires: expiresAt,
            signingCredentials: creds);

        return (new JwtSecurityTokenHandler().WriteToken(token), expiresAt);
    }

    private static string GenerateRefreshToken()
    {
        var bytes = new byte[64];
        using var rng = RandomNumberGenerator.Create();
        rng.GetBytes(bytes);
        return Convert.ToBase64String(bytes);
    }

    private static string HashPassword(string password) =>
        BCrypt.Net.BCrypt.HashPassword(password, workFactor: 12);

    private static bool VerifyPassword(string password, string hash) =>
        BCrypt.Net.BCrypt.Verify(password, hash);
}
