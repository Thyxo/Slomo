# Slomo

**Hypnotisk lyd**: en hjemmeside med én afspilknap. Tilskueren hører en drømmende, "hypnotisk" lyd. Den er i virkeligheden den sang, de selv valgte, strakt 40 gange. Når de skruer farten op til 40×, høres sangen.

Live: https://hypnotisk-lyd.vercel.app

## Rutinen

1. Åbn siden og tryk afspil. Uden en sang spiller standardlyden (`0:12 / 16:00`), så der altid er noget at høre.
2. Tilskueren søger frit efter en sang i Spotify (på din telefon med **SecretKeys**-tastaturet, rum `keys`).
3. Tastaturet sender teksten til relæet, og relæet finder den mest populære sang, der passer. Lyden glider umærkeligt over på 12 sek. (4 sek. ved høj fart).
4. **Tegn på, at sangen er inde:** skråstregen mellem tiderne er blevet til en prik (`0:25 · 20:00`), næste sang giver en tankestreg (`–`), så prik igen. Farverne ændrer sig aldrig. Tegnet skifter først, når den gamle lyd er helt væk. Uret (SecretKeys, urskive "Musik") viser sangens navn og vibrerer én gang.
5. Bed dem skrue hastigheden op. Lyden starter forfra (0:00), når farten skubbes frem, og ved 40× høres den ægte sang fra starten af klippet. (Klippet er en smagsprøve på ca. 30 sek., tit fra omkvædet, ikke sangens intro.)

Backup: hold 1 sek. på overskriften "Hypnotisk lyd" → søg og vælg sangen selv. Andre rum: `?r=rum` (URL'en ryddes med det samme). Fast sang: `?q=sangnavn`. Næste tilskuer: "Standardlyd" på dashboardet. En sang, der er over 30 min. gammel, når siden åbnes, bruges ikke.

## Relæets musik-kanal

Alle apps kan bruge den (samme relæ som Noter+, Mosaik, Fake Google …):

- `GET /music/search?q=…` → sange (titel, kunstner, cover, smagsprøve).
- `GET /music/audio?id=…` → 30-sek. smagsprøve med CORS.
- Feltet `music` i et rum: `{ q, at, src, ok, id, title, artist, album, art, preview, ms }`. Relæet udfylder det selv, når SecretKeys skriver `google` (via `keys`), eller når en app skriver `music: { q, at }`.

Slomo skriver `slomo { state, speed, track, title, artist, typed, since, elapsed, total, dev, at }` (det, der faktisk høres; `typed: false` = standardlyden) og lytter efter `slomoCmd { id, at, speed?, ramp?, play?, reset? }` (fx fra dashboardet: "skru op til 40× over 8 sek.").
