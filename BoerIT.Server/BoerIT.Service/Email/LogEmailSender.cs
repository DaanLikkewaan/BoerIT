using Microsoft.Extensions.Logging;

namespace BoerIT.Service.Email;

/// <summary>
/// Used when no SMTP server is configured (local development): instead of
/// sending, it writes the email to the log so the reset link can be copied.
/// </summary>
public class LogEmailSender(ILogger<LogEmailSender> logger) : IEmailSender
{
    public Task SendAsync(string toEmail, string subject, string textBody)
    {
        logger.LogWarning(
            "SMTP is not configured, so this email was NOT sent. To: {To} | Subject: {Subject}\n{Body}",
            toEmail, subject, textBody);
        return Task.CompletedTask;
    }
}
