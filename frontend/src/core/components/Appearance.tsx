import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { Select } from "@/core/ui/Select";

const choices = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;
type Preference = (typeof choices)[number]["value"];

function initialPreference(): Preference {
  const initial = document.documentElement.dataset.appearance;
  return initial === "light" || initial === "dark" ? initial : "system";
}

const Appearance = createContext<{
  preference: Preference;
  choose: (choice: Preference) => void;
  theme: "light" | "dark";
} | null>(null);

export function useAppearance() {
  const value = useContext(Appearance);
  if (!value) throw new Error("Missing appearance provider");
  return value;
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState(initialPreference);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));

  useLayoutEffect(() => {
    const root = document.documentElement;
    const media =
      preference === "system" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    function apply() {
      const active = media?.matches ?? preference === "dark";
      root.classList.toggle("dark", active);
      root.dataset.appearance = preference;
      // The stylesheet takes over from the pre-paint bootstrap.
      root.style.removeProperty("color-scheme");
      setDark(active);
    }
    apply();
    media?.addEventListener("change", apply);
    return () => media?.removeEventListener("change", apply);
  }, [preference]);

  function choose(choice: Preference) {
    setPreference(choice);
    try {
      localStorage.setItem("product-tree.appearance", choice);
    } catch {
      // Preserve the choice in memory for the rest of the session.
    }
  }

  return (
    <Appearance value={{ preference, choose, theme: dark ? "dark" : "light" }}>
      {children}
    </Appearance>
  );
}

export function AppearanceSelect({ compact = false }: { compact?: boolean }) {
  const { preference, choose } = useAppearance();
  return (
    <Select
      label="Appearance"
      options={choices}
      value={preference}
      onValueChange={choose}
      variant={compact ? "compact" : "field"}
    />
  );
}
