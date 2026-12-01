# RUN 12:1

> "And let us run with endurance the race God has set before us." — Hebrews 12:1 (NLT)

A disciplined, faith-driven running coach for the iPhone home screen. Stealth black, Rosso Corsa red.
Runs on its own: no account, no server, no AI needed. Works offline after the first open.

## Install on iPhone
1. Open https://jaysimogan.github.io/run121/ in **Safari**.
2. Tap **Share › Add to Home Screen › Add**.

## How it works
| File | What it holds | Who changes it |
|---|---|---|
| `data/program.json` | The 15-week plan, weekly template, strength phases, weakness fixes, verses | Coach (Claude or ChatGPT) when the plan changes |
| `data/athlete.json` | Anonymous watch numbers: activities, HR per km, 5K times, weakness status, races | Coach, every Sunday night |
| `index.html`, `styles.css`, `app.js` | The app | Developer |
| `sw.js` | Offline cache. **Bump `VERSION` on every code release** | Developer |

Personal check-ins, settings and the runner's name stay **only on the phone** (localStorage). Back up from Setup.

## Updating (for Claude / ChatGPT)
1. Edit `data/athlete.json` and/or `data/program.json`. Keep the JSON shape. **Never add name, weight, birthday, location or GPS.**
2. If you change `index.html`, `styles.css` or `app.js`, bump `VERSION` in `sw.js` and `APP_VERSION` in `app.js`.
3. Commit and push to `main`. GitHub Pages publishes in about a minute. The app picks up data on next open.

## Licensing note
Scripture is NLT (Tyndale House). Personal use only until Tyndale grants permission for commercial release.
