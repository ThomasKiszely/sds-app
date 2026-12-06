# SDS App

Intern driftsapp for et rengøringsfirma: tilbud og prisberegning, rengøringsplaner, kontrakter og planlægning af besøg. Node.js, Express 5, MongoDB via Mongoose, server-renderet EJS med HTMX. CommonJS overalt i `src/`.

Al tekst brugeren ser, kommentarer, commit-beskeder og testnavne skrives på dansk. Kode-identifiers er på engelsk.

## Lag

Controller → Service → Repository. Hvert lag kalder kun laget under sig.

- **Route** (`src/routes/`) samler middleware: adgang (`requireRole`), `validateObjectId("id")` på alle `:id`-parametre, derefter en `validate*`-middleware og til sidst controlleren.
- **Controller** (`src/controllers/`) læser `req`, kalder én service og vælger svar: `res.render` af en EJS-partial til HTMX, eller JSON. Ingen forretningslogik og ingen modeller.
- **Service** (`src/services/`) ejer forretningsreglerne og validering der kræver data. Kaster `userError(...)` ved fejl brugeren skal se.
- **Repository** (`src/data/`) er det eneste lag der importerer fra `src/models/`. Rene forespørgsler, ingen regler.
- **Rene funktioner** (`src/utils/`) bærer beregninger der kan testes uden database, fx `scheduleRules.js` og `planningBoard.js`. Læg ny logik her når den ikke har brug for I/O.

Validering ligger to steder: middleware tjekker formen på input (påkrævede felter, gyldigt id), servicen tjekker regler der afhænger af data. `src/apiControllers/` bruges ikke af nogen route.

## Fejl

Kast `userError(besked, status)` eller kald `ensureExists(entity, besked)` fra `src/utils/userError.js` når brugeren skal se beskeden. `errorHandler` viser kun beskeden for fejl med `isUserError`; alt andet bliver til "Noget gik galt". Den svarer med ren tekst til HTMX, JSON til `/api` og `Accept: application/json`, og ellers `public/errors/500.html`.

Controllere er `async (req, res, next)` med `try { ... } catch (error) { next(error); }`.

## Adgang og roller

Rollerne er `admin`, `seller`, `planner` og `cleaner` (`src/utils/userRoles.js`). Brug `requireRole(...roleGroups.<gruppe>)`, ikke en liste af roller skrevet ind i routen.

- `sales` (admin, seller): alt med priser. Tilbud, beregning, planer, kontrakter.
- `customers` (admin, seller, planner): planner må læse kunder og lokationer, men ikke se priser.
- `planning` (admin, planner): medarbejdere, planlægningstavle, opgave- og lokaleskabeloner.

En router kan være monteret med en bred gruppe i `src/app.js` og låse skrivende ruter yderligere inde i routeren. Tjek begge steder når du ændrer adgang. Planner må aldrig få priser at se, heller ikke i en partial der deles med salg.

Medarbejdere er `User`-dokumenter med login. Der er ingen separat medarbejdermodel.

## HTMX og views

- Hovedsiden er `views/index.ejs`; resten af siderne er partials der swappes ind i `#content`. En controller renderer derfor normalt en partial, ikke en hel side.
- Toasts sendes som header: `res.setHeader("HX-Trigger", JSON.stringify({ toast: "Kunde opdateret" }))`.
- CSRF-token sendes automatisk med alle HTMX-kald af `public/js/csrf.js`. Almindelige `<form>`-posts skal have et skjult `_csrf`-felt med `csrfToken`.
- CSP tillader kun scripts fra `'self'`. Inline `<script>` og `onclick=` virker ikke; læg JS i `public/js/`.
- Brug view-helperne fra `app.locals`: `icon()`, `kr()` til beløb, `initials()`, `roleLabel()`, `canSell(user)`.
- Værdier fra query-strengen der havner i `hx-vals` (JSON), skal tjekkes mod en liste af kendte værdier først. Se `views/customers/list.ejs`.

## Domæne

| Dansk | Kode |
|---|---|
| Kunde | `Customer` |
| Lokation (kundens bygning/adresse) | `Location` |
| Rengøringsplan | `CleaningPlan`, med opgaverne i `CleaningTask` |
| Lokale | `RoomTemplate` (skabelon), `roomName` på opgaven, `RoomType` |
| Opgaveskabelon | `CleaningTaskTemplate` |
| Tilbud | `Offer` |
| Kontrakt | `Contract` |
| Fast aftale (ugentligt besøg) | `FixedVisit` |
| Planlagt opgave (konkret besøg på en dato) | `ScheduledTask` |
| Medarbejder | `User` med rolle `cleaner` eller `planner` |
| Systemindstillinger (timepris, tillæg, indeks) | `SystemSettings` |

Regler der er lette at bryde:

- Timepris, drift- og miljøtillæg og indeksregulering har bevidst ingen standardværdi. Mangler de, skal det fejle via `src/utils/settingsGuard.js`. Indfør aldrig en fallback-værdi; et gæt kan koste firmaet penge.
- Datoer gemmes som midnat UTC. Brug funktionerne i `src/utils/scheduleRules.js` (`parseIsoDate`, `toIsoDate`, `todayUtc`), ikke `new Date("2026-12-07")` og lokal tid.
- Kunder slettes blødt med `isDeleted`. Repository-forespørgsler på aktive kunder filtrerer på `isDeleted: false`.
- Brugersøgning i regex skal gennem `escapeRegExp`.
- `src/cron/inflation.js` regulerer priser én gang om året. Ændringer i prisberegningen skal også give mening der.
- Sider under `/preview` viser kun eksempeldata fra `src/preview/placeholderData.js` og må ikke skrive til databasen. `docs/user-stories.md` beskriver de funktioner, de skal blive til.

## Tests

Vitest, i `test/`. Testfilerne er ES-moduler (`import { describe, it, expect, vi } from 'vitest'`) der `require`'r CommonJS-koden.

- Test rene funktioner i `src/utils/` direkte.
- Test services ved at mocke repositories med `vi.spyOn(repo, 'funktion').mockResolvedValue(...)`. Der er ingen testdatabase.
- Testnavne beskriver adfærd på dansk: `it('tæller besøg uden medarbejder', ...)`.

## Før du er færdig

Kør det samme som CI. Opgaven er færdig når alle fire er grønne:

```bash
npm run lint
npm run check:templates
npm run test:run
npm audit --omit=dev --audit-level=high
```

`check:templates` kompilerer alle `.ejs`-filer; en syntaksfejl i en template giver ellers først en 500 i produktion. CI starter også serveren mod en tom MongoDB og kræver at `/login` svarer 200 og at `/` og `/admin` giver 302.

## Git

Branch-flow og release står i `CONTRIBUTING.md`. Kort: `feature/*` ud fra `develop`, PR mod `develop`, aldrig direkte til `master` (Railway deployer `master` automatisk).

Commit-beskeder er én linje på dansk, skrevet som det brugeren nu kan: "Planner kan bemande besøg og lave faste ugentlige aftaler".

Kør aldrig noget mod produktionsdatabasen. Lokalt bruges en test-database via `MONGO_URI` i `.env`.
