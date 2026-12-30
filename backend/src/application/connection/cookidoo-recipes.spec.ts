import { describe, expect, it } from 'vitest';
import { mapRecipe, mapSaved, mapSearch } from './cookidoo-recipes';

const hit = (id: string, extra: object = {}) => ({
  id,
  name: `Recette ${id}`,
  thumbnail: 'https://evil.example/t.png',
  image: 'https://evil.example/i.png',
  url: 'https://evil.example/steal',
  ...extra,
});

describe('mapSearch', () => {
  it('keeps kind, id and name, builds the URL itself, never takes the one given', () => {
    expect(mapSearch({ recipes: [hit('r907015')], total: 1 })).toEqual([
      {
        kind: 'cookidoo',
        id: 'r907015',
        name: 'Recette r907015',
        url: 'https://cookidoo.fr/recipes/recipe/fr-FR/r907015',
      },
    ]);
  });

  it('keeps 20 at most and cuts texts to 300 characters', () => {
    const many = Array.from({ length: 30 }, (_v, i) => hit(`r${i.toString()}`));
    const result = mapSearch({
      recipes: [hit('a', { name: 'x'.repeat(500) }), ...many],
      total: 31,
    });

    expect(result).toHaveLength(20);
    expect(result[0].name).toHaveLength(300);
  });

  it.each([
    ['not an object', 'x'],
    ['no recipes', {}],
    ['recipes not a list', { recipes: 'x' }],
    ['an item that is not an object', { recipes: ['x'] }],
    ['an id with a slash', { recipes: [hit('a/b')] }],
    ['an id that is too long', { recipes: [hit('a'.repeat(65))] }],
    ['an id that is not a string', { recipes: [hit(12 as unknown as string)] }],
    ['a name that is not a string', { recipes: [hit('a', { name: 3 })] }],
  ])('is a 502 on %s', (_name, data) => {
    expect(() => mapSearch(data)).toThrow(/./);
  });
});

describe('mapSaved', () => {
  it('flags a shopping recipe as custom when its id is a personal recipe, and keeps the duplicates', () => {
    const result = mapSaved([hit('r1'), hit('c1')], [hit('c1'), hit('c2')]);

    expect(result.shopping.map((r) => [r.kind, r.id])).toEqual([
      ['cookidoo', 'r1'],
      ['custom', 'c1'],
    ]);
    expect(result.custom.map((r) => [r.kind, r.id])).toEqual([
      ['custom', 'c1'],
      ['custom', 'c2'],
    ]);
    expect(result.custom[0].url).toBe(
      'https://cookidoo.fr/created-recipes/fr-FR/c1',
    );
    expect(result.shopping[1].url).toBe(
      'https://cookidoo.fr/created-recipes/fr-FR/c1',
    );
  });

  it('keeps 100 of each at most', () => {
    const many = Array.from({ length: 120 }, (_v, i) =>
      hit(`r${i.toString()}`),
    );

    const result = mapSaved(many, many);

    expect([result.shopping.length, result.custom.length]).toEqual([100, 100]);
  });

  it.each([
    ['shopping not a list', 'x', []],
    ['custom not a list', [], {}],
  ])('is a 502 when %s', (_name, shopping, custom) => {
    expect(() => mapSaved(shopping, custom)).toThrow(/./);
  });
});

describe('mapRecipe', () => {
  it('a Cookidoo recipe: quantity is the description, empty is null', () => {
    const recipe = mapRecipe('cookidoo', 'r1', {
      id: 'OTHER',
      name: 'Tarte',
      serving_size: 6,
      ingredients: [
        { id: 'i1', name: 'farine', description: '200 g' },
        { id: 'i2', name: 'sel', description: '' },
        { id: 'i3', name: 'eau' },
      ],
    });

    expect(recipe).toEqual({
      kind: 'cookidoo',
      id: 'r1',
      name: 'Tarte',
      url: 'https://cookidoo.fr/recipes/recipe/fr-FR/r1',
      servings: 6,
      ingredients: [
        { name: 'farine', quantity: '200 g' },
        { name: 'sel', quantity: null },
        { name: 'eau', quantity: null },
      ],
    });
  });

  it('a personal recipe: one-line ingredients, the name carries it all', () => {
    const recipe = mapRecipe('custom', 'c1', {
      name: 'Gâteau',
      serving_size: 4,
      ingredients: ['2 oeufs', '200 g de farine'],
    });

    expect(recipe.ingredients).toEqual([
      { name: '2 oeufs', quantity: null },
      { name: '200 g de farine', quantity: null },
    ]);
    expect(recipe.url).toBe('https://cookidoo.fr/created-recipes/fr-FR/c1');
  });

  it.each([[0], [-1], [2.5], ['4'], [null], [1001], [undefined]])(
    'servings %s is null',
    (value) => {
      expect(
        mapRecipe('cookidoo', 'r1', {
          name: 'x',
          serving_size: value,
          ingredients: [],
        }).servings,
      ).toBeNull();
    },
  );

  it('keeps 200 ingredients and cuts their texts to 300', () => {
    const recipe = mapRecipe('custom', 'c1', {
      name: 'x',
      serving_size: 1,
      ingredients: Array.from({ length: 250 }, () => 'y'.repeat(400)),
    });

    expect(recipe.ingredients).toHaveLength(200);
    expect(recipe.ingredients[0].name).toHaveLength(300);
  });

  it.each([
    ['not an object', 'x'],
    ['no ingredients', { name: 'x' }],
    ['no name', { ingredients: [] }],
    [
      'a Cookidoo ingredient that is a string',
      { name: 'x', ingredients: ['a'] },
    ],
  ])('is a 502 on %s', (_name, data) => {
    expect(() => mapRecipe('cookidoo', 'r1', data)).toThrow(/./);
  });

  it('a personal ingredient that is not a string is a 502', () => {
    expect(() =>
      mapRecipe('custom', 'c1', { name: 'x', ingredients: [{ name: 'a' }] }),
    ).toThrow(/./);
  });
});

describe('entries without a text', () => {
  it('are left out, the rest of the answer stays', () => {
    const blank = { name: '  ' };
    expect(
      mapSearch({ recipes: [hit('a', blank), hit('b')] }).map((r) => r.id),
    ).toEqual(['b']);
    const saved = mapSaved([hit('a', blank), hit('b')], [hit('c', blank)]);
    expect([saved.shopping.length, saved.custom.length]).toEqual([1, 0]);
    expect(
      mapRecipe('custom', 'c1', {
        name: 'x',
        serving_size: 1,
        ingredients: ['', '2 oeufs', ' '],
      }).ingredients,
    ).toEqual([{ name: '2 oeufs', quantity: null }]);
  });
});
