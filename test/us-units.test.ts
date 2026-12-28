import { describe, expect, it } from "vitest";

import { parseUnitSystem, toExtractedRecipe } from "@/lib/extract-recipe";
import { formatAmount } from "@/lib/quantity";
import {
  celsiusToFahrenheit,
  glossedAmount,
  gramsPerCup,
  toUsAmount,
  usText,
} from "@/lib/us-units";

const amount = (quantity: number, unit: string, name?: string) => {
  const us = toUsAmount(quantity, unit, name);
  return formatAmount(us.quantity, us.unit);
};

describe("celsiusToFahrenheit", () => {
  it.each([
    [160, 325],
    [180, 350],
    [190, 375],
    [200, 400],
    [220, 425],
  ])("rounds an oven setting to the nearest 25: %i C is %i F", (c, f) => {
    expect(celsiusToFahrenheit(c)).toBe(f);
  });

  it("keeps a thermometer reading exact", () => {
    expect(celsiusToFahrenheit(74)).toBe(165);
    expect(celsiusToFahrenheit(63)).toBe(145);
    expect(celsiusToFahrenheit(100)).toBe(212);
  });
});

describe("toUsAmount: volume", () => {
  it.each([
    [5, "ml", "1 tsp"],
    [15, "ml", "1 tbsp"],
    [30, "ml", "2 tbsp"],
    [60, "ml", "1/4 cup"],
    [80, "ml", "1/3 cup"],
    [120, "ml", "1/2 cup"],
    [240, "ml", "1 cup"],
    [250, "ml", "1 cup"],
    [500, "ml", "2 cups"],
    [750, "ml", "3 1/4 cups"],
    [1, "l", "4 1/4 cups"],
    [2, "L", "8 1/2 cups"],
    [2, "dl", "3/4 cup"],
  ])("%s %s is %s", (quantity, unit, expected) => {
    expect(amount(quantity, unit)).toBe(expected);
  });

  it.each([
    [0.6, "ml", "1/8 tsp"],
    [0.9, "ml", "1/8 tsp"],
    [1.25, "ml", "1/4 tsp"],
    [2.5, "ml", "1/2 tsp"],
    [3.7, "ml", "3/4 tsp"],
    [7.5, "ml", "1 1/2 tsp"],
    [10, "ml", "2 tsp"],
    [14, "ml", "1 tbsp"],
    [22, "ml", "1 1/2 tbsp"],
  ])("spoons: %s %s is %s", (quantity, unit, expected) => {
    expect(amount(quantity, unit)).toBe(expected);
  });

  it("leaves less than an eighth of a teaspoon alone", () => {
    expect(amount(0.5, "ml")).toBe("1/2 ml");
  });
});

describe("toUsAmount: weight", () => {
  it.each([
    [100, "g", "3 1/2 oz"],
    [200, "g", "7 oz"],
    [225, "g", "8 oz"],
    [250, "g", "9 oz"],
    [400, "g", "14 oz"],
    [450, "g", "1 lb"],
    [500, "g", "1 lb"],
    [1, "kg", "2 1/4 lb"],
    [1.5, "kg", "3 1/4 lb"],
  ])("%s %s is %s", (quantity, unit, expected) => {
    expect(amount(quantity, unit)).toBe(expected);
  });

  it("does not turn a few grams into a spoon, which needs the ingredient", () => {
    expect(amount(5, "g")).toBe("5 g");
  });
});

describe("toUsAmount: weight by density", () => {
  it.each([
    [125, "g", "plain flour", "1 cup"],
    [250, "g", "all-purpose flour", "2 cups"],
    [300, "g", "self-raising flour", "2 1/2 cups"],
    [100, "g", "caster sugar", "1/2 cup"],
    [200, "g", "granulated sugar", "1 cup"],
    [220, "g", "light brown sugar", "1 cup"],
    [115, "g", "icing sugar", "1 cup"],
    [115, "g", "unsalted butter", "1/2 cup"],
    [60, "g", "butter, softened", "4 tbsp"],
    [28, "g", "butter", "2 tbsp"],
    [85, "g", "butter", "6 tbsp"],
    [113, "g", "butter", "1/2 cup"],
    [170, "g", "butter", "3/4 cup"],
    [85, "g", "caster sugar", "1/2 cup"],
    [170, "g", "honey", "1/2 cup"],
    [240, "g", "whole milk", "1 cup"],
    [100, "g", "double cream", "1/2 cup"],
    [30, "g", "cocoa powder", "1/3 cup"],
    [90, "g", "rolled oats", "1 cup"],
    [185, "g", "basmati rice", "1 cup"],
    [100, "g", "olive oil", "1/2 cup"],
    [100, "g", "ground almonds", "1 cup"],
    [8, "g", "baking powder", "2 tsp"],
    [1, "kg", "plain flour", "8 1/3 cups"],
  ])("%s %s of %s is %s", (quantity, unit, name, expected) => {
    expect(amount(quantity, unit, name)).toBe(expected);
  });

  it.each([
    ["butter beans", 200],
    ["sugar snap peas", 150],
    ["flour tortillas", 300],
    ["milk chocolate", 100],
    ["peanut butter cookies", 250],
    ["coconut", 50],
    ["kosher salt", 20],
    ["cooked rice", 300],
    ["chicken breast", 400],
    ["", 400],
  ])("does not guess a cup for %j", (name, grams) => {
    const us = toUsAmount(grams, "g", name);
    expect(us.unit).toMatch(/^(oz|lb)$/);
  });

  it("knows its own words from the ones it must refuse", () => {
    expect(gramsPerCup("powdered sugar")).toBe(115);
    expect(gramsPerCup("peanut butter")).toBe(260);
    expect(gramsPerCup("almond flour")).toBe(96);
    expect(gramsPerCup("cocoa butter")).toBeNull();
    expect(gramsPerCup("buttermilk")).toBe(245);
  });
});

describe("toUsAmount: left alone", () => {
  it.each([
    [2, "cups"],
    [1, "tbsp"],
    [8, "oz"],
    [3, "cloves"],
  ])("%s %s", (quantity, unit) => {
    expect(toUsAmount(quantity, unit)).toEqual({ quantity, unit });
  });

  it("passes through a missing number or unit", () => {
    expect(toUsAmount(null, "g")).toEqual({ quantity: null, unit: "g" });
    expect(toUsAmount(2, null)).toEqual({ quantity: 2, unit: null });
  });
});

describe("usText", () => {
  it.each([
    ["Bake at 180°C for 20 minutes.", "Bake at 350°F for 20 minutes."],
    ["Bake at 180 °C.", "Bake at 350°F."],
    ["Bake at 180C.", "Bake at 350°F."],
    ["Preheat to 180 degrees C.", "Preheat to 350°F."],
    ["Preheat to 200 degrees Celsius.", "Preheat to 400°F."],
    ["Bake at 180-190°C.", "Bake at 350-375°F."],
    ["180°C/160°C fan", "350°F/325°F fan"],
    ["Cook to an internal 74°C.", "Cook to an internal 165°F."],
  ])("%j", (input, expected) => {
    expect(usText(input)).toBe(expected);
  });

  it.each([
    ["Rich in vitamin C and 5C of rest."],
    ["Add 10C of syrup."],
    ["Serves 4 to 6."],
    ["Cook 20 minutes."],
    ["Bake at 375°F."],
  ])("leaves %j unchanged", (input) => {
    expect(usText(input)).toBe(input);
  });

  it.each([
    ["Line a 20 cm tin.", "Line an 8-inch tin."],
    ["Use a 23cm springform.", "Use a 9-inch springform."],
    ["Dice into 2 cm cubes.", "Dice into 1-inch cubes."],
    ["Roll to 30 cm.", "Roll to 12-inch."],
    ["Use a 28 cm pan.", "Use an 11-inch pan."],
    ["Use a 25 cm pan.", "Use a 10-inch pan."],
    ["Cut 2.5-4 cm thick.", "Cut 1-1 1/2 inches thick."],
    ["Cut 2-3 cm thick.", "Cut 1-inch thick."],
  ])("lengths: %j", (input, expected) => {
    expect(usText(input)).toBe(expected);
  });
});

describe("usText: amounts in prose", () => {
  it.each([
    ["Add 250 ml of water.", "Add 1 cup of water."],
    ["Stir in 15 ml oil.", "Stir in 1 tbsp oil."],
    ["Add 500 g of potatoes.", "Add 1 lb of potatoes."],
    ["Add 1 kg of potatoes.", "Add 2 1/4 lb of potatoes."],
    ["Pour in 100-150 ml of milk.", "Pour in 1/2-2/3 cup of milk."],
    ["Add 10 g of yeast.", "Add 10 g of yeast."],
    ["Heat 2 l of stock.", "Heat 8 1/2 cups of stock."],
  ])("%s", (input, expected) => {
    expect(usText(input)).toBe(expected);
  });

  it.each([
    "Measuring cup is 200 ml.",
    "A cup is about 240 ml.",
    "1 tablespoon = 15 ml.",
    "Note: the glass holds 250 ml. Fill it twice.",
  ])("leaves a sentence that defines a measure alone: %s", (input) => {
    expect(usText(input)).toBe(input);
  });

  it("still converts the next sentence after one that defines a measure", () => {
    expect(usText("Cup is 200 ml. Add 250 ml of water.")).toBe(
      "Cup is 200 ml. Add 1 cup of water.",
    );
  });

  it("keeps the card's own American figure where it printed one", () => {
    expect(
      usText(
        "Combine 15 g flour (1.5 tablespoons) with 100 ml milk (1/2 cup).",
      ),
    ).toBe("Combine 1.5 tablespoons flour with 1/2 cup milk.");
  });

  it.each([
    "Preheat to 350°F.",
    "Add 2 cups of flour.",
    "Use a 9x13 dish.",
    "Rest 10 minutes.",
    "Add 1 egg and 2 g",
  ])("leaves %s alone", (input) => {
    expect(usText(input)).toBe(input);
  });
});

describe("a recipe on its way in", () => {
  const card = {
    title: "Sticky Toffee Pudding",
    description: "A 20 cm pudding.",
    servings: 8,
    yieldNote: null,
    prepMinutes: 20,
    cookMinutes: 35,
    restMinutes: null,
    ovenTemp: 180,
    ovenTempUnit: "CELSIUS",
    nutrition: null,
    estimatedNutrition: null,
    course: null,
    equipment: ["20 cm square tin"],
    sourceName: null,
    notes: "Keeps 3 days. Reheat at 150°C.",
    ingredients: [
      { name: "plain flour", quantity: 200, unit: "g", note: null },
      { name: "milk", quantity: 250, unit: "ml", note: null },
      { name: "butter", quantity: 100, unit: "g", note: "softened" },
      { name: "eggs", quantity: 2, unit: null, note: null },
      { name: "baking soda", quantity: 1, unit: "tsp", note: null },
      { name: "salt", quantity: 5, unit: "g", note: null },
    ],
    instructions: [
      "Heat the oven to 180°C.",
      "Bake 35 minutes in a 20 cm tin.",
    ],
    tags: [],
    confidence: "high",
  };

  it("saves Fahrenheit, US amounts and US lengths", () => {
    const recipe = toExtractedRecipe(card as never);

    expect(recipe.ovenTemp).toBe(350);
    expect(recipe.ovenTempUnit).toBe("FAHRENHEIT");
    expect(
      recipe.ingredients.map((i) =>
        formatAmount(i.quantity ?? null, i.unit ?? null),
      ),
    ).toEqual(["1 2/3 cups", "1 cup", "7 tbsp", "2", "1 tsp", "3/4 tsp"]);
    expect(recipe.instructions).toEqual([
      "Heat the oven to 350°F.",
      "Bake 35 minutes in an 8-inch tin.",
    ]);
    expect(recipe.equipment).toEqual(["8-inch square tin"]);
    expect(recipe.notes).toBe("Keeps 3 days. Reheat at 300°F.");
  });

  it("leaves a card that was already American exactly as it was", () => {
    const recipe = toExtractedRecipe({
      ...card,
      ovenTemp: 375,
      ovenTempUnit: "FAHRENHEIT",
      equipment: ["9x13 baking dish"],
      notes: null,
      ingredients: [{ name: "flour", quantity: 2, unit: "cups", note: null }],
      instructions: ["Bake at 375°F."],
    } as never);

    expect(recipe.ovenTemp).toBe(375);
    expect(recipe.ovenTempUnit).toBe("FAHRENHEIT");
    expect(recipe.ingredients[0]).toMatchObject({ quantity: 2, unit: "cups" });
    expect(recipe.instructions).toEqual(["Bake at 375°F."]);
  });

  it("still drops an oven temperature that cannot be one", () => {
    const recipe = toExtractedRecipe({
      ...card,
      ovenTemp: 900,
      ovenTempUnit: "CELSIUS",
    } as never);

    expect(recipe.ovenTemp).toBeNull();
    expect(recipe.ovenTempUnit).toBeNull();
  });
});

describe("keeping a card as written", () => {
  const card = {
    title: "Sticky Toffee Pudding",
    description: null,
    servings: 8,
    yieldNote: null,
    prepMinutes: 20,
    cookMinutes: 35,
    restMinutes: null,
    ovenTemp: 180,
    ovenTempUnit: "CELSIUS",
    nutrition: null,
    estimatedNutrition: null,
    course: null,
    equipment: ["20 cm square tin"],
    sourceName: null,
    notes: "Reheat at 150°C.",
    ingredients: [
      { name: "plain flour", quantity: 200, unit: "g", note: null },
      { name: "milk", quantity: 250, unit: "ml", note: null },
    ],
    instructions: ["Heat the oven to 180°C.", "Bake in a 20 cm tin."],
    tags: [],
    confidence: "high",
  };

  it("saves Celsius, grams, millilitres and centimetres untouched", () => {
    const recipe = toExtractedRecipe(card as never, "AS_WRITTEN");

    expect(recipe.ovenTemp).toBe(180);
    expect(recipe.ovenTempUnit).toBe("CELSIUS");
    expect(recipe.ingredients).toMatchObject([
      { quantity: 200, unit: "g" },
      { quantity: 250, unit: "ml" },
    ]);
    expect(recipe.instructions).toEqual([
      "Heat the oven to 180°C.",
      "Bake in a 20 cm tin.",
    ]);
    expect(recipe.equipment).toEqual(["20 cm square tin"]);
    expect(recipe.notes).toBe("Reheat at 150°C.");
  });

  it("still drops an oven temperature that cannot be one", () => {
    const recipe = toExtractedRecipe(
      { ...card, ovenTemp: 900 } as never,
      "AS_WRITTEN",
    );
    expect(recipe.ovenTemp).toBeNull();
  });

  it("converts unless told otherwise, and reads the choice strictly", () => {
    expect(toExtractedRecipe(card as never).ovenTemp).toBe(350);
    expect(parseUnitSystem("AS_WRITTEN")).toBe("AS_WRITTEN");
    expect(parseUnitSystem("US")).toBe("US");
    for (const junk of [undefined, null, "metric", 1, "as_written"]) {
      expect(parseUnitSystem(junk)).toBe("US");
    }
  });
});

describe("the card's own American measure", () => {
  it.each([
    ["1.5 tablespoons", { quantity: 1.5, unit: "tbsp" }],
    ["0.5 cup", { quantity: 0.5, unit: "cup" }],
    ["2.5 cups", { quantity: 2.5, unit: "cups" }],
    ["2 tablespoons", { quantity: 2, unit: "tbsp" }],
    ["1 teaspoon", { quantity: 1, unit: "tsp" }],
    ["(2.5 teaspoons)", { quantity: 2.5, unit: "tsp" }],
    ["about 1/2 cup", { quantity: 0.5, unit: "cup" }],
    ["1 1/2 tsp", { quantity: 1.5, unit: "tsp" }],
  ])("reads %s", (note, expected) => {
    expect(glossedAmount(note)).toEqual(expected);
  });

  it.each([
    "at room temperature",
    "softened, cut in cubes",
    "2 tablespoons, melted",
    "for the dough",
    "",
    null,
  ])("does not read %j as a measure", (note) => {
    expect(glossedAmount(note)).toBeNull();
  });

  const card = {
    title: "Milk Bread",
    description: null,
    servings: 8,
    yieldNote: null,
    prepMinutes: null,
    cookMinutes: null,
    restMinutes: null,
    ovenTemp: null,
    ovenTempUnit: null,
    nutrition: null,
    estimatedNutrition: null,
    course: null,
    equipment: [],
    sourceName: null,
    notes: null,
    instructions: ["Mix."],
    tags: [],
    confidence: "high",
  };

  it("uses it instead of converting the metric amount, and drops the note", () => {
    const recipe = toExtractedRecipe({
      ...card,
      ingredients: [
        { name: "salt", quantity: 10, unit: "g", note: "1 teaspoon" },
        { name: "flour", quantity: 15, unit: "g", note: "1.5 tablespoons" },
        { name: "milk", quantity: 100, unit: "ml", note: "0.5 cup" },
      ],
    } as never);

    expect(recipe.ingredients).toMatchObject([
      { name: "salt", quantity: 1, unit: "tsp", note: null },
      { name: "flour", quantity: 1.5, unit: "tbsp", note: null },
      { name: "milk", quantity: 0.5, unit: "cup", note: null },
    ]);
  });

  it("leaves an ingredient already in cups alone, note and all", () => {
    const recipe = toExtractedRecipe({
      ...card,
      ingredients: [
        { name: "flour", quantity: 2.5, unit: "cups", note: "2.5 cups" },
      ],
    } as never);

    expect(recipe.ingredients[0]).toMatchObject({
      quantity: 2.5,
      unit: "cups",
      note: "2.5 cups",
    });
  });

  it("does not use it when the card is kept as written", () => {
    const recipe = toExtractedRecipe(
      {
        ...card,
        ingredients: [
          { name: "salt", quantity: 10, unit: "g", note: "1 teaspoon" },
        ],
      } as never,
      "AS_WRITTEN",
    );

    expect(recipe.ingredients[0]).toMatchObject({
      quantity: 10,
      unit: "g",
      note: "1 teaspoon",
    });
  });
});
