# Club D123 · DJ Request – realtime žádosti o skladby

Webová aplikace bez instalace pro hosty i DJe, sladěná s vizuálem Clubu D123 (Šumperk).
Host pošle skladbu přes prohlížeč, DJ ji okamžitě vidí a jedním klepnutím přijme nebo zamítne.

## Spuštění

```bash
npm install
npm start
```

Otevři:

| Stránka | URL |
|---|---|
| Rozcestník | http://localhost:3000 |
| Host (žádosti o skladby) | http://localhost:3000/host |
| DJ obrazovka | http://localhost:3000/dj |
| TV obrazovka pro displej v podniku | http://localhost:3000/tv |

Server si nech běžet (ideálně na minipočítači / VPS). Hosté se připojí z mobilů na
stejné adrese (přes Wi-Fi v podniku nebo vzdáleně na portu 3000).

## Workflow

**DJ:**
1. Otevři `/dj`, zadej jméno eventu (kód se vygeneruje) – nebo se připoj k existujícímu kódu.
2. Klikni na kód nahoře → zkopíruje se odkaz pro hosty (např. `http://IP:3000/host?code=7F2K`).
3. Nové žádosti se objevují okamžitě v „Frontě" – zelená ✓ / červená ✕.
4. Přijaté jdou do „Setlistu" (řazení podle BPM nebo pořadí). Klepnutím na BPM ho ručně opravíš.
5. „Odehráno" → skladba zmizí ze setlistu. 🧹 smaže zamítnuté/odehrané.

**Host:**
1. Otevře odkaz od DJe (nebo zadá kód).
2. Napíše název skladby + interpreta.
3. Okamžitě vidí živý stav: **Čeká na schválení → Přijato / Zamítnuto** (bez refresh, přes Socket.IO).

## BPM (tempo)

- **Automaticky:** do `.env` (podle `.env.example`) vlož zdarma získané
  `SPOTIFY_CLIENT_ID` + `SPOTIFY_CLIENT_SECRET` z https://developer.spotify.com/dashboard
  → server najde tempo přes Spotify Web API.
- **Ručně:** bez konfigurace DJ klepne na číslo BPM u skladby a zadá tempo rukou.

## Vyzkoušení obou rolí na jednom zařízení

1. Otevři **DJ obrazovku** (`/dj`), vyplň jen jméno → vytvoří se event s kódem (např. `FXAL`).
2. Otevři **druhou kartu** v prohlížeči na `/host?code=FXAL` (nebo incognito okno / mobil ve stejné Wi-Fi na
   `http://<IP-počítače>:3000/host?code=FXAL`). Tady jsi host → pošli skladbu a na DJ kartě ji přijmi/zamítni.
3. Bez druhého zařízení vůbec: na DJ obrazovce je tlačítko **„+ Demo žádost"**, které pošle zkušební skladbu do fronty.

## Funkce navíc

- **QR kód** – na DJ obrazovce (▣) vygeneruje QR s odkazem na event, hosté naskenují a jsou připojení.
- **TV obrazovka** – `/tv` pro velký displej/projektor: velké „TEĎ HRAJE" + setlist na řadě (live).
  DJ označí „▶ Hrát" v setlistu, TV to okamžitě zobrazí.
- **Anti-spam** – host max. 3 aktivní žádosti (`MAX_ACTIVE`, výchozí 3) a min. 30 s mezi žádostmi
  (`COOLDOWN_MS`). DJ má v hlavičce přepínač **Otevřeno/Uzavřeno** – zavřené příjem hostům vrátí hlášku.
- **Hlasování** – hosté vidí „Frontu parketu" a dávají 👍/👎; DJ vidí počty a frontu řadí podle hlasů.
- **Δ BPM v setlistu** – u každé skladby skok BPM oproti předchozí; červeně varuje při skoku > 8 BPM.
- **Statistiky noci** – na DJ obrazovce (📊): celkem žádostí, přijatost %, nejžadovanější skladby,
  max. počet hostů.
- **Persistence** – fronta se ukládá do `data/store.json`; restart serveru uprostřed noci nic nesmaže.
- **🔥 Pálení parketu** – hosté mají velké tlačítko „Pálit parket" (1× za 10 s na osobu); DJ i TV
  vidí počet „zapálených" za poslední 2 minuty.
- **Profil a odznaky hosta** – hned po připojení si host nastaví přezdívku (změnit lze kliknutím na ni).
  Za odehrané skladby dostává odznaky (🔥 Ostřílený tanečník, 🏆 Hitmaker parketu). Přezdívku i vzkaz
  u skladby vidí DJ i TV.
- **Vzkaz DJovi** – k žádosti lze připsat krátkou zprávu (přiznání, narozeninové věnování…), zobrazí
  se DJovi i na TV u „Teď hraje".
- **DJ hlášky** – na DJ obrazovce (📢) se hostům rozešle hláška (banner u hostů, TV i notifikace).
- **Soutěž „Skladba večera"** – DJ otevře soutěž (🏆), do ní vybere přijaté skladby; hosté hlasují
  (1 hlas/osoba), po uzavření DJ vyhlásí vítěze.
- **Notifikace na mobil (PWA)** – stránky jdou „Uložit na plochu" (manifest + service worker),
  a po povolení dostanou hosté notifikaci, až DJ jejich skladbu přijme/zamítne/odehraje, a DJ novou
  žádost. Pushe fungují přes Web Push (VAPID klíče se vygenerují samy do `data/vapid.json`).
  **Nutné HTTPS** – na `http://IP:3000` (bez šifrování) to prohlížeč z bezpečnostních důvodů blokuje.
  Otevři proto hostům veřejný odkaz z `npm run public` (tunel) a notifikace fungují i se zavřeným
  prohlížečem.
- **Moderace a ban** – seznam zakázaných slov je v `banned-words.txt` (vulgarismy, rasismus).
  Filtr chytře odhaluje i obcházení: diakritiku, „leet" (k0kurva), duplicity (kurvvva) i tečky/mezery
  mezi písmeny (K.U.R.V.A.). Pokud se nevhodné slovo objeví v přezdívce, názvu, interpretovi nebo
  vzkazu, host dostane varování a po **3 prohřešcích** (`BAN_AFTER`) je automaticky vyhozen. DJ může
  hosta vyhodit i ručně (🚫 u žádosti). Zabanovaný se dál nepřipojí.

## Testy

Funkce (host+DJ, soutěž, hlášky, 🔥, moderace, push odběry, persistence) se ověří smoke testem:

```bash
npm test   # spustí server na portu 3199 a projde 36 scénářů (host+DJ)
```

## Novinky

- **PIN DJ obrazovky** – každý event dostane vlastní 4místný PIN (viditelný jen DJovi, kliknutím se zkopíruje). Kdo chce otevřít DJ obrazovku existujícího eventu, musí PIN zadat. PIN se dá zadat i při zakládání eventu.
- **Historie + denní rekordy** – v „Statistiky" přibyl přehled historie: kdy kolik skladeb odehráno, kolik žádostí a max. hostů v danou noc i celkové nejhranější skladby. Data se ukládají do `data/history.json`.
- **Angličtina** – na každé stránce je tlačítko vlajky pro přepnutí jazyk (čeština/angličtina), volba se pamatuje.
- **GDPR & zabezpečení** – hláška se souhlasem a stránka `/info` (co se ukládá), tlačítko „Smazat moje data"
  pro hosty (`host:forget` maže přezdívku, žádosti, vzkazy, push předplatné i hlasy), bezpečnostní hlavičky + CSP,
  rate-limit proti floodu a hrubé síle na PIN, malformované zprávy neshodí server, `X-Powered-By` vypnuto.
- **Správa banů** – DJ má tlačítko ⛔ v hlavičce: vidí banované hosty (přezdívka + důvod + čas)
  a může je přímo odbanovat (`dj:ban` / `dj:bans` / `dj:unban`); ban si pamatuje i přezdívku.
- **DJ účty** – trvalé přihlášení (login + heslo, `scrypt` hash) uložené v `data/store.json`. Účet
  přežije restart počítače: DJ se přihlásí, vidí „Moje eventy" a otevře si je jedním klikem
  (vlastník obejde PIN, `dj:register` / `dj:login` / `dj:me` / `dj:logout`, session token v localStorage).
- **Témata obrazovky** – DJ má tlačítko 🎨: předvolené barvy (Club, Neon, Oceán, VIP, Zlatá, Západ)
  nebo vlastní barva. Téma se v reálném čase aplikuje na DJ obrazovku, **TV obrazovku i telefony hostů**
  (`dj:theme` → server uloží na event a rozešle `theme` do místnosti).
- **Premium zážitek hostů** – aplikace tématu v telefonu hosta, hero karta s názvem eventu
  a **konfeti oslava**, když DJ žádost přijme nebo ji pustí.

## Dlouhodobý provoz (z vlastního počítače → později VPS)

Server se dá spustit jako trvalá služba macOS – běží po zapnutí systému,
sám se restartuje po pádu a sám spravuje veřejný Cloudflare tunel:

```bash
./deploy/install-macos.sh      # nainstalovat a spustit (autostart + auto-restart)
./deploy/uninstall-macos.sh    # odebrat službu
```

- Veřejná adresa se zapíše do `data/public-url.txt` a DJ obrazovka ji ukazuje
  v dialogu „Sdílej s hosty" (kopie/QR). Přímo na ní fungují i notifikace (HTTPS).
- Logy: `~/Library/Logs/djrequest*.log`.
- Free tunel (`*.trycloudflare.com`) platí, dokud počítač běží – po restartu se
  adresa změní sama a DJ obrazovka ji načte novou. Pro stálou adresu
  (vlastní doména, pořád běží i když stojí počítač) pak přejdi na VPS:
  nahraj složku na server, `npm ci`, `npm start` za proces managerem (systemd)
  a HTTPS přes Caddy – struktura aplikace je pro to připravená (NODE_PORT,
  data/ na disku, žádná hardkotovaná adresa).

## Veřejný přístup kdykoliv (jednorázově / ručně)

Server běžící jen lokálně nevidí nikdo mimo tvou síť. Bezplatný tunel to obepluje bez účtů a instalace:

1. Nech běžet server: `npm start`
2. V **dalším** terminálu spusť: `npm run public` (poprvé stáhne `cloudflared`)
3. Vypíše se veřejná adresa `https://xxxx.trycloudflare.com` → rozešli ji hostům, připojí se klidně i na datech.

Pozor: adresa tunelu se při každém restartu mění. DJ obrazovku chrání PIN (zobrazí se po připojení),
hosty přístup omezuje jen kód eventu.
Pro trvalou adresu (např. `dj-vase-podniku.cz`) nasaď aplikaci na bezplatný hosting (Render/Railway) a zapni doménu.

## Technicky

- Node.js + Express + Socket.IO (real-time), data v `data/store.json` (přežijí restart).
- Mobilně optimalizováno, velká tlačítka, zvukový ping a bliknutí na novou žádost pro DJe.

## Sdílení mezi zařízeními

Server běží na počítači v síti podniku. Hosté i DJ obrazovka se připojí na `http://<IP-počítače>:3000`
– DJ použije `/dj?code=KOD`, hosté odkaz s `?code=KOD` (z kódu DJe).
