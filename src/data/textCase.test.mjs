import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sentenceCase, titleCaseName } from './textCase.js';

test('the first letter is capitalised and the rest keeps the source case', () => {
  assert.equal(sentenceCase('whales & dolphins'), 'Whales & dolphins');
  assert.equal(sentenceCase('Aedes albopictus'), 'Aedes albopictus');   // a binomial keeps its lower-case epithet
  assert.equal(sentenceCase('SE Pacific'), 'SE Pacific');               // an acronym is not lowered
});

test('empty and missing input give an empty label', () => {
  assert.equal(sentenceCase(''), '');
  assert.equal(sentenceCase(null), '');
  assert.equal(sentenceCase(undefined), '');
});

test('a species common name is in Title Case; a scientific name and every other label keep their case', () => {
  // real names from the layers' files (live 2026-12-08): OTN, NOAA PACM and NAS write them lowercase, GBIF and the tracks in sentence case
  assert.equal(titleCaseName('american eel'), 'American Eel');
  assert.equal(titleCaseName('right whale'), 'Right Whale');
  assert.equal(titleCaseName('Blue whale'), 'Blue Whale');
  assert.equal(titleCaseName('eastern Santa Cruz giant tortoise'), 'Eastern Santa Cruz Giant Tortoise');
  assert.equal(titleCaseName('jack in the pulpit'), 'Jack in the Pulpit');                   // small words stay lowercase unless first
  assert.equal(titleCaseName('black-crowned night-heron'), 'Black-crowned Night-heron');     // letters after a hyphen as given
  assert.equal(titleCaseName('Cormorant (unidentified)'), 'Cormorant (unidentified)');       // a qualifier in brackets is not a word start
  // positive controls: a name that is the record's scientific name is returned as given, so its epithet stays lowercase
  assert.equal(titleCaseName('Eumodicogryllus bordigalensis', 'Eumodicogryllus bordigalensis'), 'Eumodicogryllus bordigalensis');
  assert.equal(titleCaseName('Aedes albopictus', 'Aedes albopictus'), 'Aedes albopictus');
  assert.equal(titleCaseName('striped bass', 'Morone saxatilis'), 'Striped Bass');            // a different sci does not stop the rule
  // the labels that are not names stay with sentenceCase, which does not touch a word after the first
  assert.equal(sentenceCase('West Nile virus'), 'West Nile virus');
  assert.equal(sentenceCase('whales & dolphins'), 'Whales & dolphins');
  // already Title Case, a source capital after a hyphen, and missing input are unchanged
  for (const kept of ['House Sparrow', 'Red-Eared Slider Turtle', "Blainville's Beaked Whale"]) assert.equal(titleCaseName(kept), kept);
  assert.equal(titleCaseName(null), null);
  assert.equal(titleCaseName(undefined), null);
});
