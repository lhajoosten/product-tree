import { tv } from "tailwind-variants";
import { Spinner } from "@/core/ui/Button";
import { useId } from "react";
import type { CardBackground } from "@/api/generated/types.gen";
import { zCardBackground } from "@/api/generated/zod.gen";

import mountains from "@/features/products/assets/mountains.svg";
import dunes from "@/features/products/assets/dunes.svg";
import coast from "@/features/products/assets/coast.svg";

const card = tv({
  slots: {
    root: "relative isolate mb-1.5 block aspect-[2/1] overflow-hidden rounded-md bg-[#164d43] ring-offset-2 ring-offset-surface peer-checked:ring-2 peer-checked:ring-focus peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-focus",
    artwork: "absolute inset-0 -z-10 size-full",
    overlay: "absolute inset-0 grid place-items-center bg-black/40 text-white",
  },
});
const illustrations = { mountains, coast, dunes };

export function Artwork({ background }: { background: CardBackground }) {
  const { artwork } = card();
  if (background === "blank") return null;
  return (
    <img alt="" data-artwork={background} className={artwork()} src={illustrations[background]} />
  );
}

export function BackgroundPicker({
  value,
  choose,
  disabled = false,
  pending,
}: {
  value: CardBackground;
  choose: (value: CardBackground) => void;
  disabled?: boolean;
  pending?: string;
}) {
  const group = useId();
  const { root, overlay } = card();
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-2 text-sm font-medium">Card background</legend>
      <div className="grid max-w-md grid-cols-2 gap-2 min-[410px]:grid-cols-4">
        {zCardBackground.options.map((option) => (
          <label
            key={option}
            className="relative cursor-pointer text-center text-xs has-disabled:cursor-wait"
          >
            <input
              className="peer sr-only"
              type="radio"
              name={group}
              value={option}
              checked={value === option}
              onChange={() => choose(option)}
            />
            <span className={root()}>
              <Artwork background={option} />
              {pending === option && (
                <span className={overlay()}>
                  <Spinner />
                </span>
              )}
            </span>
            <span className="peer-checked:font-semibold peer-checked:text-action">
              {option[0].toUpperCase() + option.slice(1)}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
