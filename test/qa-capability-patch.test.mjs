import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { AndroidAdapter } from '../src/adapters/android.ts';
import { safeOutputPath } from '../src/explore/export.ts';
import { validateOutputRoot } from '../src/output-root.ts';
import { loadScenarioFromPath, parseScenario, validateScenario } from '../src/replay/loader.ts';
import { runScenario } from '../src/replay/runner.ts';

// Isolated contract tests with deterministic doubles. NOT Explore, export,
// device, UI, or visual evidence for the application.
async function tempFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-qa-capability-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function directoryLink(target, link) {
  // Windows junction: directory reparse point, no administrator required.
  try { await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (process.platform !== 'win32' || error?.code !== 'EEXIST') throw error; }
}

test('explicit export root accepts absolute existing directory and confines output', async t => {
  const root = await tempFixture(t);
  const allowed = join(root, 'allowed'); await mkdir(allowed);
  const workspace = join(root, 'workspace'); await mkdir(workspace);
  const output = await safeOutputPath({ exportRoot: allowed, workspaceRoot: workspace, outputPath: 'nested/scenario.json' });
  assert.equal(output.actual, resolve(allowed, 'nested/scenario.json'));
  await mkdir(join(allowed, 'nested'), { recursive: true });
  await writeFile(output.actual, '{}\n');
  assert.deepEqual(JSON.parse(await readFile(output.actual, 'utf8')), {});
});

test('explicit export root rejects relative, missing, file, and traversal paths', async t => {
  const root = await tempFixture(t);
  const file = join(root, 'file'); await writeFile(file, 'x');
  await assert.rejects(validateOutputRoot('relative'), /absolute/);
  await assert.rejects(validateOutputRoot(join(root, 'missing')), /exist|directory/i);
  await assert.rejects(validateOutputRoot(file), /directory/i);
  const allowed = join(root, 'allowed'); await mkdir(allowed);
  await assert.rejects(safeOutputPath({ exportRoot: allowed, outputPath: '../escape.json' }), /escape|outside|confined|root/i);
});

test('explicit export root rejects symlink/junction escape in root and parent', async t => {
  const root = await tempFixture(t);
  const allowed = join(root, 'allowed'); await mkdir(allowed);
  const outside = join(root, 'outside'); await mkdir(outside);
  const linkedRoot = join(root, 'linked-root'); await directoryLink(outside, linkedRoot);
  await assert.rejects(validateOutputRoot(linkedRoot), /symbolic|symlink|link/i);
  const linkedParent = join(allowed, 'linked-parent'); await directoryLink(outside, linkedParent);
  await assert.rejects(safeOutputPath({ exportRoot: allowed, outputPath: 'linked-parent/escape.json' }), /symbolic|symlink|link|escape|outside/i);
});

test('legacy default remains workspace/temp confined and denies unrelated roots', async t => {
  const root = await tempFixture(t);
  const workspace = join(root, 'workspace'); await mkdir(workspace);
  const temp = join(root, 'temp'); await mkdir(temp);
  const denied = join(root, 'denied'); await mkdir(denied);
  const legacyOptions = { workspaceRoot: workspace, tempRoot: temp, outputPath: join(workspace, 'legacy.json') };
  if (process.platform === 'win32') {
    // Legacy projection is POSIX-only by design; preserve that behavior.
    await assert.rejects(safeOutputPath(legacyOptions), /POSIX/);
  } else {
    const legacy = await safeOutputPath(legacyOptions);
    assert.equal(legacy.actual, join(workspace, 'legacy.json'));
    assert.equal(legacy.projected, '$WORKSPACE/legacy.json');
  }
  await assert.rejects(safeOutputPath({ workspaceRoot: workspace, tempRoot: temp, outputPath: join(denied, 'denied.json') }), /workspace|temporary/i);
});

test('Android component plus extra launches by argument vector, never monkey', async () => {
  const calls = [];
  const backend = {
    toolchain: { shell: async (device, args) => { calls.push({ device, args }); return { exitCode: 0 }; } },
    launchApp: async () => { throw new Error('monkey fallback must not run'); },
    dispose: async () => {},
  };
  const adapter = new AndroidAdapter(backend);
  await adapter.start('owner', { deviceId: 'test-device', packageName: 'com.example.app', component: 'com.example.app/.MainActivity', extras: { 'com.example.app.extra.FIXTURE': 'content' } });
  assert.deepEqual(calls[0], { device: 'test-device', args: ['am', 'start', '-W', '-n', 'com.example.app/.MainActivity', '--es', 'com.example.app.extra.FIXTURE', 'content'] });
  const receipt = await adapter.act('owner', { kind: 'android_intent', component: 'com.example.app/.MainActivity', extras: { 'com.example.app.extra.FIXTURE': 'error' } });
  assert.equal(receipt.dispatched, true);
  assert.deepEqual(calls[1].args, ['am', 'start', '-W', '-n', 'com.example.app/.MainActivity', '--es', 'com.example.app.extra.FIXTURE', 'error']);
  await adapter.dispose();
});

function scenario(fixture, legacy = false) {
  return {
    ...(legacy ? {} : { schemaVersion: 1 }),
    meta: { name: 'contract-test-' + fixture, description: 'Deterministic contract fixture, not application evidence.', driver: 'android', createdAt: '2026-01-01T00:00:00.000Z', settle: { budgetMs: 500, quietMs: 10, postChangeQuietMs: 10, intervalMs: 1, adaptiveBudgetMs: 0 } },
    target: { launch: 'com.example.app', ...(legacy ? {} : { component: 'com.example.app/.MainActivity', extras: { 'com.example.app.extra.FIXTURE': fixture } }) },
    steps: [{ index: 1, intent: 'Apply deterministic fixture ' + fixture, action: legacy ? { kind: 'navigate', url: 'fixture:' + fixture } : { kind: 'android_intent', component: 'com.example.app/.MainActivity', extras: { 'com.example.app.extra.FIXTURE': fixture } }, assert: { kind: 'node-present', expected: { role: 'text', name: 'fixture:' + fixture } } }],
    assertions: [{ kind: 'node-present', expected: { role: 'text', name: 'fixture:' + fixture } }],
  };
}
function fakeAndroidDriver() {
  let fixture = 'initial';
  return {
    starts: [], actions: [], kind: 'android',
    async start(_owner, options) { this.starts.push(options); fixture = options.extras?.['com.example.app.extra.FIXTURE'] ?? 'initial'; return { page: { url: 'com.example.app', title: 'fixture' }, headless: false }; },
    async observe() { return { page: { url: 'fixture:' + fixture, title: 'fixture:' + fixture }, truncated: false, nodes: [{ ref: 'n1', role: 'text', name: 'fixture:' + fixture, tag: 'TextView', interactive: false, editable: false, disabled: false }] }; },
    async act(_owner, action) { this.actions.push(action); fixture = action.kind === 'android_intent' ? action.extras['com.example.app.extra.FIXTURE'] : action.url.slice('fixture:'.length); return { status: 'unknown', dispatched: true }; },
    async evidence() { return { console: [], network: [], bounded: true }; },
    async stop() { return { stopped: true, reason: 'test complete' }; },
    async dispose() {},
  };
}

test('old-schema scenario loads and Replays through the same runner', async () => {
  const loaded = parseScenario(JSON.stringify(scenario('legacy', true)), 'legacy-test');
  assert.equal(loaded.schemaVersion, undefined);
  const report = await runScenario(loaded, fakeAndroidDriver());
  assert.equal(report.status, 'pass', JSON.stringify(report.failure));
});

for (const fixture of ['content', 'empty', 'error', 'permission', 'delay', 'capability']) {
  test('schemaVersion 1 Replay dispatches and settles fixture ' + fixture, async () => {
    const validated = validateScenario(scenario(fixture));
    assert.equal(validated.schemaVersion, 1);
    const driver = fakeAndroidDriver();
    const report = await runScenario(validated, driver);
    assert.equal(report.status, 'pass', JSON.stringify(report.failure));
    assert.deepEqual(driver.starts[0].component, 'com.example.app/.MainActivity');
    assert.deepEqual(driver.starts[0].extras, { 'com.example.app.extra.FIXTURE': fixture });
    assert.equal(driver.actions[0].kind, 'android_intent');
    assert.equal(driver.actions[0].component, 'com.example.app/.MainActivity');
    assert.equal(driver.actions[0].extras['com.example.app.extra.FIXTURE'], fixture);
    assert.equal(report.assertions[0].passed, true);
  });
}

test('schemaVersion 1 file loads unedited and future versions are rejected', async t => {
  const root = await tempFixture(t);
  const path = join(root, 'scenario.json');
  const value = scenario('content');
  const text = JSON.stringify(value, null, 2) + '\n';
  await writeFile(path, text);
  assert.equal(await readFile(path, 'utf8'), text);
  assert.equal(loadScenarioFromPath(path).schemaVersion, 1);
  assert.throws(() => parseScenario(JSON.stringify({ ...value, schemaVersion: 2 }), 'future-test'), /version|schema/i);
});

test('Android fixture extra keys remain exact operational Replay selectors', async () => {
  const { projectAndroidIntentForReplay } = await import('../src/android-intent.ts');
  const intent = {
    component: 'com.example.app/.MainActivity',
    extras: { 'com.example.app.extra.FIXTURE': 'empty' },
  };
  assert.deepEqual(projectAndroidIntentForReplay(intent), intent);
  assert.throws(() => projectAndroidIntentForReplay({
    component: 'com.example.app/.MainActivity',
    extras: { 'com.example.app.extra.FIXTURE': 'Bearer fixture-secret-value' },
  }), /not safe/);
  assert.throws(() => projectAndroidIntentForReplay({
    component: 'com.example.app/.MainActivity',
    extras: { 'com.example.app.extra.password': 'fixture' },
  }), /not safe/);
});

test('Explore records and exports an Android fixture intent without redaction exclusion', async t => {
  const { QaTrajectoryRecorder } = await import('../src/explore/recorder.ts');
  const { exportRecordedScenario } = await import('../src/explore/export.ts');
  const root = await tempFixture(t);
  const recorder = new QaTrajectoryRecorder();
  const owner = 'android-fixture-recorder';
  const options = {
    deviceId: 'test-device',
    packageName: 'com.example.app',
    component: 'com.example.app/.MainActivity',
    extras: { 'com.example.app.extra.FIXTURE': 'empty' },
  };
  recorder.start(owner, 'android', options, { page: { url: 'com.example.app', title: 'com.example.app' }, headless: false });
  const node = (name) => ({
    ref: 'ref-' + name, role: 'TextView', name, tag: '', interactive: false,
    editable: false, disabled: false, value: name,
  });
  recorder.observation(owner, {
    page: { url: 'com.example.app', title: 'com.example.app' },
    nodes: [node('Fixture title')], truncated: false,
  });
  const actionId = recorder.action(owner, {
    kind: 'android_intent',
    component: options.component,
    extras: options.extras,
  });
  assert.equal(actionId, 'action-1');
  recorder.receipt(owner, actionId, { status: 'unknown', dispatched: true, reason: 'Android am start returned; the next observation decides the business outcome.' });
  recorder.observation(owner, {
    page: { url: 'com.example.app', title: 'com.example.app' },
    nodes: [node('Fixture title'), node('No items')], truncated: false,
  });
  recorder.settle(owner, { actionId, observationId: 'observation-2', stable: true, passes: 2, budgetMs: 6000 });
  const snapshot = recorder.snapshot(owner);
  assert.equal(snapshot.launch, 'com.example.app');
  assert.deepEqual(snapshot.androidIntent, { component: options.component, extras: options.extras });
  assert.deepEqual(snapshot.recordingIssues, []);
  assert.equal(snapshot.actions[0].payloadRedacted, false);
  assert.equal(snapshot.actions[0].recordingIssue, null);
  const result = await exportRecordedScenario(recorder, owner, { outputPath: join(root, 'scenario.json'), exportRoot: root });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.excludedActions, []);
    assert.equal(result.scenario.target.component, options.component);
    assert.deepEqual(result.scenario.target.extras, options.extras);
    assert.equal(result.scenario.steps[0].action.kind, 'android_intent');
  }
});
