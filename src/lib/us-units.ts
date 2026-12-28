/**
 * Metric to US kitchen units, for a recipe on its way in.
 *
 * Applied once, when a card, page or photo is read (`toExtractedRecipe`), so
 * what is saved is what an American cook can use. That is deliberate and it is
 * not reversible: the original card is not kept (20 November), and the
 * extractor is told to transcribe what the card says, so the metric figures
 * are gone once this has run. Everything here is therefore deterministic and
 * rounded the way a cook would round, never a model's guess.
 *
 * What it will not do is turn grams into cups. That needs a density per
 * ingredient (200 g of flour and 200 g of sugar are different cups), so
 * weights become ounces and pounds, and a weight too small to be useful in
 * ounces is left as grams rather than invented into a spoon measure.
 *
 * A plain module with no imports of its own beyond `formatQuantity`, so the
 * extractor, a test and a client component can all read it.
 */
import { formatQuantity } from "./quantity";

const ML_PER_TSP = 4.92892;
const ML_PER_TBSP = 14.7868;
const ML_PER_CUP = 236.588;
const ML_PER_QUART = 946.353;
const G_PER_OZ = 28.3495;

/** The multiple of `step` nearest `value`. */
function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/**
 * The cup amount a cook would measure: the nearest quarter or third. Thirds
 * are `k / 3` exactly, so `formatQuantity` prints them as "1/3" and "2/3".
 */
function nearestCup(cups: number): number {
  const quarters = roundTo(cups, 1 / 4);
  const thirds = Math.round(cups * 3) / 3;
  return Math.abs(thirds - cups) < Math.abs(quarters - cups)
    ? thirds
    : quarters;
}

/** A temperature in Fahrenheit, as an American oven dial would say it. */
export function celsiusToFahrenheit(celsius: number): number {
  const exact = (celsius * 9) / 5 + 32;
  // American ovens are set in steps of 25 (325, 350, 375, 400, 425), and a
  // recipe that says 355 reads as though it came from somewhere else. A
  // thermometer reading (a roast at 74 C) is a number to hit exactly.
  return celsius >= 150 ? roundTo(exact, 25) : Math.round(exact);
}

const VOLUME_ML: Record<string, number> = {
  ml: 1,
  millilitre: 1,
  millilitres: 1,
  milliliter: 1,
  milliliters: 1,
  cl: 10,
  centilitre: 10,
  centilitres: 10,
  centiliter: 10,
  centiliters: 10,
  dl: 100,
  decilitre: 100,
  decilitres: 100,
  deciliter: 100,
  deciliters: 100,
  l: 1000,
  litre: 1000,
  litres: 1000,
  liter: 1000,
  liters: 1000,
};

const WEIGHT_G: Record<string, number> = {
  g: 1,
  gram: 1,
  grams: 1,
  gramme: 1,
  grammes: 1,
  kg: 1000,
  kilogram: 1000,
  kilograms: 1000,
  kilogramme: 1000,
  kilogrammes: 1000,
};

type Amount = { quantity: number | null; unit: string | null };

/**
 * An ingredient's amount in US units, or unchanged when it is already US, has
 * no number, or is too small to convert honestly.
 */
export function toUsAmount(
  quantity: number | null,
  unit: string | null,
): Amount {
  if (quantity == null || quantity <= 0 || !unit) return { quantity, unit };
  const key = unit.trim().toLowerCase().replace(/\.$/, "");

  const mlEach = VOLUME_ML[key];
  if (mlEach) return volumeToUs(quantity * mlEach) ?? { quantity, unit };

  const gEach = WEIGHT_G[key];
  if (gEach) return weightToUs(quantity * gEach) ?? { quantity, unit };

  return { quantity, unit };
}

function volumeToUs(ml: number): Amount | null {
  // Under an eighth of a teaspoon is a pinch, and a pinch is not a conversion.
  if (ml < 0.6) return null;

  // Spoons come in eighths of a teaspoon, then quarters, then halves of a
  // tablespoon: the sizes a measuring set has. Past two and a half teaspoons
  // it is tablespoons, so 14 ml is a tablespoon and not 2 7/8 teaspoons.
  if (ml < 12.5) {
    const tsp = ml / ML_PER_TSP;
    return {
      quantity: Math.max(roundTo(tsp, tsp < 1 ? 1 / 8 : 1 / 4), 1 / 8),
      unit: "tsp",
    };
  }
  if (ml < 60) {
    return { quantity: roundTo(ml / ML_PER_TBSP, 1 / 2), unit: "tbsp" };
  }
  if (ml < 950) {
    const cups = nearestCup(ml / ML_PER_CUP);
    return { quantity: cups, unit: cups <= 1 ? "cup" : "cups" };
  }
  return { quantity: roundTo(ml / ML_PER_QUART, 1 / 4), unit: "qt" };
}

function weightToUs(grams: number): Amount | null {
  // Under half an ounce, grams stay grams: a salt or spice measured to the
  // gram is a spoon in an American kitchen, and which spoon depends on what
  // it is.
  if (grams < 15) return null;

  const ounces = grams / G_PER_OZ;
  if (ounces < 15.75) {
    return {
      // Quarter ounces to four, halves to eight, whole ounces above that.
      quantity: roundTo(ounces, ounces < 4 ? 1 / 4 : ounces < 8 ? 1 / 2 : 1),
      unit: "oz",
    };
  }
  return { quantity: roundTo(ounces / 16, 1 / 4), unit: "lb" };
}

/**
 * Metric temperatures and lengths inside a sentence: "bake at 180 C",
 * "a 20 cm tin". Only what is unmistakable is touched; a bare "C" needs three
 * digits before it so "5C" or a vitamin never turns into a temperature.
 */
const TEMPERATURE =
  /\b(\d{2,3})(?:\s*(?:-|–|—|to)\s*(\d{2,3}))?\s*(°\s?C|º\s?C|˚\s?C|degrees?\s+C(?:elsius)?\b|\s?Celsius\b|C(?![A-Za-z]))/g;

const LENGTH =
  /(\b[Aa]\s+)?\b(\d+(?:\.\d+)?)(?:\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?))?\s?cm\b/g;

export function usText(text: string): string {
  return text
    .replace(
      TEMPERATURE,
      (whole, first: string, second: string | undefined, marker: string) => {
        const explicit = /°|º|˚|degree|Celsius/.test(marker);
        // Bare "180C" is read as a temperature only from 100 up.
        if (!explicit && Number(first) < 100) return whole;
        const a = celsiusToFahrenheit(Number(first));
        return second
          ? `${a}-${celsiusToFahrenheit(Number(second))}°F`
          : `${a}°F`;
      },
    )
    .replace(
      LENGTH,
      (_whole, article: string | undefined, first: string, second?: string) => {
        const a = inches(Number(first));
        const b = second ? inches(Number(second)) : a;
        // "2-3 cm" is both a bit over three quarters and a bit over an inch;
        // when the two ends round to the same half inch, say it once.
        const single = a === b;
        const text = single
          ? `${formatQuantity(a)}-inch`
          : `${formatQuantity(a)}-${formatQuantity(b)} inches`;
        // "a 20 cm tin" is "an 8-inch tin": eight, eleven and eighteen.
        const fixed =
          article && /^(8|11|18)\b/.test(text)
            ? `${article.trim()}n `
            : (article ?? "");
        return fixed + text;
      },
    );
}

/** Centimetres as inches, to the nearest half: a tin is 8 inch, not 7.87. */
function inches(cm: number): number {
  return Math.max(roundTo(cm / 2.54, 1 / 2), 1 / 2);
}
