# Contributing to contrib-gate

Thanks for considering a contribution! The rules below are the same ones this repo's own contrib-gate workflow checks on every pull request.

## Ground rules

1. **Link an issue.** Every PR should reference an accepted issue with a closing keyword (`Fixes #123`). For anything beyond a typo fix, open an issue first and wait for a maintainer to mark it `accepted` before writing code.
2. **Include tests.** If you change `index.js` or anything under `src/`, update the tests under `test/`. Run them with `node --test` (Node 20+, no dependencies).
3. **Disclose AI use.** Fill in the `AI assistance: yes | no` line in the PR template. Using AI tools is fine; hiding it is not.
4. **Keep scope tight.** One concern per PR, at most 50 changed files.

## Style

- Plain Node.js, zero runtime dependencies. This is a hard constraint: the action must work without an install or build step.
- Small, pure functions that are easy to test.
- Error messages should say what to do next.

## Reporting bugs and proposing features

Open an issue with a clear title, what you expected, and what happened instead. For features, describe the contribution rule you wish contrib-gate could check.
