import { describe, expect, test } from "bun:test";
import { db } from "../../src/db";
import { account, user } from "../../src/db/schema";
import {
  getGoogleAccessOptions,
  getGoogleAccount,
} from "../../src/services/google-account";

async function makeUser() {
  const [u] = await db
    .insert(user)
    .values({
      id: crypto.randomUUID(),
      name: "Google Account Test",
      email: `google-account-${crypto.randomUUID()}@example.com`,
    })
    .returning();
  return u;
}

describe("google-account service", () => {
  test("returns null / empty options when the user has no Google account", async () => {
    const u = await makeUser();
    await db.insert(account).values({
      id: crypto.randomUUID(),
      userId: u.id,
      accountId: "cred",
      providerId: "credential",
    });
    expect(await getGoogleAccount(u.id)).toBeNull();
    expect(await getGoogleAccessOptions(u.id)).toEqual({
      accountRecord: undefined,
      accessToken: undefined,
    });
  });

  test("returns the Google account and its access token", async () => {
    const u = await makeUser();
    await db.insert(account).values({
      id: crypto.randomUUID(),
      userId: u.id,
      accountId: "g-1",
      providerId: "google",
      accessToken: "tok-1",
    });
    const found = await getGoogleAccount(u.id);
    expect(found?.providerId).toBe("google");
    const opts = await getGoogleAccessOptions(u.id);
    expect(opts.accountRecord?.id).toBe(found?.id);
    expect(opts.accessToken).toBe("tok-1");
  });

  test("treats an empty access token as absent", async () => {
    const u = await makeUser();
    await db.insert(account).values({
      id: crypto.randomUUID(),
      userId: u.id,
      accountId: "g-empty",
      providerId: "google",
      accessToken: "",
    });
    expect((await getGoogleAccessOptions(u.id)).accessToken).toBeUndefined();
  });
});
