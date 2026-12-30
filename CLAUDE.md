# CLAUDE.md

Ce fichier guide Claude Code (et tout contributeur) sur les conventions de ce projet.

## Vue d'ensemble

Service d'authentification/autorisation/profil centralisé (SSO maison, OAuth2 Authorization Code +
JWT RS256/JWKS), consommé par plusieurs applications personnelles (Foyer Budget, futures apps domotique...).

- **Backend**: NestJS + TypeORM + SQLite (better-sqlite3, WAL), clean architecture
- **Frontend**: React + Vite + TypeScript + Tailwind CSS, clean architecture
- **Monorepo**: npm workspaces (`backend`, `frontend`)
- **Docker**: image unique, backend Nest sert le frontend buildé, réplication SQLite → MinIO via Litestream

## Architecture

```txt
backend/src/
  domain/ # Entites, value objects, ports de repository (zero dependance framework)
  application/ # Use-cases orchestrant les objets du domaine
  infrastructure/ # TypeORM, JWKS/RSA, client MinIO, Resend
  interfaces/http/ # Controllers, DTOs, guards, modules

frontend/src/
  domain/ # Types et logique metier pure
  application/ # Hooks orchestrant les appels API (use-cases)
  infrastructure/ # Client API
  presentation/ # Composants et pages React
```

**Règles strictes**:

- `domain/` ne dépend de rien d'externe (pas de NestJS, pas de TypeORM). Entités et value objects en
  TypeScript pur, validés par leurs invariants.
- `application/` orchestre via des ports (interfaces) définis dans `domain/`, jamais d'implémentation
  concrète importée directement.
- `infrastructure/` implémente les ports. Aucune logique métier ici.
- `interfaces/http/` ne contient que de la traduction HTTP ↔ use-cases (DTOs, validation, guards).

## TDD

- Tout nouveau comportement (domaine + application) commence par un test qui échoue.
- `domain/` et `application/` : couverture quasi totale attendue, tests rapides (pas de DB/réseau).
- `infrastructure/` : tests d'intégration ciblés (TypeORM avec SQLite en mémoire, mocks MinIO/Resend).
- Commande: `npm test` (Vitest, backend et frontend), `npm run test:backend`, `npm run test:frontend`.

## Qualité de code

### Oxlint + Oxfmt

- Oxlint (`.oxlintrc.json`) avec règles type-aware (`oxlint-tsgolint`) : promesses, appels `any`,
  conditions inutiles, imports cycliques ou dupliqués, règles React et Vitest.
- Oxfmt (`.oxfmtrc.json`) pour le formatage : `singleQuote`, `trailingComma: 'all'`, 80 colonnes.
- Commandes : `npm run lint`, `npm run lint:fix`, `npm run format`, `npm run format:check` (vérifiés en CI).
- Aucune règle désactivée inline (`// oxlint-disable`) sans justification en commentaire.

### Husky + lint-staged

- Hook `pre-commit` (Husky) exécute `lint-staged` : `oxfmt` sur les fichiers indexés.
- Hook `pre-push` : lance `npm test` (échec bloquant).

### Commits conventionnels

- Hook `commit-msg` (Husky) + `commitlint` (`@commitlint/config-conventional`).
- Format: `<type>(<scope optionnel>): <description>`, types autorisés:
  `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`, `build`, `perf`.
- Exemples: `feat(auth): add authorization code flow`, `fix(avatar): handle missing minio object`.
- Les messages de commit générés par Claude doivent suivre ce format.

### Mutation testing (Stryker)

- StrykerJS configuré sur `backend/src/domain/**` et `backend/src/application/**` (les couches à plus
  forte valeur métier — pas sur `infrastructure/`/`interfaces/`, trop coûteux/peu pertinent).
- Commande: `npm run test:mutation --workspace=backend`.
- Seuil cible: `break: 80`, `low: 85`, `high: 95` (ajuster si trop lent en local — exécuter en CI
  uniquement sur PR si besoin).
- Si un mutant survit, soit le test manquant est ajouté, soit la justification est documentée dans le
  rapport (pas de suppression silencieuse de mutant).

## Build & dev

```bash
npm install
cp backend/.env.example backend/.env   # puis editer JWT keys, ADMIN_EMAIL, MINIO_*, etc.
npm run dev:backend    # Nest
npm run dev:frontend   # Vite, proxy /api vers le backend
npm run build          # build:frontend + build:backend
```

## Base de données — migrations

- `synchronize` est désactivé : tout changement d'entité s'accompagne d'une migration, générée puis
  relue à la main (`npm run migration:generate --workspace=backend -- src/infrastructure/persistence/migrations/<Nom>`),
  et ajoutée à `MIGRATIONS` (`backend/src/infrastructure/persistence/migrations/index.ts`).
- Éviter toute reconstruction de table SQLite destructrice (renommage de colonne, changement de type) :
  Litestream répliquerait la perte de données.
- Le spec `migrations.spec.ts` échoue si le schéma des migrations diffère des entités.

## Familles — règles à ne pas casser

- Une seule décision d'accès effectif : `EffectiveClientAccess` (accès explicite OU membre d'une famille
  rattachée), utilisée par `/authorize`, `/token` (code et refresh) et `/clients/members`. Ne jamais la dupliquer.
- Tables des familles additives : aucune nouvelle colonne sur une table existante (SchemaGuard ferait
  refuser le démarrage à l'image précédente lors d'un rollback).
- Perte d'accès : d'abord l'appartenance/le rattachement, puis les refresh tokens, puis le webhook
  `access_revoked`, via `AccessRevocation`, uniquement pour les utilisateurs sans autre accès.
- Pas d'ajout par e-mail : seul l'administrateur ajoute un compte existant à une famille (page `/gestion/familles`, un compte sans famille uniquement).
- Une page du frontend ne porte jamais un préfixe de l'API (`API_ROUTES`) : au rechargement, le serveur répondrait du JSON. Pages d'administration sous `/gestion/…`, à lister dans `api-routes.spec.ts`.
- Tables des connexions (`connections`, `client_connections`) additives, comme celles des familles.
- Compte Google personnel (`member_connections`, tout membre, enfant compris) : table à part, clé étrangère
  `user_id` vers `family_members(user_id)` en `ON DELETE CASCADE` (quitter, retrait ou dissolution la supprime ;
  le rôle ne change que par `UPDATE`). Lue **avant** la suppression de l'appartenance. Routes `/connections/mine`,
  `/connections/google/mine{/start}` ; retour `/famille?google=…&account=mine`. Personne d'autre n'y touche par l'API.
- `POST /connections/google/token` : `user_id` facultatif (absent = compte de la famille ; présent = compte
  personnel de ce membre, la réponse porte aussi `user_id`). Limite : 120 appels par minute et par client.
- Révocation chez Google : seulement s'il ne reste aucune autre connexion Google dans home-auth (famille ou
  personnelle, celles que l'opération supprime exclues), car elle coupe tous les jetons du compte. L'interface et
  `/confidentialite` disent que l'accès peut rester listé chez Google.
- Case admin d'un client : « Lire les agendas Google des familles rattachées et de leurs membres, et en gérer les
  événements ». Le `client_secret` d'un client autorisé lit donc aussi les agendas personnels des membres.
- Jeton de renouvellement chiffré en AES-256-GCM : jamais dans l'API, un log, la télémétrie ni un message d'erreur.
- Droits Google : liste des agendas en lecture, événements en lecture et écriture. L'autorisation d'un client
  (`google-calendar.events`) donne tout ce qui a été accordé : pas de client « lecture seule ».
- `/confidentialite` (publique, exigée par Google) décrit ce que font home-auth et home-family des données : la
  mettre à jour dans la même PR que tout changement de donnée gardée, envoyée ou de droit demandé.
- Cookidoo (`provider = "cookidoo"` dans `connections`, aucune migration) : comptes français seulement. Le mot de passe est gardé
  chiffré (AES-256-GCM) pour la reconnexion automatique ; ni lui ni la session ne sortent jamais de home-auth, qui ne rend que des
  recettes (`POST /connections/cookidoo/recipes/search|saved|get`, capacité `cookidoo.read`, 60 appels par minute et par client).
  Variables `COOKIDOO_CONNECTOR_URL` et `COOKIDOO_CONNECTOR_SECRET`, les deux ou aucune, avec `CONNECTIONS_ENCRYPTION_KEY`.
  Mot de passe refusé à la reconnexion : `expired`, plus aucune tentative avant qu'un parent relie. Le mot de passe n'est ni
  journalisé, ni renvoyé, ni repris dans une erreur ; côté interface, jamais dans un état React, une URL ni un log.
  `ConnectionDisposal` ne révoque que `google`. À dire dans `/confidentialite` : base + clé de chiffrement donnent le mot de passe.
- Google désactivé (variables absentes) : le service démarre normalement ; configuration partielle ou clé mal formée : refus de démarrer.

## Sécurité — points d'attention

- `client_secret` : ne jamais logger, retourné en clair une seule fois à la création.
- Tokens (`RefreshToken`, `MagicLinkToken`, `AuthorizationCode`) : stockés hashés (jamais en clair) en DB.
- Cookies de session : `httpOnly`, `secure` en production, `sameSite` adapté au flow cross-domain.
- Webhooks de logout : timeout court, pas de retry, ne jamais bloquer le flow de logout principal sur leur
  échec.

# Ce qu'il ne faut PAS faire

- Pas d'abstraction/config "au cas où" non demandée.
- Pas de rôles/permissions par app cliente dans ce service (reste local à chaque app, cf. `sub` du JWT).
  Seule exception : la famille (`familyId`, `familyRole` dans le jeton, uniquement pour un client rattaché).
- Pas de self-signup : les comptes sont créés par l'administrateur (invitation admin d'un utilisateur, sauf bootstrap `ADMIN_EMAIL`). Le lien magique ne crée jamais de compte.
