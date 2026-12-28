import { groupBySection } from "../grocery-sections";
import { formatQuantity } from "../quantity";
import type { GroceryLine } from "../grocery";

/** "2 tbsp", "400 g", "3", "a big bag", or "" when there is no amount. */
export function formatAmount(line: GroceryLine): string {
  // A hand-written amount is shown exactly as typed. It never had a number to
  // format and nothing has scaled it, so formatting it would only be a chance
  // to change what somebody wrote.
  if (line.amountLabel) return line.amountLabel;
  if (line.quantity == null) return "";
  // Fractions read as fractions on a shopping list too - "1/2 lb" rather than
  // "0.5 lb" - including in the text message, which is the version somebody
  // reads one-handed in a shop.
  const amount = formatQuantity(line.quantity);
  if (!line.unit) return amount;
  // A pack size is a unit that starts with its own number: two of "5 oz" is
  // "2 (5 oz)", because "2 5 oz" reads as a typo for 25 or 2.5.
  const pack = /^(\d[\d./]*(?: \d[\d./]*)?[ -]?[a-z]+\.?)( .+)?$/i.exec(
    line.unit,
  );
  if (pack) return `${amount} (${pack[1]})${pack[2] ?? ""}`;
  return `${amount} ${line.unit}`;
}

/**
 * The list as text, for pasting into a notes app or a shop's list importer.
 *
 * Grouped by aisle like the on-screen list, because this is the version that
 * actually goes round the shop - a flat alphabetical run sends you from flour
 * to lamb to lemons to milk. Headings are plain text with a blank line between
 * groups, which every notes app renders sensibly and no list importer chokes
 * on.
 */
export function formatAsPlainText(lines: GroceryLine[]): string {
  return groupBySection(lines)
    .map((section) => {
      const items = section.items.map((line) => {
        const amount = formatAmount(line);
        return amount ? `${amount} ${line.name}` : line.name;
      });
      return [`${section.label}:`, ...items].join("\n");
    })
    .join("\n\n");
}
