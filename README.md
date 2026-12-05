# 🎩 The Christmas Name Hat

A mobile-first Secret Santa app for the family. Everyone adds a wish list, the organizer ("Elf HR") shakes the hat, and each person spins the **Wheel of Festive Fate** to see who they're shopping for. Nobody needs an account. Each person picks a 4-digit PIN the first time they tap their name.

## Draw rules
- **Kids only.** Parents are not in the draw and don't buy for each other. (There's an optional grown-up draw in Settings; it's off by default.)
- Nobody draws themselves.
- Nobody draws someone from their own household (same "Household" text, ignoring capital letters).
- Pairings stay on the server. Each person only ever sees their own giftee. The organizer can "peek" after two warnings, but only for emergencies.

> A draw is only possible if no household holds more than half of a pool. Example: 3 kids from one household need at least 3 kids from other households.

## Deploy (GitHub + Netlify, ~10 minutes, free)
1. **Create a GitHub repo** (for example `christmas-name-hat`) and upload everything in this folder: `public/`, `lib/`, `netlify/`, `test/`, `netlify.toml`, `package.json`, `README.md`.
   - In the GitHub web UI: **Add file → Upload files**, drag the folder contents in, and commit.
2. **Connect it to Netlify:** app.netlify.com → **Add new site → Import an existing project → GitHub** → choose the repo. Leave the build settings as they are, because `netlify.toml` sets them. Click **Deploy**.
3. *(Recommended)* **Lock the organizer PIN:** Site configuration → Environment variables → add `ADMIN_PIN` = a number of 4 to 8 digits → **Deploys → Trigger deploy**. Without it, the first person to open Elf HR sets the PIN, so do that yourself right after deploying.
4. *(Optional)* Site configuration → Change site name to something like `camp-family-name-hat`.
5. Open the site, tap **🧝 Elf HR**, add everyone (name, household, kid or grown-up), set the budget and gift day, then text the link to the family.
6. When the wish lists look good, go back to Elf HR → **🎩 Shake the Name Hat!**

Netlify Blobs (the storage) is turned on automatically for the site. There are no keys to manage.

## Organizer cheat sheet
| Situation | Do this |
|---|---|
| Kid forgot their PIN | Elf HR → **Reset PIN** next to their name. They pick a new one. |
| Someone was left out after the draw | **Undo the draw**, add them, then shake again. Everyone gets a new person. |
| Six wrong PINs in a row | That name locks for 10 minutes. |
| Someone shares a phone or iPad with a sibling | Leave "Remember me on this phone" unchecked. |

## Local preview (optional)
```
npm install
npm test        # draw-rule and API tests
npm run dev     # http://localhost:8888 with in-memory data (wiped on restart)
```
