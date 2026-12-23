import { useEffect, useState } from "react";
import type { AnyEntity } from "../data/entities.ts";
import type { FeatureKey } from "../navigation.ts";

let pending: { key: FeatureKey; row: AnyEntity } | undefined;

export function rememberResult(key: FeatureKey, row: AnyEntity) {
  pending = { key, row };
}

// Consume only on mount, including React's development double render.
export function useDiscoveryTarget(key: FeatureKey) {
  const [row] = useState(() => pending?.key === key ? pending.row : undefined);
  useEffect(() => {
    if (pending?.row === row) pending = undefined;
  }, [row]);
  return row;
}
