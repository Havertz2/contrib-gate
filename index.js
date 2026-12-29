#!/usr/bin/env node
/*
 * contrib-gate
 * Check a pull request against a repo's contribution rules and post a polite
 * checklist comment. Rule-based, no LLM, zero dependencies (Node >= 20).
 *
 * Runs two ways:
 *   - as a GitHub Action (see action.yml), on pull_request events
 *   - as a CLI: node index.js --owner O --repo R --pr 123 --token $GITHUB_TOKEN
 */
'use strict';

const fs = require('fs');
const path = require('path');

const VERSION = '1.0.0';
const COMMENT_MARKER = '<!-- contrib-gate -->';

const DEFAULTS = {
  requireLinkedIssue: true,
  requireAcceptedIssue: false,
  acceptedLabels: ['accepted', 'approved', 'triaged', 'help wanted'],
  requireTests: true,
  sourcePatterns: [
    '*.js',
    '*.mjs',
    '*.cjs',
    '*.ts',
    '*.jsx',
    '*.tsx',
    '*.py',
    '*.go',
    '*.rb',
    'src/**',
    'lib/**',
    'app/**',
    'packages/**',
  ],
  testPatterns: [
    'test/**',
    'tests/**',
    '__tests__/**',
    'spec/**',
    '**/*.test.*',
    '**/*.spec.*',
    '**/*_test.go',
  ],
  requireAiDisclosure: true,
  maxFilesChanged: 50,
  allowedPaths: [],
  comment: true,
  failOnViolations: false,
};

/* ---------------------------------------------------------------- helpers */

function parseBool(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

function parseList(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }

  return String(value)
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseIntOpt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Validate values supplied through a JSON configuration file.
 */
function validateConfigValue(key, value, configPath) {
  const defaultValue = DEFAULTS[key];

  if (typeof defaultValue === 'boolean') {
    if (typeof value !== 'boolean') {
      throw new Error(
        `Invalid config value for "${key}" in ${configPath}: expected a boolean.`
      );
    }
    return;
  }

  if (Array.isArray(defaultValue)) {
    if (
      !Array.isArray(value) ||
      !value.every((item) => typeof item === 'string')
    ) {
      throw new Error(
        `Invalid config value for "${key}" in ${configPath}: expected an array of strings.`
      );
    }
    return;
  }

  if (typeof defaultValue === 'number') {
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(
        `Invalid config value for "${key}" in ${configPath}: expected a positive integer.`
      );
    }
  }
}

/** Minimal glob matcher: * within a path segment, ** across segments. */
function globToRegExp(glob) {
  let re = '';

  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];

    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }

  return new RegExp('^' + re + '$');
}

function matchesAny(filename, patterns) {
  return patterns.some((p) => globToRegExp(p).test(filename));
}

const CLOSING_REF =
  /\b(?:fix(?:e[sd])?|clos(?:e[sd])?|resolv(?:e[sd])?)\s+#(\d+)/i;

function findLinkedIssueNumbers(text) {
  const numbers = [];
  let m;

  const re = new RegExp(CLOSING_REF.source, 'gi');

  while ((m = re.exec(text || '')) !== null) {
    const n = parseInt(m[1], 10);

    if (!numbers.includes(n)) {
      numbers.push(n);
    }
  }

  return numbers;
}

const AI_DISCLOSURE =
  /\bai\s*(?:assistance|use|usage|disclosure|tools?)\b[^\n:.-]{0,30}[:\-.]\s*(yes|no|none|n\/a)\b/i;

/* ----------------------------------------------------------------- checks */

function checkLinkedIssue({ pr, config, linkedIssues }) {
  const id = 'linked-issue';
  const label = 'Linked issue';

  if (!config.requireLinkedIssue) {
    return { id, label, ok: true, skipped: true, detail: 'check disabled' };
  }

  const text = `${pr.title || ''}\n${pr.body || ''}`;
  const numbers = findLinkedIssueNumbers(text);

  if (numbers.length === 0) {
    return {
      id,
      label,
      ok: false,
      detail: 'no linked issue found',
      hint: 'Link the issue this PR addresses, e.g. add "Fixes #123" to the description.',
    };
  }

  if (!config.requireAcceptedIssue) {
    return {
      id,
      label,
      ok: true,
      detail: `links ${numbers.map((n) => '#' + n).join(', ')}`,
    };
  }

  const accepted = [];
  const unaccepted = [];

  for (const issue of linkedIssues) {
    const labels = (issue.labels || []).map((l) => String(l).toLowerCase());

    const hit = config.acceptedLabels.some((a) =>
      labels.includes(String(a).toLowerCase())
    );

    (hit ? accepted : unaccepted).push(issue.number);
  }

  if (accepted.length > 0) {
    return {
      id,
      label,
      ok: true,
      detail: `links accepted issue ${accepted.map((n) => '#' + n).join(', ')}`,
    };
  }

  return {
    id,
    label,
    ok: false,
    detail: `linked issue ${unaccepted.map((n) => '#' + n).join(', ')} is not marked accepted`,
    hint: `A maintainer needs to accept the issue first (accepted labels: ${config.acceptedLabels.join(', ')}).`,
  };
}

function checkTests({ files, config }) {
  const id = 'tests';
  const label = 'Tests';

  if (!config.requireTests) {
    return { id, label, ok: true, skipped: true, detail: 'check disabled' };
  }

  const isTest = (f) => matchesAny(f.filename, config.testPatterns);

  const sourceFiles = files.filter(
    (f) => !isTest(f) && matchesAny(f.filename, config.sourcePatterns)
  );

  const testFiles = files.filter(isTest);

  if (sourceFiles.length === 0) {
    return { id, label, ok: true, detail: 'no source files changed' };
  }

  if (testFiles.length > 0) {
    return {
      id,
      label,
      ok: true,
      detail: `${testFiles.length} test file(s) updated`,
    };
  }

  return {
    id,
    label,
    ok: false,
    detail: `${sourceFiles.length} source file(s) changed, no test files updated`,
    hint: 'Add or update tests covering this change, or explain in a comment why none are needed.',
  };
}

function checkAiDisclosure({ pr, config }) {
  const id = 'ai-disclosure';
  const label = 'AI-use disclosure';

  if (!config.requireAiDisclosure) {
    return { id, label, ok: true, skipped: true, detail: 'check disabled' };
  }

  const m = AI_DISCLOSURE.exec(pr.body || '');

  if (m) {
    return {
      id,
      label,
      ok: true,
      detail: `declared: "${m[1].toLowerCase()}"`,
    };
  }

  return {
    id,
    label,
    ok: false,
    detail: 'no AI-use declaration found',
    hint: 'Add a line like "AI assistance: yes" or "AI assistance: no" to the PR description.',
  };
}

function checkScope({ files, config }) {
  const id = 'scope';
  const label = 'Scope';

  if (files.length > config.maxFilesChanged) {
    return {
      id,
      label,
      ok: false,
      detail: `${files.length} files changed (limit: ${config.maxFilesChanged})`,
      hint: 'Large PRs are hard to review. Consider splitting this into smaller, focused PRs.',
    };
  }

  if (config.allowedPaths.length > 0) {
    const offenders = files.filter(
      (f) => !matchesAny(f.filename, config.allowedPaths)
    );

    if (offenders.length > 0) {
      const sample = offenders
        .slice(0, 5)
        .map((f) => `\`${f.filename}\``)
        .join(', ');

      return {
        id,
        label,
        ok: false,
        detail: `${offenders.length} file(s) outside the allowed paths: ${sample}${offenders.length > 5 ? ', ...' : ''}`,
        hint: 'Keep this PR within the agreed scope, or ask a maintainer about widening it.',
      };
    }
  }

  return {
    id,
    label,
    ok: true,
    detail: `${files.length} file(s) changed, within scope`,
  };
}

function runChecks(context) {
  return [
    checkLinkedIssue(context),
    checkTests(context),
    checkAiDisclosure(context),
    checkScope(context),
  ];
}

/* ---------------------------------------------------------------- comment */

function renderComment(results) {
  const lines = results.map((r) => {
    const icon = r.ok ? (r.skipped ? '➖' : '✅') : '❌';

    let line = `- ${icon} **${r.label}** — ${r.detail}`;

    if (!r.ok && r.hint) {
      line += `\n  - 💡 ${r.hint}`;
    }

    return line;
  });

  const failed = results.filter((r) => !r.ok).length;

  const heading =
    failed === 0
      ? 'All contribution checks pass. Nice work!'
      : `${failed} contribution check${failed === 1 ? '' : 's'} need${failed === 1 ? 's' : ''} attention.`;

  return [
    COMMENT_MARKER,
    '## Contribution checklist',
    '',
    heading,
    '',
    ...lines,
    '',
    "_This is a friendly automated checklist based on the repo's contribution rules; maintainers make the final call. The comment updates itself on new commits or when the PR description is edited._",
  ].join('\n');
}

function summarizeResults(results) {
  return {
    passed: results.every((r) => r.ok),
    failed: results.filter((r) => !r.ok).length,
    checks: results.map((r) => ({
      id: r.id,
      ok: r.ok,
      skipped: Boolean(r.skipped),
      detail: r.detail,
    })),
  };
}

function renderJson(results) {
  return JSON.stringify(summarizeResults(results), null, 2);
}

function writeOutputs(results, outputPath) {
  if (!outputPath) return null;

  const summary = summarizeResults(results);
  const passed = summary.passed;

  fs.appendFileSync(
    outputPath,
    `passed=${passed}\nresults-json=${JSON.stringify(summary)}\n`,
    'utf8'
  );

  return summary;
}

/* -------------------------------------------------------------- GitHub API */

async function api(pathname, {
  token,
  apiUrl,
  method = 'GET',
  body,
  fetchImpl,
}) {
  const doFetch = fetchImpl || fetch;

  const res = await doFetch(`${apiUrl}${pathname}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'contrib-gate',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const err = new Error(
      `GitHub API ${method} ${pathname} failed: ${res.status} ${await res.text()}`
    );
    err.status = res.status;
    throw err;
  }

  return res.json();
}

async function fetchPullFiles({
  owner,
  repo,
  prNumber,
  token,
  apiUrl,
  fetchImpl,
}) {
  const files = [];

  for (let page = 1; page <= 3; page++) {
    const batch = await api(
      `/repos/${owner}/${repo}/pulls/${prNumber}/files?per_page=100&page=${page}`,
      { token, apiUrl, fetchImpl }
    );

    files.push(
      ...batch.map((f) => ({
        filename: f.filename,
        status: f.status,
      }))
    );

    if (batch.length < 100) break;
  }

  return files;
}

async function upsertComment({
  owner,
  repo,
  prNumber,
  body,
  token,
  apiUrl,
  fetchImpl,
}) {
  const comments = await api(
    `/repos/${owner}/${repo}/issues/${prNumber}/comments?per_page=100`,
    { token, apiUrl, fetchImpl }
  );

  const existing = comments.find((c) =>
    (c.body || '').includes(COMMENT_MARKER)
  );

  if (existing) {
    await api(`/repos/${owner}/${repo}/issues/comments/${existing.id}`, {
      token,
      apiUrl,
      fetchImpl,
      method: 'PATCH',
      body: { body },
    });

    return { updated: true, url: existing.html_url };
  }

  const created = await api(
    `/repos/${owner}/${repo}/issues/${prNumber}/comments`,
    {
      token,
      apiUrl,
      fetchImpl,
      method: 'POST',
      body: { body },
    }
  );

  return { updated: false, url: created.html_url };
}

/* ------------------------------------------------------------ config & CLI */

function readInput(env, name) {
  const key = 'INPUT_' + name.toUpperCase();

  return env[key] !== undefined
    ? env[key]
    : env[key.replace(/-/g, '_')];
}

const INPUT_CONFIG = [
  ['REQUIRE-LINKED-ISSUE', 'requireLinkedIssue', 'bool'],
  ['REQUIRE-ACCEPTED-ISSUE', 'requireAcceptedIssue', 'bool'],
  ['ACCEPTED-LABELS', 'acceptedLabels', 'list'],
  ['REQUIRE-TESTS', 'requireTests', 'bool'],
  ['SOURCE-PATTERNS', 'sourcePatterns', 'list'],
  ['TEST-PATTERNS', 'testPatterns', 'list'],
  ['REQUIRE-AI-DISCLOSURE', 'requireAiDisclosure', 'bool'],
  ['MAX-FILES-CHANGED', 'maxFilesChanged', 'int'],
  ['ALLOWED-PATHS', 'allowedPaths', 'list'],
  ['COMMENT', 'comment', 'bool'],
  ['FAIL-ON-VIOLATIONS', 'failOnViolations', 'bool'],
];

function loadConfig(env, configFilePath) {
  const configPath = path.resolve(
    configFilePath || path.join(process.cwd(), '.contrib-gate.json')
  );

  let fileConfig = {};

  try {
    fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT' && !configFilePath) {
      // The default config file is optional.
    } else if (err instanceof SyntaxError) {
      throw new Error(`Invalid JSON in ${configPath}: ${err.message}`);
    } else {
      throw new Error(
        `Unable to read config file ${configPath}: ${err.message}`
      );
    }
  }

  if (
    fileConfig === null ||
    typeof fileConfig !== 'object' ||
    Array.isArray(fileConfig)
  ) {
    throw new Error(
      `Invalid config in ${configPath}: expected a JSON object.`
    );
  }

  const knownKeys = new Set(Object.keys(DEFAULTS));
  const config = { ...DEFAULTS };

  for (const key of Object.keys(fileConfig)) {
    if (!knownKeys.has(key)) {
      console.warn(
        `Warning: Unknown key "${key}" in ${configPath}. Ignoring it.`
      );
      continue;
    }

    validateConfigValue(key, fileConfig[key], configPath);
    config[key] = fileConfig[key];
  }

  // Explicit action inputs override JSON configuration.
  // Empty or omitted action inputs preserve values from the JSON config.
  for (const [inputName, configKey, type] of INPUT_CONFIG) {
    const value = readInput(env, inputName);

    if (value === undefined) continue;

    if (type === 'bool') {
      config[configKey] = parseBool(value, config[configKey]);
    } else if (type === 'list') {
      config[configKey] = parseList(value, config[configKey]);
    } else if (type === 'int') {
      config[configKey] = parseIntOpt(value, config[configKey]);
    }
  }

  return config;
}

function parseArgs(argv) {
  const args = { comment: undefined };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];

    if (a === '--comment') {
      args.comment = true;
    } else if (a === '--no-comment') {
      args.comment = false;
    } else if (a === '--fail-on-violations') {
      args.failOnViolations = true;
    } else if (a === '--version') {
      args.version = true;
    } else if (a === '--format') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) {
        throw new Error('--format requires a value (text or json).');
      }
      args.format = argv[++i];
    } else if (a === '--config') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) {
        throw new Error('--config requires a file path.');
      }

      args.config = argv[++i];
    } else if (a.startsWith('--')) {
      args[a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] =
        argv[++i];
    }
  }

  return args;
}

/* ------------------------------------------------------------------- main */

function isReadOnlyTokenError(err) {
  return Boolean(err) && (err.status === 401 || err.status === 403);
}

function apiErrorMessage(err) {
  const text = String((err && err.message) || '');

  const match = /(\{[\s\S]*\})\s*$/.exec(text);
  if (!match) return '';

  try {
    const parsed = JSON.parse(match[1]);
    return parsed && parsed.message ? String(parsed.message) : '';
  } catch (e) {
    return '';
  }
}

function commentWarning(err) {
  const apiMessage = apiErrorMessage(err);

  let detail;
  if (err && err.status) {
    detail = apiMessage
      ? `HTTP ${err.status}: ${apiMessage}`
      : `HTTP ${err.status}`;
  } else {
    detail = String((err && err.message) || err);
  }

  const why = isReadOnlyTokenError(err)
    ? 'this usually means the workflow token is read-only, which is normal for pull requests from forks'
    : 'the checks above are still valid';

  return `could not post the checklist comment (${detail}); ${why}`;
}

/*
 * Post the checklist comment, but never let the comment decide the result.
 * A read-only token (fork pull requests) must not turn a passing check red.
 */
async function postComment({
  owner,
  repo,
  prNumber,
  body,
  token,
  apiUrl,
  fetchImpl,
}) {
  try {
    const outcome = await upsertComment({
      owner,
      repo,
      prNumber,
      body,
      token,
      apiUrl,
      fetchImpl,
    });

    return { ok: true, updated: outcome.updated, url: outcome.url };
  } catch (err) {
    return { ok: false, warning: commentWarning(err) };
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.version) {
    console.log(`contrib-gate ${VERSION}`);
    return;
  }

  const env = process.env;
  const config = loadConfig(env, args.config);

  if (args.comment !== undefined) {
    config.comment = args.comment;
  }

  if (args.failOnViolations) {
    config.failOnViolations = true;
  }

  const apiUrl = env.GITHUB_API_URL || 'https://api.github.com';
  const token =
    args.token || readInput(env, 'GITHUB-TOKEN') || env.GITHUB_TOKEN;

  if (!token) {
    throw new Error('No GitHub token: pass --token or set GITHUB_TOKEN.');
  }

  let owner = args.owner;
  let repo = args.repo;

  if ((!owner || !repo) && env.GITHUB_REPOSITORY) {
    [owner, repo] = env.GITHUB_REPOSITORY.split('/');
  }

  let pr;
  let prNumber = args.pr ? parseInt(args.pr, 10) : undefined;

  if (
    !prNumber &&
    env.GITHUB_EVENT_PATH &&
    fs.existsSync(env.GITHUB_EVENT_PATH)
  ) {
    const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));

    if (event.pull_request) {
      pr = event.pull_request;
      prNumber = pr.number;
    }
  }

  if (!owner || !repo || !prNumber) {
    throw new Error(
      'Missing context: pass --owner, --repo and --pr, or run on a pull_request event.'
    );
  }

  if (!pr) {
    pr = await api(`/repos/${owner}/${repo}/pulls/${prNumber}`, {
      token,
      apiUrl,
    });
  }

  pr = {
    title: pr.title,
    body: pr.body || '',
    number: prNumber,
  };

  const files = await fetchPullFiles({
    owner,
    repo,
    prNumber,
    token,
    apiUrl,
  });

  const linkedIssues = [];

  if (config.requireLinkedIssue && config.requireAcceptedIssue) {
    const numbers = findLinkedIssueNumbers(
      `${pr.title}\n${pr.body}`
    ).slice(0, 3);

    for (const n of numbers) {
      try {
        const issue = await api(`/repos/${owner}/${repo}/issues/${n}`, {
          token,
          apiUrl,
        });

        linkedIssues.push({
          number: n,
          labels: (issue.labels || []).map((l) => l.name || l),
        });
      } catch (err) {
        linkedIssues.push({
          number: n,
          labels: [],
          error: String(err.message || err),
        });
      }
    }
  }

  const results = runChecks({
    pr,
    files,
    config,
    linkedIssues,
  });

  const format = (args.format || 'text').toLowerCase();
  if (format !== 'text' && format !== 'json') {
    throw new Error(`Unknown --format "${args.format}": expected text or json.`);
  }
  const comment = renderComment(results);
  console.log(format === 'json' ? renderJson(results) : comment);

  if (config.comment) {
    const posted = await postComment({
      owner,
      repo,
      prNumber,
      body: comment,
      token,
      apiUrl,
    });

    if (posted.ok) {
      const note = `Comment ${posted.updated ? 'updated' : 'posted'}: ${posted.url}`;
      // Keep stdout machine-readable in JSON mode.
      if (format === 'json') console.error(note);
      else console.log(`\n${note}`);
    } else {
      // The checklist is already in the log above; a comment that could not be
      // posted must not fail the check.
      console.error(`\nWarning: ${posted.warning}.`);
    }
  }

  writeOutputs(results, env.GITHUB_OUTPUT);

  const failed = results.filter((r) => !r.ok).length;

  if (config.failOnViolations && failed > 0) {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`contrib-gate failed: ${err.message || err}`);
    process.exitCode = 1;
  });
}

module.exports = {
  VERSION,
  DEFAULTS,
  COMMENT_MARKER,
  globToRegExp,
  matchesAny,
  findLinkedIssueNumbers,
  runChecks,
  renderComment,
  renderJson,
  summarizeResults,
  apiErrorMessage,
  commentWarning,
  isReadOnlyTokenError,
  postComment,
  writeOutputs,
  loadConfig,
  parseArgs,
};
