import { Spinner } from "../../../core/components/Button";
import { useId } from "react";
import type { CardBackground } from "../../../api/generated/types.gen";
import { zCardBackground } from "../../../api/generated/zod.gen";

export function Artwork({ background }: { background: CardBackground }) {
  if (background === "blank") return null;
  if (background === "mountains")
    return (
      <span aria-hidden="true" className="vista">
        <span className="sun" />
        <span className="peak" />
        <span className="ridge" />
        <span className="shore" />
        <span className="forest" />
      </span>
    );
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 300 120"
      preserveAspectRatio="none"
      className={"landscape " + background}
    >
      {background === "coast" ? (
        <>
          <circle cx="221" cy="33" r="13" fill="#fff9d6" />
          <path fill="#488e9e" d="M0 49H300V120H0z" />
          <path fill="#a2e3db" d="M188 52h57l-39 4 41 2-59 5 38-5z" />
          <path
            fill="#356579"
            d="M0 20 48 30 55 42 100 48 106 54 145 59 0 70zM300 37 269 43 257 51 238 54H300z"
          />
          <path fill="#20495e" d="M0 40 56 56 61 66 137 70 166 75 230 78 300 62V120H0z" />
          <path fill="#102f43" d="M0 54 127 72 224 87 300 74V120H0z" />
          <path
            d="M115 26q6-3 10 2 4-6 10-5m6-8q4-2 7 1 3-4 7-3"
            stroke="#234b63"
            strokeWidth="1.5"
            fill="none"
          />
        </>
      ) : (
        <>
          <circle cx="86" cy="34" r="18" fill="#fff1bc" />
          <path fill="#e2a36a" d="M0 40Q41 55 110 43T300 38V120H0z" />
          <path fill="#c47650" d="M0 54Q72 74 157 45T300 52V120H0z" />
          <path fill="#9d4e39" d="M0 33C88 38 133 94 300 46V120H0z" />
          <path fill="#693b35" d="M0 46C86 42 154 105 300 58V120H0z" />
          <path fill="#422e32" d="M0 58C116 54 161 112 300 72V120H0z" />
        </>
      )}
    </svg>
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
            <span className="card-sample relative isolate mb-1.5 block aspect-[2/1] overflow-hidden rounded-md bg-[#164d43] ring-offset-2 peer-checked:ring-2 peer-checked:ring-teal-700 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-teal-900">
              <Artwork background={option} />
              {pending === option && (
                <span className="absolute inset-0 grid place-items-center bg-black/40 text-white">
                  <Spinner />
                </span>
              )}
            </span>
            <span className="peer-checked:font-semibold peer-checked:text-teal-800">
              {option[0].toUpperCase() + option.slice(1)}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
