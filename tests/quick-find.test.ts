import assert from 'node:assert/strict';
import test from 'node:test';
import { demo } from '../src/shared/show.js';
import { findQuickFindMatches } from '../src/show/quick-find.js';

test('busca sem acentos por título, referência, rótulo e texto e mantém slides distintos', () => {
  assert.equal(findQuickFindMatches(demo, 'esperanca')[0]?.item.id, 'exemplo-louvor');
  assert.equal(findQuickFindMatches(demo, 'salmo 46:10')[0]?.index, 0);
  assert.equal(findQuickFindMatches(demo, 'refrão')[0]?.index, 1);
  assert.equal(findQuickFindMatches(demo, 'tua luz')[0]?.index, 2);
});

test('combina termos, trata busca vazia e limita os resultados', () => {
  assert.equal(findQuickFindMatches(demo, 'esperanca versiculo').length, 0);
  assert.equal(findQuickFindMatches(demo, '   ').length, 0);
  const many = Array.from({ length: 30 }, (_, index) => ({
    ...demo[0], id: `item-${index}`, slides: [{ ...demo[0].slides[0], text: 'Aleluia' }],
  }));
  assert.equal(findQuickFindMatches(many, 'aleluia').length, 25);
  const sequence = [
    { ...demo[0], title: 'Painel do congresso', slides: Array.from({ length: 80 }, () => demo[0].slides[0]) },
    { ...demo[1], title: 'Abertura do congresso' },
  ];
  assert.deepEqual(findQuickFindMatches(sequence, 'congresso').map(hit => hit.item.title), ['Painel do congresso', 'Abertura do congresso']);
});
