# Faux connecteur Cookidoo (développement local)

Serveur Node sans dépendance qui imite le connecteur Cookidoo (service FastAPI de home-remote-mcps) pour
les tests de bout en bout. Données fictives, aucun mot de passe ni cookie n'est journalisé ou conservé
au-delà de la mémoire du processus. Il n'est pas dans l'image Docker.

```bash
node tools/fake-cookidoo/server.mjs   # port 4020 (FAKE_COOKIDOO_PORT ou --port=4020)
node --test tools/fake-cookidoo/      # test de fumée
```

## Contrat imité

Tout sauf `GET /health` exige l'en-tête `X-Internal-Secret` (sinon 401 `{detail}`).

- `POST /login` `{ email, password, countryCode, language }` : 200 `{ status:"success", cookiesJson, localization }`
  ou `{ status:"error", code:"invalid_credentials"|"unavailable", message }`. Seul `fr` / `fr-FR` est connu.
- `POST /call` `{ cookiesJson, localization, method, params }` : 200 `{ data, refreshedCookiesJson }` (le cookie
  `rotating` change à chaque appel), 401 session refusée, 502 panne, 400 méthode inconnue. Méthodes :
  `search_recipes`, `get_shopping_list_recipes`, `list_custom_recipes`, `get_recipe_details`, `get_custom_recipe`.
- Les cookies valides sont ceux émis par le dernier `/login` (une nouvelle connexion invalide les anciens).

Recettes : `r1` (courses), `r2` (courses et personnelle), `c1` (personnelle, ingrédients en une ligne).

## Variables d'environnement (et options)

`FAKE_COOKIDOO_SECRET` (défaut `fake-connector-secret`), `FAKE_COOKIDOO_PASSWORD` (mot de passe accepté,
défaut `fake-password`), `FAKE_COOKIDOO_DOWN=1` (`--down`), `FAKE_COOKIDOO_DELAY_MS` (`--delay-ms=N`),
`FAKE_COOKIDOO_EXPIRE_CALLS=N` (`--expire-calls=N`), `FAKE_COOKIDOO_EXPIRED=1` (`--expired`).

## API de contrôle (sans secret)

- `POST /__control` JSON, champs facultatifs : `password`, `down` (booléen), `delayMs`, `expireCalls` (les N
  prochains `/call` répondent 401), `expired` (401 jusqu'au prochain `/login` réussi), `expireSession: true`
  (invalide les cookies émis), `resetRequests: true`. Répond l'état (compteurs, jamais de secret).
- `GET /__control` : état. `GET /__requests` : `[{method, path}]` (jamais de corps). `DELETE /__requests` : vide le journal.

```bash
curl -s -X POST localhost:4020/__control -d '{"expireCalls":1}'
curl -s localhost:4020/__requests
```
