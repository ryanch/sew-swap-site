import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aboutView, cleanPinterest, pinterestUrl, validateAbout, validateExperience } from './about';

const ABOUT = {
  fabricDesigners: ' Ruby  Star ',
  patternDesigners: 'Lo & Behold',
  favoriteColors: 'Pink',
  favoriteTreat: 'Fudge',
  allergies: 'None',
  pets: 'A cat',
  dislikes: 'Brown',
};

test('experience needs every answer and at least one style', () => {
  const ok = validateExperience({ otherSwaps: 'None', comfortableTechniques: true, styles: ['bright', 'modern'] });
  assert.deepEqual(ok, { otherSwaps: 'None', comfortableTechniques: true, styles: ['modern', 'bright'], styleOther: null });
  assert.match((validateExperience({ comfortableTechniques: true, styles: ['modern'] }) as { error: string }).error, /other online swaps/);
  assert.match((validateExperience({ otherSwaps: 'x', styles: ['modern'] }) as { error: string }).error, /binding/);
  assert.match((validateExperience({ otherSwaps: 'x', comfortableTechniques: false, styles: [] }) as { error: string }).error, /style/);
  assert.match((validateExperience({ otherSwaps: 'x', comfortableTechniques: false, styles: ['goth'] }) as { error: string }).error, /isn't one/);
});

test('the other style needs its text', () => {
  assert.ok('error' in validateExperience({ otherSwaps: 'x', comfortableTechniques: false, styles: ['other'] }));
  const ok = validateExperience({ otherSwaps: 'x', comfortableTechniques: false, styles: ['other'], styleOther: 'Cottage' });
  assert.equal((ok as { styleOther: string }).styleOther, 'Cottage');
  // Text for "other" is dropped when other isn't ticked.
  const dropped = validateExperience({ otherSwaps: 'x', comfortableTechniques: false, styles: ['modern'], styleOther: 'Cottage' });
  assert.equal((dropped as { styleOther: null }).styleOther, null);
});

test('about you: required answers are tidied, Pinterest and sewing machine are optional', () => {
  const ok = validateAbout(ABOUT);
  assert.ok(!('error' in ok));
  assert.equal(ok.fabricDesigners, 'Ruby Star');
  assert.equal(ok.pinterest, null);
  assert.equal(ok.sewingMachine, null);
  assert.match((validateAbout({ ...ABOUT, pets: '  ' }) as { error: string }).error, /pets/);
  assert.match((validateAbout({ ...ABOUT, favoriteTreat: 'x'.repeat(101) }) as { error: string }).error, /under 100/);
  assert.match((validateAbout({ ...ABOUT, dislikes: 'x'.repeat(301) }) as { error: string }).error, /under 300/);
});

test('Pinterest takes a name or a Pinterest link', () => {
  assert.equal(cleanPinterest('@quilt_lady'), 'quilt_lady');
  assert.equal(cleanPinterest('pinterest.com/quiltlady/minis/'), 'https://pinterest.com/quiltlady/minis/');
  assert.equal(cleanPinterest('http://www.pinterest.ca/quiltlady'), 'https://www.pinterest.ca/quiltlady');
  assert.equal(cleanPinterest('https://pin.it/abc'), 'https://pin.it/abc');
  assert.equal(cleanPinterest(''), null);
  assert.ok(cleanPinterest('https://evil.example/x') && typeof cleanPinterest('https://evil.example/x') === 'object');
  assert.equal(pinterestUrl('quilt_lady'), 'https://www.pinterest.com/quilt_lady/');
  assert.equal(pinterestUrl('https://pin.it/abc'), 'https://pin.it/abc');
});

test('older profiles with only a treat still show it', () => {
  assert.equal(aboutView({}), null);
  assert.equal(aboutView({ FavoriteTreat: 'Fudge' })?.favoriteTreat, 'Fudge');
  assert.equal(aboutView({ FavoriteTreat: 'Fudge' })?.pets, '');
});
