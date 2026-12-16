import { useContext } from "react";
import { ListContext } from "@/features/products/lib/list-origin";
export function useListOrigin() {
  const value = useContext(ListContext);
  if (!value) throw new Error("Missing list origin");
  return value;
}
