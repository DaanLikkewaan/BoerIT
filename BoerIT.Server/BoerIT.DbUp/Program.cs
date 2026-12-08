// BoerIT database migrator.
//
// Runs the DbUp scripts in Scripts/ against one database and exits:
//   0  every script applied (or there was nothing new to apply)
//   1  a script failed; it was rolled back and nothing after it ran
//   2  no connection string was given
//
// The connection string comes from the BOERIT_DB_CONNECTION environment variable
// (what the deployment pipeline uses, so the password never appears in a command
// line) or, for a quick local run, from the first argument:
//
//   dotnet run --project BoerIT.DbUp -- "Host=localhost;Database=boerit;Username=postgres;Password=..."

using BoerIT.DbUp;

var connectionString = Environment.GetEnvironmentVariable("BOERIT_DB_CONNECTION");
if (string.IsNullOrWhiteSpace(connectionString) && args.Length > 0)
    connectionString = args[0];

if (string.IsNullOrWhiteSpace(connectionString))
{
    Console.Error.WriteLine("No connection string. Set BOERIT_DB_CONNECTION or pass it as the first argument.");
    return 2;
}

try
{
    DatabaseRunner.RunMigrations(connectionString);
    Console.WriteLine("Database is up to date.");
    return 0;
}
catch (Exception ex)
{
    Console.Error.WriteLine(ex.Message);
    if (ex.InnerException is not null)
        Console.Error.WriteLine(ex.InnerException.Message);
    return 1;
}
