import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { MAX_PERSON_NAME, renameSelf } from "@/lib/household";

import { makeHousehold, makeUser, resetDatabase } from "./support/db";

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("renameSelf", () => {
  let householdId: string;
  let userId: string;

  beforeEach(async () => {
    await resetDatabase();
    ({ householdId, userId } = await makeHousehold("Ours"));
  });

  afterAll(async () => {
    await resetDatabase();
    await prisma.$disconnect();
  });

  const nameOf = async (id: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { id } })).name;

  it("saves the trimmed name on the caller's own row", async () => {
    expect(await renameSelf(userId, "  Dana  ")).toBe("Dana");
    expect(await nameOf(userId)).toBe("Dana");
  });

  it("leaves everybody else in the household alone", async () => {
    const other = await makeUser(householdId);
    await renameSelf(userId, "Dana");

    expect(await nameOf(other)).toBe("Cook");
  });

  it("does not touch the household's name", async () => {
    await renameSelf(userId, "Dana");

    const household = await prisma.household.findUniqueOrThrow({
      where: { id: householdId },
    });
    expect(household.name).toBe("Ours");
  });

  it("keeps the old name when the new one is blank", async () => {
    expect(await renameSelf(userId, "   ")).toBeNull();
    expect(await nameOf(userId)).toBe("Cook");
  });

  it("caps a very long name", async () => {
    const saved = await renameSelf(userId, "x".repeat(MAX_PERSON_NAME + 40));
    expect(saved).toHaveLength(MAX_PERSON_NAME);
  });
});
