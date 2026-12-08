# Deploying BoerIT to Azure

BoerIT runs in two hosted environments, both in Azure **South Africa North**:

| Environment | Deployed from | Who uses it |
|---|---|---|
| **beta** | the `beta` branch | you, to check a release before real users see it |
| **production** | the `main` branch | the invited users |

Both are private: there is no public sign-up. The accounts are created from a
secret list that you keep in GitHub (step 6).

## How the pieces fit

```
GitHub ─ push to beta ──► GitHub Actions ──► beta:        <prefix>-ui-beta  ──►  <prefix>-api-beta  ──►  database boerit_beta
       └ push to main ──►                ──► production:  <prefix>-ui       ──►  <prefix>-api       ──►  database boerit_prod
                                                          └───────── one App Service plan (B1) ─────┘    └ one PostgreSQL server ┘
```

- **Website (Next.js)** and **API (.NET 10)** are separate App Service web apps.
  All four apps share one App Service plan, so you pay for it once.
- **Database**: one Azure Database for PostgreSQL Flexible Server holding two
  databases, one per environment.
- **Migrations**: DbUp. The deployment runs them as their own step, *before*
  the new API is deployed. See [Database migrations](#database-migrations-dbup).
- **Deployments** sign in to Azure with OpenID Connect: GitHub vouches for the
  repository and environment, and Azure trusts that. No Azure password is stored
  in GitHub, and the deploy identity can only touch the BoerIT resource group.

Expected cost: **roughly US$35–40 / R550–750 a month** for both environments
together. See [Costs](#costs) for how to bring that down.

---

## Branches

```
feature/<name> ─┐
bugfix/<name>  ─┴─►  develop  ──►  beta  ──►  main
  one branch per       all finished     deploys     deploys
  feature or bug       work; tested     beta        production
  (CI)                 locally (CI)
```

| Branch | What goes in | What happens on push |
|---|---|---|
| `feature/<name>`, `bugfix/<name>` | one feature or one fix, branched from `develop` | CI: build, migrations on a throwaway database, UI type-check |
| `develop` | finished features and fixes, merged in | CI, as above. You test it locally with `./dev.ps1` |
| `beta` | only `develop` | deploys **beta** |
| `main` | only `beta` | deploys **production** |

The two GitHub Actions workflows:

- **`.github/workflows/ci.yml`** runs on every branch except `beta` and `main`,
  and on every pull request. On a pull request it also checks the branch flow:
  only `develop` may go into `beta`, only `beta` into `main`, and neither of
  those back into `develop`.
- **`.github/workflows/deploy.yml`** runs on a push to `beta` or `main`, and
  nowhere else.

### Day-to-day flow

```powershell
# 1. start a feature (or bugfix/<name>) from develop
git switch develop
git pull
git switch -c feature/my-change
# ... work, commit ...
git push -u origin feature/my-change      # CI builds it

# 2. finished: into develop, then test locally
git switch develop
git merge feature/my-change
git push                                  # CI builds it
./dev.ps1                                 # test it on your machine

# 3. release to beta
git switch beta
git pull
git merge develop
git push                                  # deploys beta; check it

# 4. release to production
git switch main
git pull
git merge beta
git push                                  # deploys production
```

You can do steps 2–4 as pull requests on GitHub instead (*Pull requests →
New*, base `develop` ← compare `feature/my-change`, and so on). Then the
**Branch flow** check stops a pull request that skips a stage. Step 8 makes
GitHub enforce it.

> **Never commit straight to `beta` or `main`.** Anything that lands there
> without going through `develop` first is missing from `develop`, and the next
> merge drags it along unseen.

---

## Database migrations (DbUp)

The schema lives in `BoerIT.Server/BoerIT.DbUp/Scripts/` as numbered SQL files.
DbUp runs each one **once**, in name order, and records it in the
`schemaversions` table of that database. Each script runs in its own
transaction, so a script that fails part-way is rolled back completely.

**Where migrations run**

| Where | When | How |
|---|---|---|
| Your machine | every time the API starts | `Database:MigrateOnStartup` is true by default |
| CI | every push and pull request | against a fresh PostgreSQL 17 container, twice: the second run must find nothing to do |
| beta / production | each deployment, **before** the API is deployed | the pipeline runs the `BoerIT.DbUp` console app; the API has `Database__MigrateOnStartup=false` |

If a migration fails during a deployment, the run stops at **Run database
migrations**. The new API is not deployed, and the previous version keeps
running.

The database server only admits Azure services. For the migration step, the
pipeline adds a firewall rule for the GitHub runner's IP address. It removes
that rule straight after, even when the migration fails.

**Adding a migration**

1. Add a new file to `Scripts/` with the next number, for example
   `004_add_rainfall.sql`. It is picked up automatically, because the
   project embeds every `.sql` in that folder.
2. **Never edit or rename a script that has already reached beta or
   production.** DbUp will not run it again, so the change would silently never
   happen there. Write a new script instead.
3. Keep each change **backwards compatible** for one release: add columns and
   tables rather than renaming or dropping them in the same release that stops
   using them. The migration runs a minute or two before the new API goes live,
   and during that time the old API is still serving requests against the new
   schema.
4. Run the API locally (`./dev.ps1`); it applies the script to your local
   database. To apply migrations without starting the API:

   ```powershell
   dotnet run --project BoerIT.Server/BoerIT.DbUp -- "Host=localhost;Port=5432;Database=boerit;Username=postgres;Password=..."
   ```
5. **New PostgreSQL extension?** Azure only lets a database create extensions
   that are switched on in the server's `azure.extensions` setting. CI's
   plain PostgreSQL does not have that rule, so it won't catch a missing one.
   Add the extension to `$requiredExtensions` in `deploy/azure-setup.ps1` and
   re-run the script *before* the migration reaches beta. Currently that list
   is `pgcrypto`.

---

## Step 1: Create the Azure account

1. Go to <https://azure.microsoft.com/free> and choose **Try Azure for free** (or **Pay as you go**).
2. Sign in with a Microsoft account, or create one. Use an address you will
   keep, because this account owns the billing.
3. Verify your identity by phone, then add a credit card. On the free account
   the card is for identity verification and is not charged unless you upgrade.
4. Accept the agreement. You land in the Azure portal at <https://portal.azure.com>.

**Free account or pay-as-you-go?** The free account gives you starter credit for
the first 30 days, plus 12 months of selected free services. That includes a
PostgreSQL Flexible Server of the B1ms size this setup uses, which can make the
database free for a year. The App Service plan is not free, so it uses the
credit and then needs a paid subscription. When the credit runs out, Azure asks
you to **upgrade to pay-as-you-go**. Do this before you rely on it, so nothing
stops unexpectedly. Free subscriptions also sometimes have no quota for App
Service in smaller regions. If the setup reports a quota error, upgrading
usually fixes it.

### Set a budget alert (do this straight away)

1. In the portal, search for **Cost Management** and open **Budgets**, then **Add**.
2. Scope: your subscription. Amount: for example **R1 000** per month.
3. Alert at 80% and 100% to your email.

A budget does not stop spending. It warns you, so you're never surprised by a bill.

## Step 2: Install the Azure CLI and sign in

In PowerShell:

```powershell
winget install -e --id Microsoft.AzureCLI
```

Close and reopen PowerShell, then:

```powershell
az login
```

A browser window opens. Sign in with the account from step 1. If you have more
than one subscription, pick the right one with
`az account set --subscription "<name or id>"`.

## Step 3: Choose a prefix

Every resource name and website address is built from a short **prefix**, such
as `boerit-daan`. It must be lowercase letters, digits and hyphens, and unique
across all of Azure. Your sites will be called things like
`boerit-daan-ui.azurewebsites.net`.

## Step 4: Create the Azure resources

From the repository root:

```powershell
./deploy/azure-setup.ps1 -Prefix boerit-daan
```

It shows which subscription it will use and asks for confirmation. Then it
creates everything listed below. Allow 10–15 minutes; the database is the slow
part. (Prefer clicking through the portal? [Appendix A](#appendix-a-creating-the-resources-by-hand-in-the-azure-portal)
does the same by hand.)

| Resource | Name | Settings |
|---|---|---|
| Resource group | `rg-<prefix>` | South Africa North |
| App Service plan | `plan-<prefix>` | Linux, Basic **B1** |
| Web app: beta API | `<prefix>-api-beta` | .NET 10, Always On, HTTPS only, TLS 1.2+, FTP off |
| Web app: beta website | `<prefix>-ui-beta` | Node 22 LTS, same settings |
| Web app: production API | `<prefix>-api` | .NET 10, same settings |
| Web app: production website | `<prefix>-ui` | Node 22 LTS, same settings |
| PostgreSQL Flexible Server | `<prefix>-db` | v17, Burstable **B1ms**, 32 GB, admin `boeritadmin`, public access for Azure services only |
| App registration | `<prefix>-github-deploy` | trusts GitHub environments `beta` and `production` of this repo; **Contributor** on `rg-<prefix>` only |

The databases `boerit_beta` and `boerit_prod` are not created here. The first
deployment to each environment creates its database (DbUp's `EnsureDatabase`).

At the end it prints every value GitHub needs and saves them to
`boerit-azure-setup-<prefix>.txt` in your user folder. **That file contains
secrets.** Save the database admin password in your password manager, and
delete the file once step 5 is done.

> If it fails with *runtime not supported*, run `az webapp list-runtimes --os linux`
> and adjust `DOTNETCORE:10.0` or `NODE:22-lts` near the middle of the script.
> If it fails with a *quota* error, see step 1.
>
> If the database fails with **RegionalAllocationFailed**, Azure has no spare
> capacity for that database size in the region right now. Free Trial
> subscriptions are turned away first. In order of preference:
>
> 1. **Upgrade to pay-as-you-go** (step 1), then re-run the script. Your
>    remaining credit and the 12 months of free services carry over.
> 2. Re-run with a bigger size: `-DatabaseSku Standard_B2s`. That costs about
>    twice as much, and the free account does not cover it.
> 3. Try again later. Capacity comes and goes.
>
> Re-running is safe: whatever was already created is left alone. To see
> which regions offer which sizes to your subscription:
> `az postgres flexible-server list-skus --location <region>`. A size on that
> list can still fail with this error; the list says what is allowed, not what
> is free right now. Avoid putting the database in a different region from the
> web apps (`-DatabaseLocation`): every query would then travel between the two.
>
> **Already ran an older version of this script?** Re-run it. It leaves existing
> resources alone and prints the new `DB_SERVER_NAME` value (`<prefix>-db`). It
> generates new JWT secrets in its output, but only paste them into GitHub if
> you want to sign everybody out.

## Step 5: Configure GitHub

Open the repository on GitHub, then **Settings**.

### 5a. Repository secrets

**Secrets and variables → Actions → Repository secrets → New repository secret**.
Add these three from the setup output:

| Secret | Value |
|---|---|
| `AZURE_CLIENT_ID` | the app registration's *Application (client) ID* |
| `AZURE_TENANT_ID` | your *Directory (tenant) ID* |
| `AZURE_SUBSCRIPTION_ID` | your subscription ID |

### 5b. The two environments

**Environments → New environment**. Create one named exactly **`beta`** and
one named exactly **`production`**. The names must match, because Azure only
trusts deployments from environments with these names.

For each environment:

1. **Deployment branches and tags**: choose *Selected branches and tags* and
   add only `beta` (for the beta environment) or `main` (for production). This
   stops anything else from deploying there by accident.
2. **Environment variables → Add variable**, from that environment's section of
   the setup output:

   | Variable | beta example | production example |
   |---|---|---|
   | `AZURE_RESOURCE_GROUP` | `rg-boerit-daan` | `rg-boerit-daan` |
   | `DB_SERVER_NAME` | `boerit-daan-db` | `boerit-daan-db` |
   | `API_APP_NAME` | `boerit-daan-api-beta` | `boerit-daan-api` |
   | `UI_APP_NAME` | `boerit-daan-ui-beta` | `boerit-daan-ui` |
   | `API_URL` | `https://boerit-daan-api-beta.azurewebsites.net` | `https://boerit-daan-api.azurewebsites.net` |
   | `UI_URL` | `https://boerit-daan-ui-beta.azurewebsites.net` | `https://boerit-daan-ui.azurewebsites.net` |

   `DB_SERVER_NAME` is the server's short name, not its `…postgres.database.azure.com`
   address. The URLs have no trailing slash.
3. **Environment secrets → Add secret**:

   | Secret | Value |
   |---|---|
   | `DB_CONNECTION_STRING` | `Host=<prefix>-db.postgres.database.azure.com;Port=5432;Database=boerit_beta;Username=boeritadmin;Password=…;SSL Mode=Require` (`boerit_prod` for production) |
   | `JWT_SECRET` | a long random string, **different per environment**: from the setup output, or see [A6](#a6-secrets-you-create-yourself) |
   | `DEMO_USERS` | the account list from step 6 |

4. *Optional: password-reset emails.* Without these, a reset email is only
   written to the API's log, which is fine for beta. For production, add an SMTP
   server, for example Azure Communication Services Email, SendGrid or Mailgun:
   secrets `SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD`, and variables
   `SMTP_FROM` (e.g. `BoerIT <no-reply@yourdomain.co.za>`) and `SMTP_PORT`
   (defaults to 587).

No reviewers are needed on either environment. If you want to approve every
production release by hand, add yourself under **Required reviewers** on the
`production` environment. Each run then waits for your click.

## Step 6: Create the user accounts

`DEMO_USERS` is a JSON list of the people who may sign in to that
environment:

```json
[
  { "email": "you@example.com",    "password": "…", "firstName": "Daan", "lastName": "…" },
  { "email": "pieter@example.com", "password": "…", "firstName": "Pieter", "lastName": "Botha" }
]
```

- Give every person their own account, and a strong password of at least 12
  characters. To generate a 16-character one in PowerShell:

  ```powershell
  $c = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; $b = New-Object byte[] 16; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | % { $c[$_ % $c.Length] })
  ```
- **beta** usually only needs you. **production** holds you plus your users.
- On every deploy the API creates any missing accounts. It also **resets the
  password** of any account whose password no longer matches the list. To change
  a password, edit the secret and re-run the deployment (*Actions → Deploy → Run
  workflow*).
- Removing someone from the list does **not** delete their account. If you need
  to lock someone out, change their password in the list.
- Send each person their sign-in details privately, not in a group chat.

## Step 7: Deploy

The branches `develop`, `beta` and `main` already exist. Once this work has
gone through the flow (`feature/…` → `develop` → `beta`), the push to `beta`
triggers the first beta deployment. Watch it under the **Actions** tab on
GitHub. In order, it:

1. builds the API, the migrator and the website
2. signs in to Azure
3. opens the database firewall for itself, runs the migrations (creating
   `boerit_beta` the first time), and closes the firewall again
4. writes the app settings, then deploys the API and the website
5. checks that `API_URL/health` and `UI_URL/login` answer

When it is green, open the beta `UI_URL` and sign in with a beta user. When
you're happy, merge `beta` into `main` and push to deploy production.

You can re-run a deployment without a new commit under *Actions → Deploy → Run
workflow*, choosing branch `beta` or `main`.

## Step 8 (recommended): Let GitHub enforce the flow

GitHub can refuse direct pushes to `beta` and `main` and require the
**Branch flow** check, so a merge can't skip a stage. You can only protect
branches on a **public** repository, or on a private one with **GitHub Pro**
or higher.

**Settings → Rules → Rulesets → New ruleset → New branch ruleset**:

1. Name: `release branches`. Enforcement status: **Active**.
2. Target branches → **Add target → Include by pattern**: `beta`, then again
   for `main`.
3. Tick **Restrict deletions** and **Block force pushes**.
4. Tick **Require a pull request before merging** (set required approvals to
   **0**, since you work alone).
5. Tick **Require status checks to pass**, then **Add checks**:
   `Branch flow`, `API (.NET) and migrations`, `UI (Next.js)`. They appear in
   the list once CI has run at least once on a pull request.
6. **Create**.

Optionally make a second ruleset for `develop` with only steps 3 and 5 (minus
`Branch flow`), so `develop` always builds.

With these rules, releases go through pull requests: `develop` → `beta`, then
`beta` → `main`. Merging the pull request is what deploys.

---

## Costs

| Item | Approx. per month |
|---|---|
| App Service plan B1 (all four apps) | ~US$17 |
| PostgreSQL B1ms + 32 GB (both databases) | ~US$18–22 (may be free for 12 months on a free account) |
| GitHub Actions, within the free minutes | free |

These are rough estimates; check the [Azure pricing calculator](https://azure.microsoft.com/pricing/calculator/)
for South Africa North.

**Saving money**

- Stop the database while nobody is using it:
  `az postgres flexible-server stop -g rg-<prefix> -n <prefix>-db`.
  Storage is still billed. It restarts by itself after 7 days, and you start it
  again with `... start`. A deployment fails at the migration step while the
  database is stopped.
- Stopping the web apps does **not** save money; the plan is billed regardless.
- When you no longer need it, delete everything in one go:
  `az group delete -n rg-<prefix>`. This cannot be undone and removes the data.
  Also delete the app registration `<prefix>-github-deploy` under
  *Microsoft Entra ID → App registrations*.

## Troubleshooting

- **A deployment failed**: open the failed run under *Actions*. The step name
  tells you which part.
- **Azure login fails with AADSTS700213 "No matching federated identity
  record"**: Azure doesn't trust the subject GitHub presented. The log shows
  it as `subject claim - repo:…:environment:beta`. Re-run
  `./deploy/azure-setup.ps1 -Prefix <prefix>`: it adds both subject forms
  GitHub uses and leaves everything else alone. Or add the exact subject by
  hand, as in [Appendix A5](#a5-deployment-identity-lets-github-deploy-without-a-password),
  step 3. Also check that the environment is named exactly `beta` or
  `production`.
- **Failed at "Open database firewall"**: check `DB_SERVER_NAME` and
  `AZURE_RESOURCE_GROUP` in that environment, and that the database server is
  running (not stopped).
- **Failed at "Run database migrations"**: the log names the script that
  failed and PostgreSQL's error. Nothing was deployed, and the failed script
  was rolled back. Fix it with a new commit through the normal flow. A
  *timeout* here usually means a wrong host in `DB_CONNECTION_STRING`; a
  *password authentication failed* means a wrong password.
- **Migration says extension "…" is not allow-listed**: the server hasn't
  switched that extension on. Re-run `./deploy/azure-setup.ps1 -Prefix <prefix>`,
  which switches on the ones the migrations need, or tick it under the
  database server → *Settings → Server parameters → azure.extensions* →
  **Save**. No restart is needed. Then re-run the deployment.
- **A firewall rule called `github-run-…` is left behind**: delete it under the
  database server → *Networking*. It only lets in one GitHub runner's IP
  address, so it is low-risk, but don't leave it there.
- **The smoke test says the API did not come up**: stream its logs with
  `az webapp log tail -g rg-<prefix> -n <prefix>-api-beta`. A wrong
  `DB_CONNECTION_STRING` or invalid `DEMO_USERS` JSON both stop the API at
  startup, deliberately, so a misconfiguration is never silent.
- **Sign-in fails with "Invalid email or password"**: check that the email in
  `DEMO_USERS` matches exactly, and that a deployment has run since the
  secret was last changed.
- **The browser says it can't reach the API**: `API_URL` in that environment
  must be the API's `https://…` address with no trailing slash, and `UI_URL`
  must match the website's address exactly (it is used for CORS).

---

## Appendix A: Creating the resources by hand in the Azure portal

This does exactly what `deploy/azure-setup.ps1` does, by clicking. Use the
script if you can: it is faster and harder to get wrong. Replace `<prefix>`
with your prefix throughout (step 3).

### A1. Resource group

1. Portal search bar → **Resource groups** → **Create**.
2. Subscription: yours. Name: `rg-<prefix>`. Region: **South Africa North**.
3. **Review + create** → **Create**.

### A2. App Service plan

1. Search **App Service plans** → **Create**.
2. Resource group `rg-<prefix>`, Name `plan-<prefix>`, Operating System
   **Linux**, Region **South Africa North**.
3. Pricing plan: **Basic B1**. (Free F1 has no *Always On* and too little
   memory; Premium is more than you need.)
4. **Review + create** → **Create**.

### A3. The four web apps

Repeat four times:

| Name | Runtime stack |
|---|---|
| `<prefix>-api-beta` | .NET 10 (LTS) |
| `<prefix>-ui-beta` | Node 22 LTS |
| `<prefix>-api` | .NET 10 (LTS) |
| `<prefix>-ui` | Node 22 LTS |

1. Search **App Services** → **Create** → **Web App**.
2. **Basics**: resource group `rg-<prefix>`, the name from the table, Publish
   **Code**, the runtime stack from the table, Operating System **Linux**,
   Region **South Africa North**, plan `plan-<prefix>` (pick the existing one).
3. **Deployment** tab: leave *Continuous deployment* **disabled**, because
   GitHub Actions deploys.
4. **Monitoring** tab: Application Insights **No** (optional, adds cost).
5. **Review + create** → **Create**.
6. When it's created, open the app:
   - **Settings → Configuration → General settings**: *Always on* **On**,
     *HTTPS Only* **On**, *FTP state* **Disabled**, *Minimum inbound TLS
     version* **1.2** → **Save**.
   - Note the **Default domain** on *Overview*; with `https://` in front,
     that's the `API_URL` or `UI_URL` for GitHub.

You do not need to enter app settings: the pipeline writes them on every
deployment.

### A4. PostgreSQL Flexible Server

1. Search **Azure Database for PostgreSQL flexible servers** → **Create**.
2. **Basics**:
   - Resource group `rg-<prefix>`, Server name `<prefix>-db`, Region
     **South Africa North**, PostgreSQL version **17**.
   - Workload type **Development**. Then **Configure server**: Compute tier
     **Burstable**, size **Standard_B1ms**, Storage **32 GiB**, storage
     autogrow off, **High availability** disabled → **Save**.
   - Authentication: **PostgreSQL authentication only**. Admin username
     `boeritadmin`, and a strong password with letters and digits only, so it
     needs no escaping in the connection string. Save it in your password
     manager.
3. **Networking**:
   - Connectivity method: **Public access (allowed IP addresses)**.
   - Tick **Allow public access from any Azure service within Azure to this
     server**. This is how the web apps reach it.
   - Add **no** other firewall rules. (To connect from your own PC with pgAdmin,
     add your IP temporarily with *+ Add current client IP address*, and
     remove it afterwards.)
4. **Review + create** → **Create**. This takes 5–10 minutes.
5. Open the server → **Settings → Server parameters**, search for
   `azure.extensions`, tick **PGCRYPTO** → **Save**. The migrations need it,
   and Azure refuses any extension that isn't ticked here.
6. Do **not** create the `boerit_beta` / `boerit_prod` databases. The first
   deployment creates them.

The connection string for GitHub is
`Host=<prefix>-db.postgres.database.azure.com;Port=5432;Database=boerit_beta;Username=boeritadmin;Password=<password>;SSL Mode=Require`
(with `boerit_prod` for production).

### A5. Deployment identity (lets GitHub deploy without a password)

1. Search **Microsoft Entra ID** → **App registrations** → **New
   registration**. Name `<prefix>-github-deploy`, *Accounts in this
   organizational directory only*, no redirect URI → **Register**.
2. On its **Overview**, copy the *Application (client) ID* (`AZURE_CLIENT_ID`)
   and the *Directory (tenant) ID* (`AZURE_TENANT_ID`).
3. **Certificates & secrets → Federated credentials → Add credential**:
   - Scenario: **GitHub Actions deploying Azure resources**.
   - Organization `DaanLikkewaan`, Repository `BoerIT`, Entity type
     **Environment**, GitHub environment name **`beta`**.
   - Name `github-beta` → **Add**.
   - Repeat with environment **`production`**, name `github-production`.
   - GitHub may instead send the repository with its numeric ids, such as
     `repo:DaanLikkewaan@145390365/BoerIT@1333508523:environment:beta`. Add
     that form too: **Add credential**, Scenario **Other issuer**, Issuer
     `https://token.actions.githubusercontent.com`, Type **Explicit subject
     identifier**, Value the subject above, Name `github-beta-ids`. Repeat
     with `:environment:production` and the name `github-production-ids`. The
     ids are on `https://api.github.com/repos/DaanLikkewaan/BoerIT` (`owner.id`
     and `id`).
4. Open the resource group `rg-<prefix>` → **Access control (IAM)** → **Add →
   Add role assignment**:
   - Role: **Privileged administrator roles → Contributor** → Next.
   - Members: **User, group, or service principal** → **Select members** →
     search `<prefix>-github-deploy` → Select.
   - **Review + assign**.

   Contributor on this resource group lets the pipeline deploy the apps, write
   their settings, and add and remove its temporary database firewall rule. It
   cannot touch anything outside `rg-<prefix>`.
5. Your subscription ID (`AZURE_SUBSCRIPTION_ID`) is under **Subscriptions** in
   the portal.

### A6. Secrets you create yourself

- `JWT_SECRET`: one per environment, never the same for both. In PowerShell:

  ```powershell
  $b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
  ```

  Run it twice and use one result for each environment. Don't use `Get-Random`
  for secrets: in Windows PowerShell it is not cryptographically secure.
- `DEMO_USERS`: see step 6.

Then continue with [step 5](#step-5-configure-github).
