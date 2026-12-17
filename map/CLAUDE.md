# Carte des concepts — tornado-typescript-sdk

Une ligne par concept du SDK TypeScript de l'API publique TornadoAPI. Tous les SDK partagent ces concepts ; seuls les fichiers changent. Petit dépôt : la carte tient en deux fichiers, sans dossier de
fiches. Le code reste la référence ; chaque ligne cite `chemin:ligne`. L'entrée du
dépôt reste [README.md](../README.md).

## Selon la question

| Question | Aller à |
|---|---|
| Qu'est-ce que X ? | la ligne ci-dessous, puis la source citée |
| Ce nom désigne deux choses ? Quel chemin est encore actif ? | [CONTEXT.md](CONTEXT.md) |
| Que touche un changement de X ? | la source citée et ses appelants ; si la question revient, écrire une fiche (voir Règles) |

## Concepts

Relevés sur `main` le 2026-12-05. Univers : `live` actif, `leftover` résiduel, `ghost` non branché.

| Concept | Ce que c'est | Univers | Source |
|---|---|---|---|
| client | Point d'entrée : clé API, URL de base, délais | live | `src/client.ts:132`, `src/version.ts:11` |
| client-options | Options de construction (URL, délai, nouvelles tentatives) | live | `src/client.ts:36`, `:50` |
| create-job | Création d'un job et ses options (format, résolution, découpe, live, destination) | live | `src/client.ts:180`, `src/types.ts:209` |
| job | Job renvoyé par l'API, avec son statut et ses fichiers | live | `src/types.ts:330`, `src/client.ts:188` |
| job-status | Statuts d'un job et statuts terminaux | live | `src/types.ts:15`, `src/status.ts:16`, `:26` |
| wait | Attente d'un job ou d'un lot jusqu'à un statut terminal | live | `src/client.ts:60`, `:265`, `:351` |
| bulk | Création de plusieurs jobs en une requête | live | `src/client.ts:287`, `src/types.ts:495` |
| batch | Lot : lecture, renommage, démarrage | live | `src/client.ts:309`, `:320`, `:340`, `src/types.ts:538` |
| metadata | Métadonnées d'une URL, Short YouTube, vidéo d'émission Spotify | live | `src/client.ts:369`, `:377`, `:389` |
| usage | Consommation du compte | live | `src/client.ts:408`, `src/types.ts:626` |
| storage | Destination de stockage portée par le job ou par le compte | live | `src/types.ts:147`, `:200` |
| errors | Hiérarchie des erreurs par statut HTTP | live | `src/errors.ts:24`, `:51`, `:152` |
| retry | Nouvelles tentatives sur 429 et 5xx ; codes jamais relancés et 5xx relançables à la création tirés de la politique de l'API (copie `test/fixtures/error_retry_policy.json`) | live | `src/client.ts:569`, `src/retry-policy.ts` |
| webhook | Vérification et lecture des webhooks | live | `src/webhooks.ts:42`, `:75`, `:112`, `:226` |

## Règles

- Quand un concept demande plus qu'une ligne, créer `objects/<slug>.md` à partir du
  modèle de TornadoAPI (`internal-docs/map/_templates/object.md`) et lier la ligne.
- Ce fichier est la source ; `AGENTS.md` en est la copie générée par
  `python3 ../TornadoAPI/scripts/sync_map_entry.py --map-dir map`
  (depuis la racine du dépôt). Ne jamais éditer `AGENTS.md` à la main.
