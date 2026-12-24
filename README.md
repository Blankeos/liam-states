# US States Puzzles & Games

A kid's iPad web game for Liam: find the state flags to earn coins, unlock state mini-games, and design your own state flag.
It uses a retro Americana "national park poster" look and works offline once you Add it to the Home Screen.

**Play:** https://liam-states.carloantonioct.workers.dev

- **Play:** a flag quiz. Find the named state among 10 flags; +100 coins for a first-try answer.
- **Games:** Alaska "Escape the Small Stars" (a stopwatch speedrun, free), Texas "Lone Star Catch" and California "Bear Run" (1000 coins each).
- **Create:** design your own state flag and save it to My flags.

Dev: `python3 -m http.server 5180` → http://localhost:5180 (the service worker is off on localhost).
Deploy: `./deploy.sh` (Carlo's personal Cloudflare, wrangler profile `personal`; it builds dist/ from the committed HEAD).
Link preview: `dev/S-og.sh` draws `og-1.png` from `dev/S-og.html`.
See CONTRACT.md for the module layout and design rules.

State flags are public domain (Wikimedia Commons). Fonts: Bungee and Rubik (SIL OFL). Icons: Phosphor (MIT).
