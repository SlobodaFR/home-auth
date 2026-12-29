# Faux Google OAuth (développement local)

Serveur Node sans dépendance qui imite le flux OAuth web de Google (autorisation, jeton, révocation).
Il n'est pas dans l'image Docker (`tools` est dans `.dockerignore`) et ne journalise aucun code ni jeton.

```bash
node tools/fake-google/server.mjs   # port 4010 (FAKE_GOOGLE_PORT)
```

Côté `backend/.env` : `GOOGLE_CLIENT_ID=fake-client-id`, `GOOGLE_CLIENT_SECRET=fake-client-secret`,
`CONNECTIONS_ENCRYPTION_KEY` (64 hex), puis `GOOGLE_OAUTH_AUTH_URL=http://localhost:4010/o/oauth2/v2/auth`,
`GOOGLE_OAUTH_TOKEN_URL=http://localhost:4010/token` et `GOOGLE_OAUTH_REVOKE_URL=http://localhost:4010/revoke`.

Variables du faux serveur : `FAKE_GOOGLE_CLIENT_ID`, `FAKE_GOOGLE_CLIENT_SECRET`,
`FAKE_GOOGLE_GRANT_SCOPES` (portées accordées, les deux portées Agenda par défaut) et
`FAKE_GOOGLE_OMIT_REFRESH=1` (pas de jeton de renouvellement : la liaison doit échouer).

Pilotage des tests : `POST /_control/expire-refresh-tokens` (les jetons répondent alors `invalid_grant`),
`POST /_control/down?on=1|0` (`/token` et `/revoke` répondent 503), `GET /_control/state` (compteurs
seulement, jamais de valeur de jeton). Sur la page d'autorisation, « Autoriser » ou « Refuser » renvoie vers
la `redirect_uri`.
