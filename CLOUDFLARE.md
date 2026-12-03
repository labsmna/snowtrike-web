# Publicar la web a Cloudflare Pages

El compte de Cloudflare, **a nom de Snowtrike** (marketingsnowtrike@gmail.com).

## Opció A · Pujar la carpeta (la més ràpida)
1. Al terminal, dins de la carpeta del projecte: `node tools/publica.js` (crea `dist/`).
2. Entra a https://dash.cloudflare.com i crea el compte.
3. **Workers & Pages → Create → Pages → Upload assets** (els noms dels botons poden variar una mica).
4. Nom del projecte: `snowtrike`. Arrossega-hi la carpeta `dist` i prem **Deploy**.
5. La web queda a `https://snowtrike.pages.dev` (o semblant, si el nom està agafat).

Per actualitzar-la: torna a fer el pas 1 i, al projecte, **Create new deployment**.

## Opció B · Automàtica des de GitHub
Cada canvi pujat a GitHub es publica sol. Primer cal que els canvis hi siguin pujats.
1. **Workers & Pages → Create → Pages → Connect to Git** i autoritza el compte `labsmna`.
2. Repositori `snowtrike-web`, branca `main`.
3. Framework: **None**. Build command: `node tools/publica.js`. Output directory: `dist`.
4. **Save and Deploy**.

Un projecte creat amb l'opció A no es pot passar a la B: se'n crea un de nou.

## Després de publicar
1. Supabase → Authentication → URL Configuration: posar l'adreça de la web a **Site URL** i **Redirect URLs**.
2. Quan pugem la funció de pagaments: secret `SITE_URLS` amb la mateixa adreça.
3. Provar des del mòbil: botiga, compte, comanda i `/admin.html`.

## Domini propi
1. Comprar el domini (a Cloudflare Registrar si l'extensió hi és; `.cat` i `.es` es compren en un altre registrador).
2. Al projecte de Pages: **Custom domains → Set up a domain** i seguir els passos DNS.
3. Treure la línia `X-Robots-Tag: noindex` de `tools/publica.js` perquè Google l'indexi.
4. Actualitzar el pas "Després de publicar" amb el domini nou.
