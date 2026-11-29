# Snowtrike · botiga en línia

Web i botiga de Snowtrike feta des de zero, sense dependències externes.

## Requisits
- Node.js 22.13 o superior (inclou la base de dades SQLite).

## Arrencar en local
1. Copia `.env.example` com a `.env` i omple-ho.
2. `node server.js`
3. Obre http://localhost:4930

La base de dades es crea sola a `data/snowtrike.db`. Fes-ne còpies de seguretat.

## Estructura
- `index.html`, `botiga.html`, `b2b.html`: web pública.
- `compte.html`, `comanda.html`, `factura.html`: compte de client, pagament i factura.
- `admin.html`: gestió de comandes (només comptes de `ADMIN_EMAILS`).
- `server.js`: servidor (web + API).
- `server/catalog.js`: **preus oficials**. El servidor recalcula sempre els imports; els preus de `shop.js` només es mostren.
- `server/api.js`: comptes, comandes, factures i administració.
- `server/auth.js`: contrasenyes (scrypt) i sessions (galeta httpOnly).
- `server/stripe.js`: pagament amb targeta (Stripe Checkout) i webhook.
- `server/db.js`: taules de la base de dades.

## Pagaments
- **Targeta**: Stripe Checkout. Amb `STRIPE_SECRET_KEY` buit, les comandes amb targeta queden pendents.
- Webhook: `POST /api/stripe/webhook`, esdeveniment `checkout.session.completed`. Marca la comanda com a pagada i emet la factura.
- **Transferència i Bizum**: la comanda queda pendent; l'equip la marca com a pagada a `admin.html`.

## Factures
- Numeració correlativa per any (`F2026-0001`), només quan la comanda està pagada.
- Abans de facturar de veritat cal revisar el compliment de VeriFactu amb la gestoria.

## Pendent
- Enviament de correus (confirmació de comanda, instruccions de pagament).
- Recuperar la contrasenya.
- Preus definitius de recanvis, roba i experiències (`server/catalog.js`).
- Despesa d'enviament.
- Textos legals (condicions de venda, privacitat, galetes).
