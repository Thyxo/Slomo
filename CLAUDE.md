# CLAUDE.md

**Slomo** ("Hypnotisk lyd"): hjemmeside med én afspilknap. Lyden er tilskuerens sang (valgt i Spotify med SecretKeys) strakt 40 gange uden at tonen falder; ved 40× tones der over i den ægte sang. Dansk UI. Se README.md.

Basis og fælles regler: https://github.com/Thyxo/Thyxo (guides/magi.md, guides/webapps.md).

## Byg og udgiv

- Statisk, ingen build. Lokalt: `python3 -m http.server 8000` (`?src=fil.wav` afspiller en lokal fil uden relæ). Push til `main` udgiver på Vercel (https://hypnotisk-lyd.vercel.app). **Hæv `VERSION` i `sw.js` og `?v=` på worklet-modulet i `app.js`, når filer ændres.**
- Test: `npm test` (lydmotoren i Node).

## Arkitektur

- `stretch.js` – `SlomoEngine`: Paulstretch-agtig strækning (√Hann-vindue, FFT, tilfældige faser, overlap-add, N ≈ 0,17 s). Hastighed 1…40 (1 = 40 gange langsommere). Ved 40× crossfade til den ægte lyd fra samme sted. Samme fil er AudioWorklet (`registerProcessor('slomo')`), `<script>`-fallback (ScriptProcessor) og Node-modul.
- `SlomoMixer` (i `stretch.js`): to motorer og en blød overgang (lige stor effekt). `key` skifter først, når den gamle lyd er helt væk; tegnet mellem tiderne (`SIGNS`), længde og status følger `key`.
- Standardlyden laves i browseren (`loadDefault`, OfflineAudioContext, ingen fil). Al lyd justeres til samme styrke (`level`).
- `app.js` – UI, lyd (decodeAudioData → mono → motoren), relæ (SSE + polling), status `slomo` (titel, kunstner, `typed`, `since` = hvornår den blev hørt; læses af SecretKeys-uret), kommandoer `slomoCmd` (`reset` = standardlyd), skjult søgeark.
- Relæet (`NoterPlus/relay/server.ts`) har musik-kanalen: `/music/search`, `/music/audio` (proxy med CORS, iTunes-smagsprøver) og feltet `music`, som relæet selv udfylder ud fra SecretKeys' `google {via:"keys"}`.

- Fremad på hastigheden = forfra (ejerens ønske): `restart` én gang pr. træk, og motoren sætter altid positionen til 0, når den ægte lyd toner ind ved 40×.

## Hemmelig styring

- Hold 1 sek. på overskriften → søg/vælg sang (skriver `music` i rummet).

## Nemme at ødelægge

- Intet synligt må skifte, når sangen skifter, ud over tegnet mellem tiderne og længden (ejerens ønske: ingen farveskift).
- Tilskueren må aldrig se sangens navn: ingen titel i siden, `mediaSession` siger "Hypnotisk lyd".
- iOS: `navigator.audioSession.type = 'playback'` (ellers er Web Audio tavs med lydløs-knappen), og `ctx.resume()` skal ske i selve trykket.
- Lyden skal decodes, derfor kommer den via relæets `/music/audio` (Apples CDN giver ikke CORS).
- `playbackRate` kan ikke bruges: den sænker tonen 5 oktaver (uhørligt) og browsere stopper ved 1/16.
