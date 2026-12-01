import { describe, expect, it } from "vitest";
import {
  readRememberedChoice,
  rememberedChoiceKey,
  writeRememberedChoice,
} from "@/components/blocks/use-remembered-choice";

function memoryStorage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("pilihan terakhir form harian", () => {
  it("kunci dipisah per perusahaan/pengguna dan jenis form", () => {
    expect(rememberedChoiceKey("c1:u1", "receipt.warehouse")).toBe(
      "bisa.choice.c1:u1.receipt.warehouse",
    );
    expect(rememberedChoiceKey(undefined, "payment.receivable.account")).toBe(
      "bisa.choice.payment.receivable.account",
    );
  });

  it("hanya memakai id yang masih ada di daftar opsi", () => {
    const storage = memoryStorage({ "bisa.choice.receipt.warehouse": "w2" });
    expect(readRememberedChoice("bisa.choice.receipt.warehouse", ["w1", "w2"], storage)).toBe("w2");
    expect(readRememberedChoice("bisa.choice.receipt.warehouse", ["w1"], storage)).toBeNull();
  });

  it("menulis pilihan tanpa melempar saat storage tidak tersedia", () => {
    const storage = memoryStorage();
    writeRememberedChoice("bisa.choice.k", "v1", storage);
    expect(storage.getItem("bisa.choice.k")).toBe("v1");
    expect(() => writeRememberedChoice("bisa.choice.k", "v2", null)).not.toThrow();
    expect(readRememberedChoice("bisa.choice.k", ["v1"], null)).toBeNull();
  });
});
