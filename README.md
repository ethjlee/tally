# Tally Private Cloud

Tally is a single-owner, offline-first iPhone PWA with encrypted cross-device sync. Vercel serves the app and authenticated API; Neon (connected through the Vercel Marketplace) hosts Postgres.

## What is private

- Public account creation is disabled.
- A one-time setup token is required to create the only owner.
- A database trigger and transaction-level advisory lock prevent a second user record.
- Every ledger API request validates the signed-in session on the server.
- Ledger snapshots are validated, then encrypted with AES-256-GCM before Postgres receives them.
- API, login, setup, and account responses use `Cache-Control: private, no-store`.
- The service worker caches only app code and icons. It never caches an auth or ledger API response.
- No analytics, remote fonts, third-party scripts, or advertising code are included.
- Robots directives request no indexing, but authorization—not `robots.txt`—is the actual data boundary.

The empty HTML/CSS/JavaScript app shell is ordinary public web code. It contains no ledger content. A bot may discover the URL or download that shell, but an unauthenticated API request receives no data.

## Important limits

- Neon, not Vercel itself, operates the Postgres service when installed through Vercel Marketplace.
- Authentication tables necessarily contain your username, private account email, password hash, session metadata, and rate-limit records. The activity ledger is the part encrypted with the separate Tally data key.
- A running Vercel function can decrypt the ledger because it has the encryption key. An attacker who obtains both your Vercel environment secrets and database access could therefore read it.
- The offline copy in IndexedDB is plaintext on the device so Tally works without a connection. Protect the device with its normal lock. Use **Data → Sign out & remove device copy** on a shared browser.
- Losing `TALLY_DATA_ENCRYPTION_KEY` makes the cloud ledger unreadable. Keep that key in a password manager outside Vercel.
- Cloud sync is redundancy, not a replacement for complete JSON/CSV backups.

See [SECURITY.md](SECURITY.md) for the complete threat model.

## Windows deployment

The full walkthrough is in [DEPLOY-WINDOWS.md](DEPLOY-WINDOWS.md). The short version is:

```powershell
npm install
npm run generate:secrets
npx vercel login
npx vercel link
```

Then connect Neon in the Vercel Marketplace, add the generated secrets and `BETTER_AUTH_URL` to Vercel, and pull them locally:

```powershell
npx vercel env pull .env.local --environment=production
npm run db:migrate
npm run check
npx vercel deploy --prod
```

Open `https://YOUR-PROJECT.vercel.app/setup` once, paste the setup token, and create the owner. After signing in, restore the latest **complete JSON** or **complete CSV** backup from the old local app. Wait until Data says the encrypted cloud is up to date before opening the app on another device.

## Local development

1. Copy `.env.example` to `.env.local`.
2. Fill all values with a development database and development origin.
3. Run `npm install`.
4. Run `npm run db:migrate`.
5. Run `npm run dev`.
6. Open `http://localhost:3000/setup`.

Set `BETTER_AUTH_URL=http://localhost:3000` for local development. Never commit `.env.local`.

## Scripts

| Command | Purpose |
|---|---|
| `npm run generate:secrets` | Generate independent auth, setup, and data-encryption secrets |
| `npm run db:migrate` | Create/update Better Auth and Tally tables plus the single-owner guard |
| `npm run account:recover` | Interactively reset the one owner password and revoke all sessions |
| `npm run audit:prod` | Check production dependencies for known moderate-or-higher vulnerabilities |
| `npm run dev` | Start local development |
| `npm test` | Run server/security tests and the browser math/persistence/sync regression suite |
| `npm run typecheck` | Run strict TypeScript checking |
| `npm run build` | Make the production Next.js build; on Vercel production, also migrate the database |
| `npm run check` | Typecheck, test, and build |

## Browser client

The ledger starts in `client/main.js`. The `ledger`, `storage`, `sync`, `backup`, and `ui` directories hold the feature modules. The browser and API share snapshot limits in `shared/ledger-contract.ts`.

`npm run dev` watches the client sources. Tests and production builds generate the same single script for the offline shell. Edit the files under `client/` to change ledger behavior.

## Sync model

Tally remains local-first:

1. Every change is validated and durably written to IndexedDB.
2. The newest state is queued for authenticated cloud upload.
3. Postgres compares the expected cloud revision atomically.
4. If another device wrote first, the client performs a three-way merge from the last shared state.
5. Direct conflicts preserve a local recovery snapshot and require review; independent entries are retained.
6. The server stores the current encrypted state and ten encrypted prior revisions.

Unknown days, milestone rules, backup reminders, complete JSON/CSV backup and restore, dashed history gaps, statistics, and forecasts remain part of the original Tally client.

Credit habits always award their configured point value. Their individual streak
is informational only; automatic milestone rewards remain the configurable way to
award longer-term consistency.

On the Today tab, use the date navigator to backfill an earlier tracked day
directly with the same credit, debit, and bonus buttons. Credits and debits share
one Habits area and can be organized together in named topic sections; bonus
entries keep their own separate sections. In Manual mode, use the six-dot handle
to reorder an entry or drag it into another compatible topic or section.
Automatic alphabetical, usage, and point-value sorting remains available within
each group. Topics, bonus sections, assignments, manual order, and sort
preferences sync across devices and are included in complete JSON/CSV backups.

Use **Today → Automatic daily bonuses → Add daily bonus** to set a no-debits
reward, such as +80. Each rule applies once to every finished ledger day from
your statistics start date with no debit entries, including days with no logged
activity. These awards make otherwise empty days visible in history and statistics.
Adding a backdated debit removes that day's reward immediately; removing its last
debit restores it. Manual bonus entries remain available for one-off rewards.

Daily bonuses and success milestones finalize at the next **Day starts at** time
from Settings, in the device's local time. If Tally is closed, it checks all missed
days when reopened. Rewards belong to the day that earned them; their timestamps
show the following day-start time. Rule and history edits recalculate awards, and
automatic reward points do not count toward success qualification. Rules sync
across devices and are included in complete JSON/CSV backups.

Open **Travel mode** in Today to pause an inclusive range of ledger
days. You can backdate a trip, schedule it ahead, or leave the end date blank.
**Resume today** counts the current ledger day again. During a pause, Tally keeps
your entries and skips those dates for points, streaks, statistics, and rewards.
The 7-day and 30-day averages skip paused dates too, so during a long trip they
still cover the last 7 or 30 days that counted before it.
Editing or removing a pause recalculates history. Trips sync across devices and
are included in complete JSON and CSV backups.

In **Insights → History**, swipe the graph or use **‹ ›** to move back or forward
by the selected range, and **Latest** to return to today. A quick sideways swipe
changes the period; touch and hold, then drag, to read daily scores. **Past
streaks** lists every run of two or more successful days. Open one to see it
highlighted on the graph, without changing your saved range.

The graph and Past streaks also reach back before the **Statistics start date**
if earlier entries are stored. Those days are view-only: they show what you
logged, without automatic rewards, and change no current totals.

## Updating

Vercel production builds apply the database migration after compiling, whether
they start from a push to `main` or from `npx vercel deploy --prod`. If the
migration fails, so does the build, and the previous release stays live. Preview
and local builds leave the database alone. The previous release is still serving
while the migration runs, so schema changes must keep it working. This relies on
Vercel's system environment variables, which new projects expose by default.

```powershell
npm run check
npx vercel deploy --prod
```
