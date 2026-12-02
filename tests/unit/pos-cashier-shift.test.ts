import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  canSwitchWithoutPin,
  hashPosPin,
  isValidPosPinFormat,
  verifyPosPin,
} from "@/lib/pos/cashier-pin";

describe("POS quick cashier shift & PIN", () => {
  it("validates 4-6 digit numeric PIN format", () => {
    expect(isValidPosPinFormat("1234")).toBe(true);
    expect(isValidPosPinFormat("009911")).toBe(true);
    expect(isValidPosPinFormat("123")).toBe(false);
    expect(isValidPosPinFormat("1234567")).toBe(false);
    expect(isValidPosPinFormat("12ab")).toBe(false);
  });

  it("hashes and verifies cashier PIN with scrypt", () => {
    const hash = hashPosPin("2580");
    expect(hash.startsWith("v1:")).toBe(true);
    expect(hash).not.toContain("2580");
    expect(verifyPosPin("2580", hash)).toBe(true);
    expect(verifyPosPin("9999", hash)).toBe(false);
    expect(verifyPosPin("2580", null)).toBe(false);
  });

  it("blocks PIN-less switch to elevated accounts or when PIN is set", () => {
    expect(
      canSwitchWithoutPin({
        targetHasPin: true,
        targetPermissions: ["pos.sell"],
        actorPermissions: ["pos.sell", "pos.session"],
      }),
    ).toBe(false);

    expect(
      canSwitchWithoutPin({
        targetHasPin: false,
        targetPermissions: ["pos.sell", "settings.manage"],
        actorPermissions: ["pos.sell", "pos.session"],
      }),
    ).toBe(false);

    expect(
      canSwitchWithoutPin({
        targetHasPin: false,
        targetPermissions: ["pos.sell"],
        actorPermissions: ["pos.sell", "pos.session"],
      }),
    ).toBe(true);
  });

  it("wires ShiftSwitchDialog into PosShell and SessionSummaryDrawer", () => {
    const shell = readFileSync(
      resolve(process.cwd(), "src/components/pos/pos-shell.tsx"),
      "utf8",
    );
    const drawer = readFileSync(
      resolve(process.cwd(), "src/components/pos/terminal/session-summary-drawer.tsx"),
      "utf8",
    );
    expect(shell).toContain("ShiftSwitchDialog");
    expect(shell).toContain("Ganti Shift");
    expect(drawer).toContain("ShiftSwitchDialog");
    expect(drawer).toContain("Ganti Shift / Kasir");
  });
});
