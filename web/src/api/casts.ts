import type { UnitID } from './types';

export function toUnitID(n: number): UnitID {
  return n as UnitID;
}

export function narrowResponse<TWire, TResult extends TWire>(data: TWire): TResult {
  return data as TResult;
}
