# contrib-gate

[English](README.md) | [Français](README.fr.md) | [العربية](README.ar.md)

A GitHub Action and CLI that checks a pull request against your repo's contribution rules and posts one polite, self-updating checklist comment. Rule-based and transparent: no LLM, no paid services, zero dependencies.

Maintainers write contribution rules (link an accepted issue, include tests, disclose AI use, stay in scope) and then repeat themselves on every PR. contrib-gate does the reminding, nicely.

Why install it: the rules you already wrote in CONTRIBUTING.md get checked on every pull request instead of only when someone remembers, and the one thing most bots skip - whether AI wrote the code - becomes an explicit line in the PR description. Set it up with one workflow file: [Quick start](#quick-start).

![contrib-gate checking a PR from the CLI](docs/demo.gif)

## What it checks

| Check | Passes when |
| --- | --- |
| **Linked issue** | The PR title or description links an issue with a closing reference (`Fixes #123`). Optionally, the linked issue must carry an accepted label. |
| **Tests** | Source files changed and at least one test file changed too. Docs-only or config-only PRs pass automatically. |
| **AI-use disclosure** | The PR description declares AI use, e.g. `AI assistance: yes` or `AI assistance: no`. |
| **Scope** | The PR changes at most `max-files-changed` files, and (optionally) every changed file matches `allowed-paths`. |

Failed checks come with a one-line hint on how to fix them. The comment updates in place on new commits and description edits instead of spamming.

### Example comment

> ## Contribution checklist
>
> 2 contribution checks need attention.
>
> - ✅ **Linked issue** — links #42
> - ❌ **Tests** — 3 source file(s) changed, no test files updated
>   - 💡 Add or update tests covering this change, or explain in a comment why none are needed.
> - ❌ **AI-use disclosure** — no AI-use declaration found
>   - 💡 Add a line like "AI assistance: yes" or "AI assistance: no" to the PR description.
> - ✅ **Scope** — 3 file(s) changed, within scope

## Quick start

Add `.github/workflows/contrib-gate.yml` to your repo:

```yaml
name: contrib-gate
on:
  pull_request:
    types: [opened, synchronize, reopened, edited]

permissions:
  contents: read
  pull-requests: write
  issues: write

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: Havertz2/contrib-gate@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

`pull-requests: write` is what lets the action create the checklist comment on a pull request; with only `issues: write` GitHub answers `403 Resource not accessible by integration`. If you set `comment: false`, `pull-requests: read` is enough.

To make the AI-disclosure check easy for contributors, add a pull request template (`.github/pull_request_template.md`) that includes:

```
## AI assistance

AI assistance: yes | no
```

## Configuration

All inputs are optional; the defaults are sensible for most repos.

| Input | Default | Meaning |
| --- | --- | --- |
| `github-token` | `${{ github.token }}` | Token used to read the PR and post the comment. |
| `require-linked-issue` | `true` | Require a closing issue reference. |
| `require-accepted-issue` | `false` | Also require the linked issue to have an accepted label. |
| `accepted-labels` | `accepted,approved,triaged,help wanted` | Labels that count as accepted. |
| `require-tests` | `true` | Require test changes with source changes. |
| `source-patterns` | `*.js,*.mjs,*.cjs,*.ts,*.jsx,*.tsx,*.py,*.go,*.rb,src/**,lib/**,app/**,packages/**` | Globs for source files. Root-level entry points (`index.js`, `main.go`, ...) count by default. |
| `test-patterns` | `test/**,tests/**,__tests__/**,spec/**,**/*.test.*,**/*.spec.*,**/*_test.go` | Globs for test files. |
| `require-ai-disclosure` | `true` | Require an AI-use declaration in the PR body. |
| `max-files-changed` | `50` | Scope check fails above this many files. |
| `allowed-paths` | _(empty)_ | When set, every changed file must match one of these globs. |
| `comment` | `true` | Post/update the checklist comment. |
| `fail-on-violations` | `false` | Exit non-zero when checks fail, so the workflow can be a required status check. |

Globs: `*` matches within one path segment, `**` matches across segments. Patterns match the full file path from the repo root.

## Require contrib-gate before merging

You can prevent pull requests from being merged until the contrib-gate checklist passes by enabling `fail-on-violations` and requiring its GitHub Actions status check.

### 1. Enable failure on checklist violations

In `.github/workflows/contrib-gate.yml`, set `fail-on-violations: true`:

```yaml
name: contrib-gate

on:
  pull_request:
    types: [opened, synchronize, reopened, edited]

permissions:
  pull-requests: read
  issues: write

jobs:
  contrib-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: Havertz2/contrib-gate@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          fail-on-violations: true
```

When enabled, the Action exits with a non-zero status if checklist violations are found. This causes the `contrib-gate` job to fail instead of reporting success.

### 2. Add a branch protection rule

1. Open your repository on GitHub.
2. Go to **Settings → Branches**.
3. Under **Branch protection rules**, click **Add branch protection rule**.
4. Under **Branch name pattern**, enter the branch you want to protect, such as `main`.
5. Enable **Require status checks to pass before merging**.
6. In the status check search field, find and select `contrib-gate`.
7. Save the branch protection rule.

**Note:** Run the workflow on a pull request at least once before configuring the required status check. GitHub needs to detect the check before it appears in the selection list. Keep the job name unique across workflows to avoid ambiguous status checks.

### 3. Verify the setup

Open a pull request targeting the protected branch.

- If all checklist checks pass, the `contrib-gate` job succeeds.
- If checklist violations are found, the job fails and GitHub blocks merging.
- After fixing the violations and pushing an update, the workflow runs again. The pull request can be merged once all required checks pass.

The `fail-on-violations` input defaults to `false`, so explicitly enable it when using contrib-gate as a required status check.

## Outputs

When run in GitHub Actions, the step writes two outputs:

| Output | Value | Meaning |
| --- | --- | --- |
| `passed` | `'true'` or `'false'` | Whether every enabled check passed. |
| `results-json` | JSON string | Compact summary (`{ passed, failed, checks }`). |

Example using an earlier `id: check` step:

```yaml
- if: steps.check.outputs.passed == 'false'
  run: echo "Check summary: ${{ steps.check.outputs.results-json }}"
```

## CLI usage

The same code runs locally, handy for testing rules before enforcing them:

```bash
export GITHUB_TOKEN=ghp_...
node index.js --owner my-org --repo my-repo --pr 123            # prints the checklist
node index.js --owner my-org --repo my-repo --pr 123 --comment  # also posts/updates it
node index.js --owner my-org --repo my-repo --pr 123 --format json  # machine-readable results
```

Requires Node 20 or newer. There is nothing to install. The Action itself runs on the
`node24` runner.

## Fork pull requests

On a `pull_request` from a fork, GitHub gives the workflow a read-only `GITHUB_TOKEN`, so the
action cannot post its checklist comment. That is not a contribution failure: the checklist is
still printed in the job log, the comment step logs a warning instead, and the check result comes
only from the contribution rules. If you want the comment on fork PRs too, run the workflow on
`pull_request_target` and keep it read-only on the PR head - contrib-gate only reads PR metadata
through the API and never executes code from the pull request.

A copy-paste workflow for that is in [examples/fork-pr-workflow.yml](examples/fork-pr-workflow.yml).
It checks out nothing, pins the action to a released tag, and carries the security rule as a
comment at the top of the file.

## Development

```bash
node --test    # run the test suite (node:test, no dependencies)
```

Contributions welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first. Yes, this repo runs contrib-gate on its own pull requests.

Full disclosure, matching the tool's own rule: contrib-gate was built with heavy help from an AI assistant.

## License

[MIT](LICENSE)
