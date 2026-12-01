import { describe, expect, it } from "vitest";
import {
  assertFixedAssetAccountType,
  canActorSelfApproveJournal,
} from "@/lib/accounting-guards";

describe("canActorSelfApproveJournal", () => {
  it("mengizinkan pengguna berbeda untuk menyetujui draf jurnal", () => {
    expect(canActorSelfApproveJournal("accountant", "user-2", "user-1")).toBe(true);
    expect(canActorSelfApproveJournal("manager", "user-2", "user-1")).toBe(true);
  });

  it("menolak pembuat jurnal non-privileged menyetujui draf sendiri", () => {
    expect(canActorSelfApproveJournal("accountant", "user-1", "user-1")).toBe(false);
    expect(canActorSelfApproveJournal("manager", "user-1", "user-1")).toBe(false);
    expect(canActorSelfApproveJournal("viewer", "user-1", "user-1")).toBe(false);
  });

  it("mengecualikan owner dan admin agar minimarket satu toko tidak deadlock", () => {
    expect(canActorSelfApproveJournal("owner", "user-1", "user-1")).toBe(true);
    expect(canActorSelfApproveJournal("admin", "user-1", "user-1")).toBe(true);
  });
});

describe("assertFixedAssetAccountType", () => {
  it("menerima akun aktif postable dengan tipe yang sesuai", () => {
    expect(() =>
      assertFixedAssetAccountType(
        { code: "1500", name: "Aset Tetap", type: "asset", isPostable: true, isActive: true },
        "Akun aset kategori",
        "asset",
      ),
    ).not.toThrow();

    expect(() =>
      assertFixedAssetAccountType(
        { code: "6090", name: "Beban Penyusutan", type: "expense", isPostable: true, isActive: true },
        "Akun beban penyusutan kategori",
        "expense",
      ),
    ).not.toThrow();
  });

  it("menolak akun dengan tipe yang salah untuk aset tetap atau beban penyusutan", () => {
    expect(() =>
      assertFixedAssetAccountType(
        { code: "6010", name: "Beban Listrik", type: "expense", isPostable: true, isActive: true },
        "Akun aset kategori",
        "asset",
      ),
    ).toThrow(/harus bertipe aset/);

    expect(() =>
      assertFixedAssetAccountType(
        { code: "1500", name: "Aset Tetap", type: "asset", isPostable: true, isActive: true },
        "Akun beban penyusutan kategori",
        "expense",
      ),
    ).toThrow(/harus bertipe beban/);
  });

  it("menolak akun non-aktif atau header (tidak postable)", () => {
    expect(() =>
      assertFixedAssetAccountType(
        { code: "1500", name: "Aset Tetap", type: "asset", isPostable: false, isActive: true },
        "Akun aset kategori",
        "asset",
      ),
    ).toThrow(/harus akun aktif yang dapat diposting/);

    expect(() =>
      assertFixedAssetAccountType(null, "Akun aset kategori", "asset"),
    ).toThrow(/harus akun aktif yang dapat diposting/);
  });
});
