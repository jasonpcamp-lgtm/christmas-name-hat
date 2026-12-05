# 🎩 The Christmas Name Hat

A mobile-first Secret Santa draw for the cousins. Each kid adds a wish list. The organizer ("Elf HR") shakes the hat, and each kid spins the **Wheel of Festive Fate** to see who they're shopping for. No one needs an account. Each kid picks a 4-digit PIN the first time they tap their name.

- **Page:** GitHub Pages (free, serves `index.html`)
- **Data:** Supabase (free tier). It stores the kids' names, PINs (as bcrypt hashes), wish lists and the draw.

## Draw rules
- **Kids only.** Parents aren't in the draw. (An optional grown-up draw exists in Settings and is off by default.)
- Nobody draws themselves or someone from their own household (matched on the same "Household" text).
- Pairings stay in the database. Each kid only ever sees their own giftee.
- A draw needs every household to have **half or fewer** of the kids. Example: 3 brothers need at least 3 cousins from other houses.

## One-time setup (about 10 minutes)

### 1. Create the database (Supabase)
1. Sign up at **supabase.com** (free) and create a **New project**. Any name works. Save the database password somewhere, though the app doesn't use it.
2. When the project is ready, open **SQL Editor → New query**. Paste the entire contents of [`supabase/schema.sql`](supabase/schema.sql) and click **Run**. It should say "Success. No rows returned".
3. Go to **Project Settings → API Keys** (or **API**) and copy:
   - the **Project URL**, like `https://abcdxyz.supabase.co`
   - the **publishable key** (`sb_publishable_…`), or the legacy **anon public** key

   Never use the `service_role` or secret key.

### 2. Connect the page
Edit [`config.js`](config.js) in this repo (pencil icon on GitHub) and paste the two values in. Then commit.

### 3. Turn on GitHub Pages
Repo **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**. After about a minute the site is live at
`https://jasonpcamp-lgtm.github.io/christmas-name-hat/`

### 4. Run it
1. Open the site and tap **🧝 Elf HR**. Set your organizer PIN **right away**, because the first person to do this becomes the organizer. You can also set it in SQL with the commented line at the bottom of `schema.sql`.
2. Add each kid with their name and household. Set the budget and gift day.
3. Text the link to the family. The kids add their wish lists.
4. Elf HR → **🎩 Shake the Name Hat!** Then each kid taps their name and spins.

## Organizer cheat sheet
| Situation | Do this |
|---|---|
| Kid forgot their PIN | Elf HR → **Reset PIN**. They pick a new one. |
| Someone was left out after the draw | **Undo the draw**, add them, then shake again. Everyone gets a new person. |
| Six wrong PINs in a row | That name locks for 10 minutes. |
| Kids share a phone or iPad | Leave "Remember me on this phone" unchecked. |
| Need to wipe everything | Run `truncate hat_people cascade; update hat_settings set draw_done=false, draw_ts=null;` in the SQL Editor. |

## Free-tier note
Supabase pauses free projects after about a week with no activity. If the app says it can't reach the North Pole, open the Supabase dashboard and click **Restore project**.

## Local preview (optional)
Requires Postgres and `pip install "psycopg[binary]"`. Load `supabase/schema.sql` into a database named `hat` (with `anon` and `authenticated` roles and an `extensions` schema), then:
```
cd test
python3 test_sql.py      # draw rules, PINs, lockout, secrecy, permissions
python3 dev_server.py    # http://localhost:8888
```
