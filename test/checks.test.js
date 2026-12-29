
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  VERSION,
  DEFAULTS,
  COMMENT_MARKER,
  globToRegExp,
  matchesAny,
  findLinkedIssueNumbers,
  runChecks,
  renderComment,
  renderJson,
  apiErrorMessage,
  commentWarning,
  isReadOnlyTokenError,
  postComment,
  writeOutputs,
  loadConfig,
  parseArgs,
} = require('../index.js');

const cfg = (overrides = {}) => ({ ...DEFAULTS, ...overrides });

test('globToRegExp: * stays inside a path segment', () => {
  assert.ok(globToRegExp('src/*.js').test('src/index.js'));
  assert.ok(!globToRegExp('src/*.js').test('src/lib/index.js'));
});

test('globToRegExp: ** crosses segments, **/ also matches zero dirs', () => {
  assert.ok(globToRegExp('src/**').test('src/a/b/c.js'));
  assert.ok(globToRegExp('**/*.test.*').test('test/x.test.js'));
  assert.ok(globToRegExp('**/*.test.*').test('x.test.js'));
  assert.ok(!globToRegExp('src/**').test('lib/a.js'));
});

test('matchesAny', () => {
  assert.ok(matchesAny('tests/unit/x_test.go', ['tests/**', '**/*_test.go']));
  assert.ok(!matchesAny('main.go', ['tests/**']));
});

test('findLinkedIssueNumbers finds closing refs, dedupes, ignores plain refs', () => {
  assert.deepEqual(
    findLinkedIssueNumbers('Fixes #12 and closes #7. Also see #99. fixed #12'),
    [12, 7]
  );
  assert.deepEqual(findLinkedIssueNumbers('no refs here'), []);
});

test('linked issue: missing link fails', () => {
  const [r] = runChecks({
    pr: { title: 'x', body: 'no link' },
    files: [],
    config: cfg(),
    linkedIssues: [],
  });
  assert.equal(r.ok, false);
});

test('linked issue: closing ref passes without acceptance requirement', () => {
  const [r] = runChecks({
    pr: { title: 'x', body: 'Fixes #3' },
    files: [],
    config: cfg(),
    linkedIssues: [],
  });
  assert.equal(r.ok, true);
});

test('linked issue: acceptance requirement checks labels', () => {
  const config = cfg({ requireAcceptedIssue: true });

  const okRun = runChecks({
    pr: { title: 'x', body: 'Fixes #3' },
    files: [],
    config,
    linkedIssues: [{ number: 3, labels: ['accepted'] }],
  });
  assert.equal(okRun[0].ok, true);

  const badRun = runChecks({
    pr: { title: 'x', body: 'Fixes #3' },
    files: [],
    config,
    linkedIssues: [{ number: 3, labels: ['needs-triage'] }],
  });
  assert.equal(badRun[0].ok, false);
});

test('tests: source change without tests fails; with tests passes', () => {
  const config = cfg();
  const base = {
    pr: { title: 'x', body: 'Fixes #1' },
    config,
    linkedIssues: [],
  };

  const noTests = runChecks({
    ...base,
    files: [{ filename: 'src/a.js' }],
  });
  assert.equal(noTests[1].ok, false);

  const withTests = runChecks({
    ...base,
    files: [{ filename: 'src/a.js' }, { filename: 'test/a.test.js' }],
  });
  assert.equal(withTests[1].ok, true);

  const docsOnly = runChecks({
    ...base,
    files: [{ filename: 'README.md' }],
  });
  assert.equal(docsOnly[1].ok, true);
});

test('AI disclosure: declared yes/no passes, missing or blank fails', () => {
  const config = cfg();
  const base = { files: [], config, linkedIssues: [] };

  const yes = runChecks({
    ...base,
    pr: { title: 'x', body: 'Fixes #1\nAI assistance: yes' },
  });
  assert.equal(yes[2].ok, true);

  const no = runChecks({
    ...base,
    pr: { title: 'x', body: 'Fixes #1\nAI use: none' },
  });
  assert.equal(no[2].ok, true);

  const blank = runChecks({
    ...base,
    pr: { title: 'x', body: 'Fixes #1\nAI assistance: ' },
  });
  assert.equal(blank[2].ok, false);

  const missing = runChecks({
    ...base,
    pr: { title: 'x', body: 'Fixes #1' },
  });
  assert.equal(missing[2].ok, false);
});

test('scope: too many files fails; allowed paths enforced', () => {
  const many = Array.from({ length: 51 }, (_, i) => ({
    filename: `docs/f${i}.md`,
  }));

  const r1 = runChecks({
    pr: { title: 'x', body: 'Fixes #1\nAI assistance: no' },
    files: many,
    config: cfg(),
    linkedIssues: [],
  });
  assert.equal(r1[3].ok, false);

  const config = cfg({ allowedPaths: ['docs/**'] });

  const r2 = runChecks({
    pr: { title: 'x', body: 'Fixes #1\nAI assistance: no' },
    files: [{ filename: 'docs/a.md' }, { filename: 'src/b.js' }],
    config,
    linkedIssues: [],
  });
  assert.equal(r2[3].ok, false);

  const r3 = runChecks({
    pr: { title: 'x', body: 'Fixes #1\nAI assistance: no' },
    files: [{ filename: 'docs/a.md' }],
    config,
    linkedIssues: [],
  });
  assert.equal(r3[3].ok, true);
});

test('disabled checks are skipped, not failed', () => {
  const config = cfg({
    requireLinkedIssue: false,
    requireTests: false,
    requireAiDisclosure: false,
  });

  const results = runChecks({
    pr: { title: 'x', body: '' },
    files: [{ filename: 'src/a.js' }],
    config,
    linkedIssues: [],
  });

  assert.ok(results.every((r) => r.ok));
  assert.ok(results.slice(0, 3).every((r) => r.skipped));
});

test('renderComment includes marker, statuses and hints', () => {
  const results = runChecks({
    pr: { title: 'x', body: '' },
    files: [{ filename: 'src/a.js' }],
    config: cfg(),
    linkedIssues: [],
  });

  const comment = renderComment(results);
  assert.ok(comment.includes(COMMENT_MARKER));
  assert.ok(comment.includes('❌'));
  assert.ok(comment.includes('💡'));

  const passing = renderComment(runChecks({
    pr: { title: 'x', body: 'Fixes #1\nAI assistance: no' },
    files: [],
    config: cfg(),
    linkedIssues: [],
  }));

  assert.ok(passing.includes('All contribution checks pass'));
});

test('loadConfig reads action inputs and applies defaults', () => {
  const config = loadConfig({
    'INPUT_REQUIRE-TESTS': 'false',
    'INPUT_MAX-FILES-CHANGED': '10',
  });

  assert.equal(config.requireTests, false);
  assert.equal(config.maxFilesChanged, 10);
  assert.equal(config.requireLinkedIssue, true);
  assert.deepEqual(config.testPatterns, DEFAULTS.testPatterns);
});

test('loadConfig ignores a missing default config file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrib-gate-config-'));
  const originalCwd = process.cwd();

  try {
    process.chdir(dir);

    const config = loadConfig({});

    assert.deepEqual(config, DEFAULTS);
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadConfig reads values from a JSON config file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrib-gate-config-'));
  const configPath = path.join(dir, '.contrib-gate.json');

  try {
    fs.writeFileSync(configPath, JSON.stringify({
      requireTests: false,
      maxFilesChanged: 20,
      allowedPaths: ['src/**'],
    }));

    const config = loadConfig({}, configPath);

    assert.equal(config.requireTests, false);
    assert.equal(config.maxFilesChanged, 20);
    assert.deepEqual(config.allowedPaths, ['src/**']);
    assert.equal(config.requireLinkedIssue, DEFAULTS.requireLinkedIssue);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('explicit action inputs override JSON config values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrib-gate-config-'));
  const configPath = path.join(dir, '.contrib-gate.json');

  try {
    fs.writeFileSync(configPath, JSON.stringify({
      requireTests: true,
      maxFilesChanged: 20,
    }));

    const config = loadConfig({
      'INPUT_REQUIRE-TESTS': 'false',
      'INPUT_MAX-FILES-CHANGED': '10',
    }, configPath);

    assert.equal(config.requireTests, false);
    assert.equal(config.maxFilesChanged, 10);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('omitted action inputs do not override JSON config', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrib-gate-config-'));
  const configPath = path.join(dir, '.contrib-gate.json');

  try {
    fs.writeFileSync(configPath, JSON.stringify({
      requireTests: false,
      maxFilesChanged: 20,
    }));

    const config = loadConfig({}, configPath);

    assert.equal(config.requireTests, false);
    assert.equal(config.maxFilesChanged, 20);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('explicit action inputs matching defaults override JSON config', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrib-gate-config-'));
  const configPath = path.join(dir, '.contrib-gate.json');

  try {
    fs.writeFileSync(configPath, JSON.stringify({
      requireTests: false,
      maxFilesChanged: 20,
    }));

    const config = loadConfig({
      'INPUT_REQUIRE-TESTS': 'true',
      'INPUT_MAX-FILES-CHANGED': '50',
    }, configPath);

    assert.equal(config.requireTests, true);
    assert.equal(config.maxFilesChanged, 50);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadConfig rejects invalid JSON value types', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrib-gate-config-'));
  const configPath = path.join(dir, '.contrib-gate.json');

  try {
    fs.writeFileSync(configPath, JSON.stringify({
      requireTests: 'yes',
    }));

    assert.throws(
      () => loadConfig({}, configPath),
      /expected a boolean/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadConfig rejects non-object JSON roots', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrib-gate-config-'));
  const configPath = path.join(dir, '.contrib-gate.json');

  try {
    for (const invalidConfig of ['null', '[]']) {
      fs.writeFileSync(configPath, invalidConfig);

      assert.throws(
        () => loadConfig({}, configPath),
        /expected a JSON object/
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadConfig reports a missing explicitly supplied config file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrib-gate-config-'));
  const configPath = path.join(dir, 'missing.json');

  try {
    assert.throws(
      () => loadConfig({}, configPath),
      /Unable to read config file/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadConfig warns about unknown JSON keys without failing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrib-gate-config-'));
  const configPath = path.join(dir, '.contrib-gate.json');
  const originalWarn = console.warn;
  const warnings = [];

  try {
    fs.writeFileSync(configPath, JSON.stringify({
      requireTests: false,
      requireTest: true,
    }));

    console.warn = (message) => warnings.push(message);

    const config = loadConfig({}, configPath);

    assert.equal(config.requireTests, false);
    assert.equal(Object.hasOwn(config, 'requireTest'), false);
    assert.ok(warnings.some((message) => message.includes('requireTest')));
  } finally {
    console.warn = originalWarn;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseArgs recognizes --version and CLI prints version and exits 0', () => {
  assert.equal(parseArgs(['--version']).version, true);
  assert.equal(parseArgs([]).version, undefined);

  const out = execFileSync(
    process.execPath,
    [path.join(__dirname, '..', 'index.js'), '--version'],
    { encoding: 'utf8' }
  );

  assert.equal(out.trim(), `contrib-gate ${VERSION}`);
});

test('parseArgs recognizes --config and requires its path', () => {
  assert.equal(
    parseArgs(['--config', 'custom-config.json']).config,
    'custom-config.json'
  );

  assert.throws(
    () => parseArgs(['--config']),
    /--config requires a file path/
  );

  assert.throws(
    () => parseArgs(['--config', '--version']),
    /--config requires a file path/
  );
});

test('--format json prints machine-readable check results', () => {
  assert.equal(parseArgs(['--format', 'json']).format, 'json');
  assert.throws(() => parseArgs(['--format']), /--format requires a value/);
  const results = runChecks({
    pr: { title: 'x', body: 'Fixes #3\nAI assistance: yes' },
    files: [{ filename: 'README.md' }],
    config: cfg(),
    linkedIssues: [],
  });
  const parsed = JSON.parse(renderJson(results));
  assert.equal(parsed.passed, true);
  assert.equal(parsed.failed, 0);
  assert.deepEqual(parsed.checks.map((c) => c.id),
    ['linked-issue', 'tests', 'ai-disclosure', 'scope']);
  assert.ok(parsed.checks.every((c) => typeof c.ok === 'boolean' && c.detail));
});

test('writeOutputs writes passed and compact results-json to GITHUB_OUTPUT and skips when unset', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contrib-gate-out-'));

  try {
    const outFile = path.join(dir, 'github_output');
    const results = runChecks({
      pr: { title: 'fix: sample', body: 'Fixes #1\nAI assistance: no' },
      files: [],
      config: cfg(),
      linkedIssues: [],
    });

    assert.equal(writeOutputs(results, ''), null);
    assert.equal(fs.existsSync(outFile), false);

    writeOutputs(results, outFile);
    const lines = fs.readFileSync(outFile, 'utf8').trim().split('\n');

    assert.equal(lines.length, 2);
    assert.equal(lines[0], 'passed=true');
    assert.ok(lines[1].startsWith('results-json='));

    const parsed = JSON.parse(lines[1].slice('results-json='.length));
    assert.equal(parsed.passed, true);
    assert.equal(parsed.failed, 0);
    assert.equal(parsed.checks.length, 4);

    const outFail = path.join(dir, 'github_output_fail');
    const failResults = runChecks({
      pr: { title: 'wip', body: '' },
      files: [{ filename: 'src/a.js' }],
      config: cfg(),
      linkedIssues: [],
    });

    writeOutputs(failResults, outFail);
    const failLines = fs.readFileSync(outFail, 'utf8').trim().split('\n');

    assert.equal(failLines[0], 'passed=false');

    const failParsed = JSON.parse(
      failLines[1].slice('results-json='.length)
    );

    assert.equal(failParsed.passed, false);
    assert.equal(failParsed.failed, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('source patterns cover a root-level entry point', () => {
  assert.ok(matchesAny('index.js', DEFAULTS.sourcePatterns));
  assert.ok(matchesAny('main.go', DEFAULTS.sourcePatterns));
  assert.ok(matchesAny('src/a.js', DEFAULTS.sourcePatterns));
  assert.ok(!matchesAny('docs/guide.js', DEFAULTS.sourcePatterns));
  assert.ok(!matchesAny('README.md', DEFAULTS.sourcePatterns));
});

test('tests check fails when a root-level entry point changes without tests', () => {
  const results = runChecks({
    pr: { title: 'x', body: 'Fixes #1\nAI assistance: no' },
    files: [{ filename: 'index.js' }],
    config: cfg(),
    linkedIssues: [],
  });

  const tests = results.find((r) => r.id === 'tests');
  assert.equal(tests.ok, false);
  assert.match(tests.detail, /1 source file\(s\) changed, no test files updated/);

  const withTest = runChecks({
    pr: { title: 'x', body: 'Fixes #1\nAI assistance: no' },
    files: [{ filename: 'index.js' }, { filename: 'test/checks.test.js' }],
    config: cfg(),
    linkedIssues: [],
  });

  assert.equal(withTest.find((r) => r.id === 'tests').ok, true);
});

test('postComment reports a read-only token as a warning instead of throwing', async () => {
  const forbidden = {
    ok: false,
    status: 403,
    text: async () =>
      '{"message":"Resource not accessible by integration","status":"403"}',
  };

  const result = await postComment({
    owner: 'o',
    repo: 'r',
    prNumber: 1,
    body: 'body',
    token: 't',
    apiUrl: 'https://api.example',
    fetchImpl: async () => forbidden,
  });

  assert.equal(result.ok, false);
  assert.equal(result.url, undefined);
  assert.match(result.warning, /HTTP 403/);
  assert.match(result.warning, /read-only/);
});

test('postComment posts when the token can write', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(`${init.method || 'GET'} ${url}`);

    if (url.endsWith('/comments?per_page=100')) {
      return { ok: true, status: 200, json: async () => [] };
    }

    return {
      ok: true,
      status: 201,
      json: async () => ({ id: 1, html_url: 'https://example/comment/1' }),
    };
  };

  const result = await postComment({
    owner: 'o',
    repo: 'r',
    prNumber: 7,
    body: 'body',
    token: 't',
    apiUrl: 'https://api.example',
    fetchImpl,
  });

  assert.equal(result.ok, true);
  assert.equal(result.updated, false);
  assert.equal(result.url, 'https://example/comment/1');
  assert.deepEqual(calls, [
    'GET https://api.example/repos/o/r/issues/7/comments?per_page=100',
    'POST https://api.example/repos/o/r/issues/7/comments',
  ]);
});

test('commentWarning distinguishes a read-only token from other failures', () => {
  const forbidden = Object.assign(new Error('boom'), { status: 403 });
  const server = Object.assign(new Error('boom'), { status: 500 });

  assert.equal(isReadOnlyTokenError(forbidden), true);
  assert.equal(isReadOnlyTokenError(server), false);
  assert.match(commentWarning(forbidden), /read-only/);
  assert.match(commentWarning(server), /checks above are still valid/);
  assert.match(commentWarning(new Error('network down')), /network down/);
});

test('the warning includes the API message when there is one', () => {
  const err = Object.assign(
    new Error(
      'GitHub API POST /repos/o/r/issues/1/comments failed: 403 {"message":"Resource not accessible by integration","status":"403"}'
    ),
    { status: 403 }
  );

  assert.equal(apiErrorMessage(err), 'Resource not accessible by integration');
  assert.match(commentWarning(err), /HTTP 403: Resource not accessible by integration/);
  assert.equal(apiErrorMessage(new Error('network down')), '');
});
