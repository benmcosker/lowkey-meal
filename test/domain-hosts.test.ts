import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { SITE_ORIGINS } from "@/lib/site";

/*
 * During the move from trivetbox.com to lowkeymeal.com (DOMAIN-CUTOVER.md in
 * the plans repo) both domains serve the app. Three iOS lists name hosts and
 * have to agree with each other and with the web side: a host missing from
 * `trivetHosts` is opened in Safari instead of the app, one missing from
 * WKAppBoundDomains cannot run the bridges, and one missing from the
 * entitlements loses Universal Links and saved passwords. None of them fails
 * loudly, so the test does.
 */
const ios = (path: string) =>
  readFileSync(join(process.cwd(), "ios/TrivetBox", path), "utf8");

const hosts = SITE_ORIGINS.map((o) => new URL(o).host);
const apexes = hosts.filter((h) => !h.startsWith("www."));

describe("the domains the app answers on", () => {
  it("lists both the old and the new domain on the web side", () => {
    expect(hosts).toEqual(
      expect.arrayContaining(["trivetbox.com", "lowkeymeal.com"]),
    );
  });

  it("has every host in the in-app list and the app-bound domains", () => {
    const swift = ios("TrivetBox/ContentView.swift");
    const plist = ios("Info.plist");
    for (const host of hosts) {
      expect(swift, `trivetHosts: ${host}`).toContain(`"${host}"`);
      expect(plist, `WKAppBoundDomains: ${host}`).toContain(
        `<string>${host}</string>`,
      );
    }
  });

  it("has every apex domain in Universal Links and saved passwords", () => {
    const entitlements = ios("TrivetBox/TrivetBox.entitlements");
    for (const host of apexes) {
      expect(entitlements).toContain(`<string>applinks:${host}</string>`);
      expect(entitlements).toContain(`<string>webcredentials:${host}</string>`);
    }
  });
});
