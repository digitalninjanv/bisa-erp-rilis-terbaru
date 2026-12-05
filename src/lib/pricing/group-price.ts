import Decimal from "decimal.js";
import { d, roundTo, type RoundDirection } from "@/lib/money";

export type GroupPriceRuleType =
  | "normal"
  | "percent"
  | "fixed"
  | "cost_markup_percent"
  | "cost_markup_fixed";

export type ActiveGroupPriceRuleType = Exclude<GroupPriceRuleType, "normal">;

export function isCostMarkupRule(type: string): boolean {
  return type === "cost_markup_percent" || type === "cost_markup_fixed";
}

/**
 * Hitung harga kelompok per satuan dasar secara terpusat:
 * - `percent` / `fixed`: penyesuaian terhadap harga jual normal (dijepit `[0, salePrice]`).
 * - `cost_markup_percent` / `cost_markup_fixed`: kenaikan dari harga beli (`costPrice`),
 *   boleh melebihi harga jual normal (`>= 0`, tanpa batas atas `salePrice`).
 */
export function computeGroupUnitPrice(input: {
  ruleType: GroupPriceRuleType;
  ruleValue: string | number;
  salePrice: string | number | Decimal;
  costPrice?: string | number | Decimal | null;
  roundingStep: number;
  roundingDirection: RoundDirection;
}): Decimal {
  const normal = d(input.salePrice);
  if (input.ruleType === "normal") return normal;

  const val = d(input.ruleValue || 0);
  if (val.lt(0)) return normal;

  if (input.ruleType === "cost_markup_percent" || input.ruleType === "cost_markup_fixed") {
    const cost = d(input.costPrice ?? 0);
    const candidate =
      input.ruleType === "cost_markup_percent"
        ? cost.mul(d(100).plus(val)).div(100)
        : cost.plus(val);
    const floored = Decimal.max(candidate, 0);
    return Decimal.max(roundTo(floored, input.roundingStep, input.roundingDirection), 0);
  }

  const candidate =
    input.ruleType === "percent"
      ? normal.mul(d(100).minus(val)).div(100)
      : val;
  const bounded = Decimal.min(Decimal.max(candidate, 0), normal);
  return Decimal.min(
    Decimal.max(roundTo(bounded, input.roundingStep, input.roundingDirection), 0),
    normal,
  );
}
