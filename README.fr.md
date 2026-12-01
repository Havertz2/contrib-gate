# contrib-gate

[English](README.md) | **Français**

Une GitHub Action et un outil CLI qui vérifient qu'une pull request respecte les règles de contribution de votre dépôt et publient un commentaire de checklist poli et automatiquement mis à jour. Une solution transparente basée sur des règles : aucun LLM, aucun service payant et aucune dépendance.

Les responsables de dépôt définissent des règles de contribution (lier une issue acceptée, inclure des tests, déclarer l'utilisation de l'IA et respecter le périmètre des modifications), puis doivent les rappeler sur chaque pull request. contrib-gate se charge de ces rappels, avec courtoisie.

![contrib-gate vérifiant une PR depuis le CLI](docs/demo.gif)

## Vérifications effectuées

| Vérification | Conditions de réussite |
| --- | --- |
| **Issue liée** | Le titre ou la description de la PR contient un lien vers une issue avec une référence de clôture (`Fixes #123`). En option, l'issue liée doit porter un label `accepted`. |
| **Tests** | Des fichiers source ont été modifiés et au moins un fichier de test a également été modifié. Les PR qui ne concernent que la documentation ou la configuration sont automatiquement acceptées. |
| **Déclaration d'utilisation de l'IA** | La description de la PR indique si l'IA a été utilisée, par exemple `AI assistance: yes` ou `AI assistance: no`. |
| **Périmètre** | La PR modifie au maximum `max-files-changed` fichiers et, en option, chaque fichier modifié doit correspondre à `allowed-paths`. |

Les vérifications échouées sont accompagnées d'une indication concise expliquant comment les corriger. Le commentaire est mis à jour lors des nouveaux commits et des modifications de la description, au lieu de publier des commentaires répétitifs.

### Exemple de commentaire

> ## Checklist de contribution
>
> 2 vérifications de contribution nécessitent une intervention.
>
> - ✅ **Issue liée** — référence #42
> - ❌ **Tests** — 3 fichier(s) source modifié(s), aucun fichier de test mis à jour
>   - 💡 Ajoutez ou mettez à jour des tests couvrant ces modifications, ou expliquez dans un commentaire pourquoi aucun test n'est nécessaire.
> - ❌ **Déclaration d'utilisation de l'IA** — aucune déclaration d'utilisation de l'IA trouvée
>   - 💡 Ajoutez une ligne telle que "AI assistance: yes" ou "AI assistance: no" à la description de la PR.
> - ✅ **Périmètre** — 3 fichier(s) modifié(s), dans les limites autorisées

## Démarrage rapide

Ajoutez le fichier `.github/workflows/contrib-gate.yml` à votre dépôt :

```yaml
name: contrib-gate
on:
  pull_request:
    types: [opened, synchronize, reopened, edited]

permissions:
  pull-requests: read
  issues: write

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: Havertz2/contrib-gate@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

Pour faciliter la déclaration de l'utilisation de l'IA par les contributeurs, ajoutez un modèle de pull request (`.github/pull_request_template.md`) contenant :

```
## AI assistance

AI assistance: yes | no
```

## Configuration

Tous les paramètres sont facultatifs ; les valeurs par défaut conviennent à la plupart des dépôts.

| Paramètre | Valeur par défaut | Description |
| --- | --- | --- |
| `github-token` | `${{ github.token }}` | Jeton utilisé pour lire la PR et publier le commentaire. |
| `require-linked-issue` | `true` | Exige une référence de clôture vers une issue. |
| `require-accepted-issue` | `false` | Exige également que l'issue liée possède un label indiquant son acceptation. |
| `accepted-labels` | `accepted,approved,triaged,help wanted` | Labels considérés comme indiquant une issue acceptée. |
| `require-tests` | `true` | Exige des modifications de tests lorsque des fichiers source sont modifiés. |
| `source-patterns` | `src/**,lib/**,app/**,packages/**` | Motifs globaux correspondant aux fichiers source. |
| `test-patterns` | `test/**,tests/**,__tests__/**,spec/**,**/*.test.*,**/*.spec.*,**/*_test.go` | Motifs globaux correspondant aux fichiers de test. |
| `require-ai-disclosure` | `true` | Exige une déclaration d'utilisation de l'IA dans le corps de la PR. |
| `max-files-changed` | `50` | La vérification du périmètre échoue si ce nombre de fichiers est dépassé. |
| `allowed-paths` | _(vide)_ | Lorsqu'il est défini, chaque fichier modifié doit correspondre à l'un de ces motifs globaux. |
| `comment` | `true` | Publie ou met à jour le commentaire de checklist. |
| `fail-on-violations` | `false` | Renvoie un code de sortie non nul lorsque des vérifications échouent, afin que le workflow puisse être utilisé comme vérification de statut obligatoire. |

Motifs globaux : `*` correspond à un seul segment de chemin, tandis que `**` peut correspondre à plusieurs segments. Les motifs sont appliqués au chemin complet du fichier depuis la racine du dépôt.

## Utilisation du CLI

Le même code peut être exécuté localement, ce qui est pratique pour tester les règles avant de les appliquer :

```bash
export GITHUB_TOKEN=ghp_...
node index.js --owner my-org --repo my-repo --pr 123            # affiche la checklist
node index.js --owner my-org --repo my-repo --pr 123 --comment  # publie ou met également à jour le commentaire
```

Nécessite Node.js 20 ou une version ultérieure. Aucune installation n'est nécessaire.

## Développement

```bash
node --test    # exécute la suite de tests (node:test, sans dépendances)
```

Les contributions sont les bienvenues. Veuillez d'abord lire [CONTRIBUTING.md](CONTRIBUTING.md). Oui, ce dépôt utilise lui-même contrib-gate pour vérifier ses propres pull requests.

En toute transparence, conformément à la règle de cet outil : contrib-gate a été développé avec l'aide importante d'un assistant IA.

## Licence

[MIT](LICENSE)