import { ROLES } from "@greenhouse/contract/constants";
import type { Role } from "@greenhouse/contract";
import { createContext, useContext } from "react";

export interface Me { username: string; role: Role }
export const SessionContext = createContext<Me | null>(null);
export const useMe = () => useContext(SessionContext)!;
export function useCan(needed: Role): boolean {
  return ROLES.indexOf(useMe().role) >= ROLES.indexOf(needed);
}
