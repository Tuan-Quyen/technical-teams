// example/android-platform/: the squad a user copies into an Android service repo next to the plugin.
// Run from the repo root: node --test tests/android-example.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { triggersFrom, validateConfig } from '../plugins/team/tools/team-state.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'example/android-platform');
const read = (p) => fs.readFileSync(path.join(DIR, p), 'utf8').replace(/\r\n/g, '\n');
const body = (s) => s.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/```[\s\S]*?```/g, '');
const h2 = (s) => [...body(s).matchAll(/^## (.+)$/gm)].map((m) => m[1]);
const field = (s, k) => (s.match(/^---\n([\s\S]*?)\n---\n/)[1].match(new RegExp(`^${k}: (.+)$`, 'm'))?.[1] ?? '').trim();
const config = JSON.parse(read('team.json'));

const AGENTS = ['android-binder', 'android-native', 'android-platform'];

test('team.json is a valid project config that only adds security', () => {
  assert.deepEqual(validateConfig(config), []);
  assert.deepEqual(Object.keys(config.gates), ['paths']);
  assert.deepEqual(Object.keys(config.gates.paths), ['security']);
});

test('sample paths call exactly the expected gates', () => {
  const SEC = ['code-reviewer', 'security'];
  const table = [
    ['sepolicy/private/mdm_app.te', SEC],
    ['sepolicy/private/service_contexts', SEC],
    ['app/src/main/aidl/com/example/mdm/IPolicy.aidl', SEC],
    ['app/src/main/jni/policy_jni.cpp', SEC],
    ['native/hash.cpp', SEC],
    ['app/src/main/java/com/example/mdm/PolicyService.kt', SEC],
    ['app/src/main/java/com/example/mdm/BootReceiver.kt', SEC],
    ['app/src/main/java/com/example/mdm/PolicyProvider.kt', SEC],
    ['app/src/main/AndroidManifest.xml', SEC],
    ['Android.bp', SEC],
    ['services/mdm/Android.bp', SEC],
    ['init/mdmd.rc', SEC],
    ['permissions/privapp-permissions-com.example.mdm.xml', SEC],
    ['app/src/main/java/com/example/mdm/ui/MainActivity.kt', ['code-reviewer']],
  ];
  for (const [file, gates] of table) assert.deepEqual(triggersFrom([file], config).gates, gates, file);
});

test('without team.json a policy change gets only code-reviewer: why the file exists', () => {
  assert.deepEqual(triggersFrom(['sepolicy/private/mdm_app.te']).gates, ['code-reviewer']);
});

test('agents: consult-only, agent skeleton, own name and skill', () => {
  assert.deepEqual(fs.readdirSync(path.join(DIR, 'agents')).sort(), AGENTS.map((a) => `${a}.md`));
  const plugin = fs.readdirSync(path.join(ROOT, 'plugins/team/agents')).map((f) => f.slice(0, -3));
  for (const a of AGENTS) {
    const s = read(`agents/${a}.md`);
    assert.equal(field(s, 'name'), a, `${a}: name equals filename`);
    assert.ok(!plugin.includes(a), `${a}: collides with a plugin agent`);
    assert.match(field(s, 'description'), /Consult only: advises, never writes code/, `${a}: description`);
    const denied = field(s, 'disallowedTools').split(',').map((t) => t.trim());
    for (const t of ['Write', 'Edit', 'NotebookEdit']) assert.ok(denied.includes(t), `${a}: disallows ${t}`);
    assert.equal(body(s).match(/^# .+$/gm).length, 1, `${a}: one H1`);
    assert.match(body(s), /^# .+\n\n\*\*.+/m, `${a}: bold mission line`);
    assert.deepEqual(h2(s), ['Inputs', 'Before you start', 'Work', 'Done when', 'Stop and report', 'Writes', 'Never'], `${a}: sections`);
    assert.match(s, /\n### Handoff\n- Status: /, `${a}: Handoff block`);
    for (const skill of JSON.parse(field(s, 'skills'))) assert.ok(fs.existsSync(path.join(DIR, 'skills', skill, 'SKILL.md')), `${a}: skill ${skill}`);
  }
});

test('skills: method skeleton, name equals folder', () => {
  assert.deepEqual(fs.readdirSync(path.join(DIR, 'skills')).sort(), AGENTS);
  for (const k of AGENTS) {
    const s = read(`skills/${k}/SKILL.md`);
    assert.equal(field(s, 'name'), k);
    assert.ok(field(s, 'description'), `${k}: description`);
    assert.deepEqual(h2(s), ['When to load', 'Principles', 'Method', 'Done when', 'References'], `${k}: sections`);
    const items = body(s).split('\n## Principles\n')[1].split('\n## Method\n')[0].split(/^### /m).slice(1);
    assert.ok(items.length >= 3, `${k}: principles`);
    for (const p of items) {
      assert.match(p, /^\d\. .+\n\n\*\*.+\*\*\n/, `${k}: "${p.split('\n')[0]}" opens with a bold rule`);
      assert.match(p, /\nTest: .+/, `${k}: "${p.split('\n')[0]}" ends with a Test line`);
    }
  }
});

test('README: the optional qa snippet is a valid config', () => {
  const blocks = [...read('README.md').matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
  assert.equal(blocks.length, 1);
  assert.deepEqual(validateConfig(blocks[0]), []);
  const qa = config.gates.paths.security.filter((p) => !p.endsWith('.kt') && p !== '**/Android.bp');
  assert.deepEqual(blocks[0].gates.paths, { qa });
});
