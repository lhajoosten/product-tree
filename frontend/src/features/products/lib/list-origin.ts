import { createContext } from "react";
import type { useListNavigation } from "@/features/products/hooks/use-list-navigation";
export const ListContext = createContext<ReturnType<typeof useListNavigation> | null>(null);
