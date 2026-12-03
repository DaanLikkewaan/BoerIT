using System.Net;
using System.Net.Mail;
using Microsoft.Extensions.Configuration;

namespace BoerIT.Service.Email;

/// <summary>
/// Sends email through any SMTP server (Azure Communication Services, SendGrid,
/// Mailgun, Gmail…). Configured with the <c>Smtp</c> settings section:
/// Host, Port (default 587), Username, Password, From, and EnableSsl (default true).
/// </summary>
public class SmtpEmailSender(IConfiguration configuration) : IEmailSender
{
    public async Task SendAsync(string toEmail, string subject, string textBody)
    {
        var section = configuration.GetSection("Smtp");
        using var client = new SmtpClient(section["Host"], section.GetValue("Port", 587))
        {
            EnableSsl = section.GetValue("EnableSsl", true),
            Credentials = new NetworkCredential(section["Username"], section["Password"]),
        };
        using var message = new MailMessage(section["From"]!, toEmail, subject, textBody);
        await client.SendMailAsync(message);
    }
}
