import type { Rules } from "../../kernel/index.ts";
import { parseDecimal } from "../domain/holdings.ts";

export const treasuryRules: Rules = {
  asset: {
    validate({ costBasisAt, costBasisQuantity, costBasisAmount }) {
      if (costBasisAt === undefined && costBasisQuantity === undefined && costBasisAmount === undefined) return;
      if (!costBasisAt || costBasisQuantity === undefined || costBasisAmount === undefined)
        throw new Error("INVALID_FIELD:costBasis");
      if ((parseDecimal(costBasisQuantity) ?? 0n) <= 0n) throw new Error("INVALID_FIELD:costBasisQuantity");
    },
  },
  walletEntry: {
    serverManaged: (data) => data.costSourceId !== undefined,
    validate({ costKind, costQuantity, costAmount, costSourceId, assetId, mode, quantity }) {
      if (!costKind) {
        if (costQuantity !== undefined || costAmount !== undefined || costSourceId !== undefined)
          throw new Error("REQUIRED:costKind");
        return;
      }
      if (!assetId || mode !== "delta") throw new Error("INVALID_FIELD:costKind");
      if (costQuantity !== undefined && (parseDecimal(costQuantity) ?? 0n) <= 0n)
        throw new Error("INVALID_FIELD:costQuantity");
      if (costSourceId !== undefined || costKind === "yield") {
        if (quantity !== "0") throw new Error("INVALID_FIELD:quantity");
        if (!costQuantity) throw new Error("REQUIRED:costQuantity");
        if (costSourceId !== undefined && !costSourceId.trim()) throw new Error("INVALID_FIELD:costSourceId");
        if (costKind === "sell") throw new Error("INVALID_FIELD:costKind");
      } else {
        const delta = parseDecimal(quantity)!;
        if (costKind === "buy" ? delta <= 0n : delta >= 0n) throw new Error("INVALID_FIELD:quantity");
      }
      if (costKind === "buy" && costAmount === undefined) throw new Error("REQUIRED:costAmount");
      if (costKind === "yield" && parseDecimal(costAmount ?? "") !== 0n)
        throw new Error("INVALID_FIELD:costAmount");
      if (costKind === "sell" && costAmount !== undefined) throw new Error("INVALID_FIELD:costAmount");
    },
  },
};
