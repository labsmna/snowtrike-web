# Snowtrike · posar la botiga en marxa

Tots els comptes (Supabase, Stripe, Resend, domini) **a nom de Snowtrike**, no de MNA Labs.

## 0. Abans de començar
- **Domini nou.** `snowtrike.es` ja no és de la marca (redirigeix a spam). Al codi hi surt com a adreça provisional: cal canviar `snowtrike.es` i `info@snowtrike.es` pel domini i correu nous (buscar i substituir).
- Dades fiscals (raó social, NIF, adreça), IBAN, preus definitius, estoc i despeses d'enviament.

## 1. Supabase (base de dades)
1. Crear un projecte **nou** (regió europea). No fer servir mai el d'un altre client.
2. A `supabase/02-dades.sql`, posar el correu de l'administrador (`insert into public.admins`).
3. SQL Editor: executar per ordre `01, 02, 03, 04, 06, 07, 08, 11, 12, 13, 14, 16, 17, 18, 20`. El `02` només una vegada.
4. Authentication → Users → Add user: crear l'usuari de cada administrador (abans d'obrir els registres), amb el mateix correu que a la taula `admins`.
5. Edge Functions: crear la funció `botiga` amb `supabase/functions/botiga/index.ts`, amb **Verify JWT desactivat**.
6. A `js/config.js`: `type: 'supabase'`, `url` i `key` (la clau **publishable**).

## 2. Stripe (pagaments)
1. Crear el compte i activar **Targeta**, **Bizum** si es vol, i **Klarna** (és qui fa els 3 mesos sense interessos).
2. Webhook a `https://<projecte>.supabase.co/functions/v1/botiga/stripe-webhook` (esdeveniment `checkout.session.completed` i els de reemborsament).
3. Secrets de la funció: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SITE_URLS` (adreces de la web, separades per comes).
4. **Primer amb claus de prova** (`sk_test_…`), fer una comanda sencera i després passar a les reals.
5. Revisar les comissions de Klarna i els imports màxims: les ha d'acceptar Snowtrike.

## 3. Resend (correus)
1. Crear el compte i verificar el domini nou (registres DNS).
2. Secrets: `RESEND_API_KEY` i `EMAIL_FROM` (p. ex. `Snowtrike <comandes@domini>`).

## 4. Avisos al mòbil i panell instal·lable
- Panell: `https://domini/admin.html`.
- **Android / ordinador (Chrome, Edge):** menú → "Instal·la l'aplicació".
- **iPhone (Safari):** Compartir → "Afegeix a la pantalla d'inici".
- Per rebre avisos de comandes: Panell → Configuració → activar notificacions (cada administrador al seu mòbil).
- A cada canvi de codi, pujar el número de `CACHE` a `sw.js`.

## 5. Allotjament
Web estàtica (Cloudflare Pages o similar) amb el domini nou. Les carpetes `server/`, `data/` i `.env` són només per provar en local.

## Provar en local
`node server.js` → http://localhost:4930 i http://localhost:4930/admin.html. La contrasenya del panell surt per la consola el primer cop (o `ADMIN_PASSWORD` al `.env`). En local el panell veu les comandes; enviaments, màrqueting, pressupostos, pujada de fotos i avisos només funcionen amb Supabase.

## Pendent / no verificat
- **El SQL i la funció no s'han executat mai** per a Snowtrike: cal provar-los al projecte de Supabase.
- La connexió de la botiga amb Supabase (`js/shop-supabase.js`) no s'ha provat contra un projecte real.
- Falten les pàgines `seguiment.html` (seguiment i cancel·lació) i `subscripcio.html` (confirmar i donar-se de baixa del màrqueting): els correus hi enllacen. Fer-les abans d'enviar correus.
- Els productes amb preu a consultar no es poden comprar amb Supabase (cal posar-los preu o un formulari de pressupost).
- El catàleg de la web (noms i fotos) encara està escrit a `shop.js`; del panell només n'agafa els **preus**.
- Textos legals, política de privacitat i galetes. Factures: revisar VeriFactu amb la gestoria.
