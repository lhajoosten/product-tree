import type { FormEvent } from "react";

export const buttonClass =
  "rounded-md bg-teal-800 px-3 py-2 text-sm font-medium text-white hover:bg-teal-900 disabled:opacity-60";
export const secondaryClass =
  "rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium hover:bg-stone-100 disabled:opacity-60";
export const inputClass = "w-full rounded-md border border-stone-400 bg-white px-3 py-2 text-sm";
export const linkClass = "text-teal-800 underline underline-offset-4";

export function field(event: FormEvent<HTMLFormElement>, name: string) {
  event.preventDefault();
  const value = new FormData(event.currentTarget).get(name);
  return typeof value === "string" ? value.trim() : "";
}
