# Slomo

**Hypnotisk lyd**: en hjemmeside med én afspilknap. Tilskueren hører en drømmende, "hypnotisk" lyd. Den er i virkeligheden den sang, de selv valgte, strakt 40 gange. Når de skruer farten op til 40×, høres sangen.

Live: https://hypnotisk-lyd.vercel.app

## Rutinen

1. Tilskueren søger frit efter en sang i Spotify (på din telefon med **SecretKeys**-tastaturet, rum `keys`).
2. Tastaturet sender teksten til relæet, og relæet finder sangen selv (musik-kanalen). Du behøver ikke røre noget.
3. Tilskueren åbner siden på sin egen telefon, trykker afspil og lytter: en langsom, svævende lyd (30 sek. sang = 20 min. lyd).
4. Bed dem skrue hastigheden op. Ved 40× tones der over i den ægte sang.

Backup: hold 1 sek. på overskriften "Hypnotisk lyd" → søg og vælg sangen selv. Andre rum: `?r=rum` (URL'en ryddes med det samme). Fast sang: `?q=sangnavn`.

## Relæets musik-kanal

Alle apps kan bruge den (samme relæ som Noter+, Mosaik, Fake Google …):

- `GET /music/search?q=…` → sange (titel, kunstner, cover, smagsprøve).
- `GET /music/audio?id=…` → 30-sek. smagsprøve med CORS.
- Feltet `music` i et rum: `{ q, at, src, ok, id, title, artist, album, art, preview, ms }`. Relæet udfylder det selv, når SecretKeys skriver `google` (via `keys`), eller når en app skriver `music: { q, at }`.

Slomo skriver `slomo { state, speed, track, at }` og lytter efter `slomoCmd { id, at, speed?, ramp?, play? }` (fx fra dashboardet: "skru op til 40× over 8 sek.").
