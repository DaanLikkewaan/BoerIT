using System.Reflection;
using DbUp;

namespace BoerIT.DbUp;

/// <summary>
/// Applies the embedded SQL migration scripts to the target PostgreSQL database.
/// Scripts live under <c>Scripts/</c> as embedded resources and run once each,
/// in alphabetical order, tracked in DbUp's <c>schemaversions</c> journal table.
///
/// Used in two places:
/// <list type="bullet">
///   <item>the deployment pipeline runs this project as a console app
///         (see <c>Program.cs</c>) before the new API version is deployed;</item>
///   <item>the API calls it on startup when <c>Database:MigrateOnStartup</c> is
///         true, which is the default for local development.</item>
/// </list>
/// </summary>
public static class DatabaseRunner
{
    public static void RunMigrations(string connectionString)
    {
        // Create the database if it does not yet exist.
        EnsureDatabase.For.PostgresqlDatabase(connectionString);

        var upgrader = DeployChanges.To
            .PostgresqlDatabase(connectionString)
            .WithScriptsEmbeddedInAssembly(Assembly.GetExecutingAssembly())
            // Each script runs in its own transaction: a script that fails half-way
            // is rolled back completely and is not recorded as applied.
            .WithTransactionPerScript()
            .LogToConsole()
            .Build();

        var result = upgrader.PerformUpgrade();

        if (!result.Successful)
        {
            throw new InvalidOperationException(
                $"Database migration failed in script '{result.ErrorScript?.Name}'.", result.Error);
        }
    }
}
