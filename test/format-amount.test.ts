import { describe, expect, it } from "vitest";

import { formatAmount } from "@/lib/shopping/format";

const line = (quantity: number | null, unit: string | null) => ({
  name: "baby spinach",
  quantity,
  unit,
  fromRecipes: [],
  recipeId: null,
});

describe("formatAmount with a pack size for a unit", () => {
  it.each([
    [2, "5 oz", "2 (5 oz)"],
    [2, "10 oz pkgs", "2 (10 oz) pkgs"],
    [1, "14.5-oz can", "1 (14.5-oz) can"],
    [2, "(2 oz)", "2 (2 oz)"],
    [2, "tbsp", "2 tbsp"],
    [3, null, "3"],
    [null, "5 oz", ""],
  ])("%s of %s reads %s", (quantity, unit, expected) => {
    expect(formatAmount(line(quantity, unit))).toBe(expected);
  });
});
