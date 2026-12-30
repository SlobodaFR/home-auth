import { providerUnavailable } from './connection-errors';

export type RecipeKind = 'cookidoo' | 'custom';

export interface RecipeRef {
  kind: RecipeKind;
  id: string;
  name: string;
  url: string;
}

export interface Recipe extends RecipeRef {
  servings: number | null;
  ingredients: { name: string; quantity: string | null }[];
}

export const RECIPE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const SEARCH_LIMIT = 20;
export const SAVED_LIMIT = 100;
const MAX_INGREDIENTS = 200;
const MAX_TEXT = 300;
const MAX_SERVINGS = 1000;

/**
 * The connector answers with whatever Cookidoo's library returned. Nothing is passed on as is: ids
 * are checked, URLs are built here (never taken from the answer), texts are cut and lists
 * bounded. A shape that is not the expected one is a 502, with no content anywhere. An entry with
 * an empty text says nothing to anyone: it is left out, and does not cost the whole answer.
 */
const unexpected = () => providerUnavailable();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function text(value: unknown): string {
  if (typeof value !== 'string') {
    throw unexpected();
  }
  return value.trim().slice(0, MAX_TEXT);
}

function id(value: unknown): string {
  if (typeof value !== 'string' || !RECIPE_ID_PATTERN.test(value)) {
    throw unexpected();
  }
  return value;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw unexpected();
  }
  return value;
}

export function recipeUrl(kind: RecipeKind, recipeId: string): string {
  return kind === 'custom'
    ? `https://cookidoo.fr/created-recipes/fr-FR/${recipeId}`
    : `https://cookidoo.fr/recipes/recipe/fr-FR/${recipeId}`;
}

function ref(kind: RecipeKind, item: unknown): RecipeRef {
  if (!isRecord(item)) {
    throw unexpected();
  }
  const recipeId = id(item.id);
  return {
    kind,
    id: recipeId,
    name: text(item.name),
    url: recipeUrl(kind, recipeId),
  };
}

const named = (item: { name: string }) => item.name !== '';

export function mapSearch(data: unknown): RecipeRef[] {
  if (!isRecord(data)) {
    throw unexpected();
  }
  return list(data.recipes)
    .slice(0, SEARCH_LIMIT)
    .map((item) => ref('cookidoo', item))
    .filter(named);
}

/** `shopping` is `custom` when its id is among the personal recipes. The same recipe may appear in both lists. */
export function mapSaved(
  shopping: unknown,
  custom: unknown,
): { shopping: RecipeRef[]; custom: RecipeRef[] } {
  const customRefs = list(custom)
    .slice(0, SAVED_LIMIT)
    .map((item) => ref('custom', item))
    .filter(named);
  const customIds = new Set(
    list(custom).map((item) => (isRecord(item) ? item.id : undefined)),
  );
  const shoppingRefs = list(shopping)
    .slice(0, SAVED_LIMIT)
    .map((item) => {
      const kind: RecipeKind =
        isRecord(item) && customIds.has(item.id) ? 'custom' : 'cookidoo';
      return ref(kind, item);
    })
    .filter(named);
  return { shopping: shoppingRefs, custom: customRefs };
}

function servings(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= MAX_SERVINGS
    ? value
    : null;
}

/** `kind` and `id` are those asked for, already validated: the answer only brings name, servings and ingredients. */
export function mapRecipe(
  kind: RecipeKind,
  recipeId: string,
  data: unknown,
): Recipe {
  if (!isRecord(data)) {
    throw unexpected();
  }
  const items = list(data.ingredients).slice(0, MAX_INGREDIENTS);
  return {
    kind,
    id: recipeId,
    name: text(data.name),
    url: recipeUrl(kind, recipeId),
    servings: servings(data.serving_size),
    ingredients: items
      .map((item) => {
        if (kind === 'custom') {
          // One line: the name carries all the text, the caller splits it.
          return { name: text(item), quantity: null };
        }
        if (!isRecord(item)) {
          throw unexpected();
        }
        const quantity =
          typeof item.description === 'string'
            ? item.description.trim().slice(0, MAX_TEXT)
            : '';
        return { name: text(item.name), quantity: quantity || null };
      })
      .filter(named),
  };
}
