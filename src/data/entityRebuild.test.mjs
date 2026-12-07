// src/data/entityRebuild.test.mjs — a layer that rebuilds its entities must clear them before suspendEvents (critic 2026-12-07).
// Cesium's EntityCollection.add() cancels a pending removal of the same id instead of queueing an add, so a suspended
// removeAll() and re-add of the same ids raises no change at all: the visualizers keep drawing the removed entities. With the
// time bar stepped back, the fire rows and legend changed while the dots stayed those of Live.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Cesium from 'cesium';

const SRC = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// what a visualizer holds: the entities it was told were added and not since removed
function drawn(es) {
  const held = new Map();
  es.collectionChanged.addEventListener((_c, added, removed) => {
    for (const e of removed) held.delete(e.id);
    for (const e of added) held.set(e.id, e);
  });
  return held;
}
const fill = (es, tag) => ['a', 'b'].forEach((id) => es.add({ id, name: tag }));

test('a remove-and-re-add under suspendEvents is never announced; clearing first is', () => {
  const es = new Cesium.EntityCollection();
  const held = drawn(es);
  fill(es, 'live');
  assert.deepEqual([...held.values()].map((e) => e.name), ['live', 'live']);
  // the old order: the collection holds the new entities, the visualizer still the old ones (this is Cesium, pinned)
  es.suspendEvents(); es.removeAll(); fill(es, 'past'); es.resumeEvents();
  assert.deepEqual(es.values.map((e) => e.name), ['past', 'past']);
  assert.deepEqual([...held.values()].map((e) => e.name), ['live', 'live'], 'old graphics kept');
  // the order every layer now uses
  es.removeAll(); es.suspendEvents(); fill(es, 'past again'); es.resumeEvents();
  assert.deepEqual([...held.values()].map((e) => e.name), ['past again', 'past again']);
  assert.ok([...held.values()].every((e) => es.getById(e.id) === e), 'the visualizer holds exactly what the collection holds');
});

/** `file:line` of each entity-collection removeAll() between a suspendEvents() and its resumeEvents() on the same receiver. A clear
 * inside a called function (biotime's fill, before the fix) is not seen here. */
function suspendedClears(text, file) {
  const out = [];
  const lines = text.split('\n');
  const open = new Map(); // receiver -> line of its suspendEvents()
  lines.forEach((l, i) => {
    for (const m of l.matchAll(/([\w$.?]+)\.(suspendEvents|resumeEvents|removeAll)\(\)/g)) {
      const recv = m[1].replace(/\?$/, '');
      if (m[2] === 'suspendEvents') open.set(recv, i);
      else if (m[2] === 'resumeEvents') open.delete(recv);
      else if (open.has(recv)) out.push(`${file}:${i + 1}`);
    }
  });
  return out;
}

const sources = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name);
  if (d.isDirectory()) return sources(p);
  return d.name.endsWith('.js') && !d.name.endsWith('.test.mjs') ? [p] : [];
});

test('no source clears an entity collection while its events are suspended', () => {
  const files = sources(SRC);
  assert.ok(files.length > 50, `found ${files.length} sources`);
  const hits = files.flatMap((f) => suspendedClears(readFileSync(f, 'utf8'), path.relative(SRC, f)));
  assert.deepEqual(hits, []);
  // positive control: the guard reads the order this replaced, and reads clearing first as clean
  assert.deepEqual(suspendedClears('es.suspendEvents();\nes.removeAll();\nes.resumeEvents();', 'x'), ['x:2']);
  assert.deepEqual(suspendedClears('es.removeAll();\nes.suspendEvents();\nes.add(e);\nes.resumeEvents();', 'x'), []);
  assert.deepEqual(suspendedClears('d.entities.suspendEvents();\nd.entities.removeAll();', 'x'), ['x:2']);
});

test('the guard finds the layers this fixed, read from main before the fix', { skip: !process.env.ENTITY_REBUILD_AT && 'set ENTITY_REBUILD_AT=<rev> to run' }, () => {
  const rev = process.env.ENTITY_REBUILD_AT;
  const names = execFileSync('git', ['ls-tree', '-r', '--name-only', rev, 'src/data'], { encoding: 'utf8' }).split('\n').filter((n) => n.endsWith('.js'));
  const hits = names.flatMap((n) => suspendedClears(execFileSync('git', ['show', `${rev}:${n}`], { encoding: 'utf8' }), n));
  console.log(`${hits.length} at ${rev}: ${hits.join(' ')}`);
  assert.ok(hits.length >= 25, `${hits.length}`);
});

/** `file:line` of each entity suspendEvents() not followed by `try {`, and each resumeEvents() not alone in a `finally {`. */
function unbalanced(text, file) {
  const lines = text.split('\n');
  const out = [];
  lines.forEach((l, i) => {
    if (/\.suspendEvents\(\);\s*$/.test(l) && lines[i + 1]?.trim() !== 'try {') out.push(`${file}:${i + 1} suspend without try`);
    if (/\.resumeEvents\(\);\s*$/.test(l) && lines[i - 1]?.trim() !== '} finally {') out.push(`${file}:${i + 1} resume outside finally`);
  });
  return out;
}

// review #222: 24 layers rebalanced in update()'s catch with an unconditional resumeEvents(); a fetch that failed before rebuild()
// had suspended anything threw Cesium's DeveloperError out of the catch (the check ships: the app bundles Cesium's sources).
test('every suspension is closed by its own finally, and nothing else resumes', () => {
  const hits = sources(SRC).flatMap((f) => unbalanced(readFileSync(f, 'utf8'), path.relative(SRC, f)));
  assert.deepEqual(hits, []);
  // positive control: the old shapes are read as such, the new one as clean
  assert.deepEqual(unbalanced('es.suspendEvents();\nes.add(e);\nes.resumeEvents();', 'x'), ['x:1 suspend without try', 'x:3 resume outside finally']);
  assert.deepEqual(unbalanced('} catch (e) {\n  _dataSource?.entities.resumeEvents();', 'x'), ['x:2 resume outside finally']);
  assert.deepEqual(unbalanced('es.suspendEvents();\ntry {\n  es.add(e);\n} finally {\n  es.resumeEvents();\n}', 'x'), []);
});
