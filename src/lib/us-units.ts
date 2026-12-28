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
 * Grams become cups and spoons only for the ingredients in `DENSITIES`, which
 * says how much a cup of each weighs (200 g of flour and 200 g of sugar are
 * different cups). Those are estimates, good to within a few percent and then
 * rounded to a measuring cup; baking by cup was never exact. Any ingredient
 * not in the table, or whose name looks like something else ("butter beans"),
 * becomes ounces and pounds instead, and a weight too small to be useful in
 * ounces is left as grams rather than invented into a spoon measure.
 *
 * A plain module with no imports of its own beyond `formatQuantity`, so the
 * extractor, a test and a client component can all read it.
 */
import { formatQuantity } from "./quantity";

const ML_PER_TSP = 4.92892;
const ML_PER_TBSP = 14.7868;
const ML_PER_CUP = 236.588;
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
 * Grams in a US cup, by ingredient, from the King Arthur and USDA weight
 * charts. Tested against the ingredient's name in order, first match wins, so
 * the specific ("almond flour") sits above the general ("flour").
 *
 * A name is matched, not parsed, so the table also has to know what not to
 * claim: `NOT_THESE` stops "sugar snap peas" being sugar and "flour tortillas"
 * being flour.
 */
const DENSITIES: Array<[RegExp, number, boolean?]> = [
  // Flours and starches.
  [/\b(almond flour|ground almonds?|almond meal)\b/, 96],
  [/\bcoconut flour\b/, 112],
  [/\brice flour\b/, 158],
  [/\b(chickpea flour|gram flour|besan)\b/, 92],
  [/\bcake flour\b/, 115],
  [/\b(corn ?starch|corn ?flour|potato starch|arrowroot)\b/, 128],
  [/\bflour\b/, 120],
  [/\b(rolled oats|porridge oats|oats)\b/, 90],
  [/\b(semolina|cornmeal|polenta)\b/, 163],
  [/\bcocoa( powder)?\b|\bcacao powder\b/, 85],
  // Sugars and syrups.
  [/\b(icing|powdered|confectioner'?s'?) sugar\b/, 115],
  [/\b(brown|muscovado|light brown|dark brown) sugar\b/, 215],
  [/\b(demerara|turbinado)( sugar)?\b/, 200],
  [/\bsugar\b/, 200],
  [/\b(honey|golden syrup|corn syrup|treacle|molasses)\b/, 340],
  [/\b(maple syrup|agave)\b/, 320],
  // Fats and dairy.
  [/\b(peanut|almond|nut|cashew) butter\b/, 260],
  // Butter is tablespoons up to half a cup: "6 tbsp", not "3/8 cup".
  [/\b(butter|margarine)\b/, 227, true],
  [
    /\b(olive|vegetable|canola|sunflower|rapeseed|corn|sesame|avocado|coconut|groundnut) oil\b|^oil\b/,
    216,
  ],
  [/\bcondensed milk\b/, 306],
  [/\bevaporated milk\b/, 252],
  [/\b(buttermilk|milk|yogh?urt)\b/, 245],
  [/\b(sour(ed)? cream|cr[eè]me fra[iî]che)\b/, 230],
  [/\b(double|heavy|whipping|single|light|thickened)? ?cream\b/, 238],
  [/\b(cream cheese)\b/, 227],
  [/\b(mascarpone|ricotta)\b/, 250],
  [/\b(parmesan|parmigiano|pecorino)\b/, 100],
  [/\b(cheddar|mozzarella|gruy[eè]re|monterey jack|cheese)\b/, 113],
  [/\bmayonnaise\b/, 220],
  // Liquids.
  [/\b(stock|broth|vinegar)\b/, 240],
  [/\bwater\b/, 237],
  // Dry goods.
  [/\bdesiccated coconut\b|\bshredded coconut\b/, 85],
  [/\b(chocolate|choc) (chips|chunks)\b/, 170],
  [/\b(raisins|sultanas|currants)\b/, 150],
  [/\bpanko\b/, 55],
  [/\b(bread ?crumbs)\b/, 110],
  [/\b(couscous)\b/, 175],
  [/\bquinoa\b/, 170],
  [
    /^(?:(?:basmati|jasmine|long[- ]grain|short[- ]grain|white|brown|arborio|risotto)\s+)*rice$/,
    185,
  ],
  // Small amounts, which are spoons in an American kitchen.
  [/\bbaking powder\b/, 192],
  [/\b(bicarbonate of soda|baking soda)\b/, 220],
  [/\b(dry |dried |instant |active dry )?yeast\b/, 144],
  [/\b(table |fine |sea )?salt\b/, 288],
];

/** Words that mean the name only looks like something in the table. */
const NOT_THESE =
  /\b(beans?|peas?|snap|tortillas?|noodles?|pasta|cookies?|biscuits?|cakes?|crackers?|bars?|kosher|flaky|chocolate(?! (?:chips|chunks))|flakes?|maldon|powder(ed)? milk|milk powder|cooked|cocoa butter)\b/;

/** What a cup of this ingredient weighs, and whether it is measured in spoons. */
function densityFor(
  name: string | null | undefined,
): { grams: number; spoons: boolean } | null {
  const lower = name?.trim().toLowerCase();
  if (!lower) return null;
  // `powdered sugar` and `cocoa powder` are the table's own words; only the
  // exclusions that name a different product count.
  const exclusion = NOT_THESE.exec(lower);
  if (exclusion && !/^(icing|powdered|confectioner)/.test(exclusion[0])) {
    return null;
  }
  for (const [pattern, grams, spoons] of DENSITIES) {
    if (pattern.test(lower)) return { grams, spoons: spoons ?? false };
  }
  return null;
}

/** Grams per cup for an ingredient, or null when it is not one we know. */
export function gramsPerCup(name: string | null | undefined): number | null {
  return densityFor(name)?.grams ?? null;
}

/**
 * An ingredient's amount in US units, or unchanged when it is already US, has
 * no number, or is too small to convert honestly.
 */
/** Whether an ingredient's unit is one of the metric ones this file converts. */
export function isMetricUnit(unit: string | null | undefined): boolean {
  const key = unit?.trim().toLowerCase().replace(/\.$/, "") ?? "";
  return key in VOLUME_ML || key in WEIGHT_G;
}

export function toUsAmount(
  quantity: number | null,
  unit: string | null,
  name?: string | null,
): Amount {
  if (quantity == null || quantity <= 0 || !unit) return { quantity, unit };
  const key = unit.trim().toLowerCase().replace(/\.$/, "");

  const mlEach = VOLUME_ML[key];
  if (mlEach) return volumeToUs(quantity * mlEach) ?? { quantity, unit };

  const gEach = WEIGHT_G[key];
  if (gEach) {
    const grams = quantity * gEach;
    const density = densityFor(name);
    const byVolume = density
      ? volumeToUs(
          (grams / density.grams) * ML_PER_CUP,
          density.spoons ? 110 : 60,
        )
      : null;
    return byVolume ?? weightToUs(grams) ?? { quantity, unit };
  }

  return { quantity, unit };
}

function volumeToUs(ml: number, cupsFrom = 60): Amount | null {
  // Under an eighth of a teaspoon is a pinch, and a pinch is not a conversion.
  if (ml < 0.6) return null;

  // The spoons in a measuring set: an eighth for a pinch, then quarters of a
  // teaspoon, then halves of a tablespoon. Past two and a half teaspoons it is
  // tablespoons, so 14 ml is a tablespoon and not 2 7/8 teaspoons, and 5 g of
  // salt is 3/4 teaspoon, not 7/8.
  if (ml < 12.5) {
    const tsp = ml / ML_PER_TSP;
    return {
      quantity: tsp < 3 / 16 ? 1 / 8 : Math.max(roundTo(tsp, 1 / 4), 1 / 4),
      unit: "tsp",
    };
  }
  if (ml < cupsFrom) {
    return { quantity: roundTo(ml / ML_PER_TBSP, 1 / 2), unit: "tbsp" };
  }
  // Cups all the way up: American recipes say "4 cups" of stock, not a quart.
  const cups = nearestCup(ml / ML_PER_CUP);
  return { quantity: cups, unit: cups <= 1 ? "cup" : "cups" };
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

const METRIC_UNIT =
  "(?:kilograms?|kg|grams?|g|millilitres?|milliliters?|ml|centilitres?|cl|decilitres?|dl|litres?|liters?|l)";
const NUMBER = "\\d+(?:\\.\\d+)?";

/**
 * A metric amount the card already glossed in American measures: "100 ml milk
 * (1/2 cup)". The card's own figure is better than ours, so its words win and
 * the metric goes: "1/2 cup milk".
 */
const GLOSSED = new RegExp(
  `\\b${NUMBER}\\s?${METRIC_UNIT}\\b((?:\\s+[A-Za-z][A-Za-z'-]*){0,3})\\s*\\(([^)]*\\b(?:cups?|tablespoons?|teaspoons?|tbsp|tsp|ounces?|oz|pounds?|lbs?)\\b[^)]*)\\)`,
  "gi",
);

/** A bare metric amount in prose, or a range of them: "15 g", "100-150 ml". */
const AMOUNT = new RegExp(
  `\\b(${NUMBER})(?:\\s*(?:-|–|—|to)\\s*(${NUMBER}))?\\s?(${METRIC_UNIT})\\b(?![\\w/])`,
  "gi",
);

/** The start of a sentence that says what a cup, spoon or glass holds. */
const DEFINES_A_MEASURE =
  /\b(?:cup|glass|mug|spoon|scoop|tablespoon|teaspoon)s?\b[^.]*(?:\b(?:is|are|equals?|holds?|means?)\b|=)\s*(?:about|roughly|approximately|around)?\s*$/i;

/** One amount as it would be written in a US recipe, or null to leave it. */
function usAmountText(quantity: number, unit: string): string | null {
  const us = toUsAmount(quantity, unit);
  if (us.unit == null || us.quantity == null || us.unit === unit) return null;
  return `${formatQuantity(us.quantity)} ${us.unit}`;
}

export function usText(text: string): string {
  return text
    .replace(
      GLOSSED,
      (_whole, noun: string, american: string) => `${american.trim()}${noun}`,
    )
    .replace(
      AMOUNT,
      (
        whole,
        first: string,
        second: string | undefined,
        unit: string,
        offset: number,
        all: string,
      ) => {
        // "Measuring cup is 200 ml" says how big this recipe's cup is. In
        // cups it would read as nonsense, and it is the one figure the cook
        // needs exactly as written.
        const sentence = all.slice(all.lastIndexOf(". ", offset) + 1, offset);
        if (DEFINES_A_MEASURE.test(sentence)) return whole;

        const a = usAmountText(Number(first), unit);
        if (!a) return whole;
        if (!second) return a;
        const b = usAmountText(Number(second), unit);
        if (!b) return whole;
        // "100-150 ml" is "1/2-2/3 cup" when both ends land in one unit, and
        // two full amounts when they do not.
        const [qa, ua] = [
          a.slice(0, a.indexOf(" ")),
          a.slice(a.indexOf(" ") + 1),
        ];
        const [qb, ub] = [
          b.slice(0, b.indexOf(" ")),
          b.slice(b.indexOf(" ") + 1),
        ];
        return ua === ub ? `${qa}-${qb} ${ua}` : `${a} to ${b}`;
      },
    )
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

const GLOSS_UNIT: Record<string, string> = {
  cup: "cup",
  cups: "cups",
  tablespoon: "tbsp",
  tablespoons: "tbsp",
  tbsp: "tbsp",
  tbsps: "tbsp",
  teaspoon: "tsp",
  teaspoons: "tsp",
  tsp: "tsp",
  tsps: "tsp",
  ounce: "oz",
  ounces: "oz",
  oz: "oz",
  pound: "lb",
  pounds: "lb",
  lb: "lb",
  lbs: "lb",
};

const GLOSS = new RegExp(
  `^\\(?\\s*(?:about|approx\\.?|approximately|around|roughly)?\\s*(\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?)\\s*(${Object.keys(GLOSS_UNIT).join("|")})\\.?\\s*\\)?$`,
  "i",
);

/**
 * The American measure a card printed beside a metric one, when that is all
 * the ingredient's note says ("1.5 tablespoons"). The card's own figure is the
 * author's tested one, and a density table cannot beat it, so it replaces the
 * conversion and the note that carried it.
 */
export function glossedAmount(
  note: string | null | undefined,
): { quantity: number; unit: string } | null {
  const match = note ? GLOSS.exec(note.trim()) : null;
  if (!match) return null;
  const [whole, fraction] = match[1].includes(" ")
    ? match[1].split(/\s+/)
    : [null, match[1]];
  let quantity = whole ? Number(whole) : 0;
  if (fraction.includes("/")) {
    const [n, d] = fraction.split("/").map(Number);
    if (!d) return null;
    quantity += n / d;
  } else {
    quantity += Number(fraction);
  }
  if (!(quantity > 0)) return null;
  const unit = GLOSS_UNIT[match[2].toLowerCase()];
  return {
    quantity,
    unit:
      unit === "cup" || unit === "cups"
        ? quantity <= 1
          ? "cup"
          : "cups"
        : unit,
  };
}
