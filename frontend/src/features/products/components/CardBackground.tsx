import { Spinner } from "../../../core/components/Button";
import { useId } from "react";
import type { CardBackground } from "../../../api/generated/types.gen";
import { zCardBackground } from "../../../api/generated/zod.gen";

const artwork = "absolute inset-0 -z-10 size-full";
const mountains = {
  sky:
    artwork +
    " bg-[radial-gradient(ellipse_at_70%_58%,#e8fff1_4%,transparent_43%),linear-gradient(173deg,#13483e_1%,#409886_32%,#8fe2b5_63%,#b8f2d6)]",
  sun: "absolute left-[66%] top-[24%] h-[19.5%] aspect-square rounded-[100%] bg-[#fffbd9] shadow-[0_0_17px_#e8fff1]",
  peak: "absolute inset-0 bg-[#489d8a] [clip-path:polygon(0_26%,6%_34%,12%_29%,19%_34%,27%_18%,32%_26%,36%_23%,46%_41%,50%_37%,60%_48%,67%_46%,73%_52%,81%_34%,84%_38%,91%_25%,100%_32%,100%_100%,0_100%)]",
  ridge:
    "absolute inset-0 bg-[#206859] [clip-path:polygon(0_12%,10%_27%,15%_23%,31%_50%,39%_39%,43%_42%,55%_61%,66%_55%,71%_57%,77%_47%,81%_48%,93%_33%,100%_29%,100%_100%,0_100%)]",
  shore:
    "absolute inset-0 bg-[linear-gradient(175deg,#124e46_65%,#082e2a)] [clip-path:polygon(0_33%,11%_42%,21%_37%,34%_50%,42%_52%,53%_62%,67%_70%,74%_66%,80%_60%,89%_55%,100%_41%,100%_100%,0_100%)]",
  forest:
    "absolute inset-0 bg-[linear-gradient(25deg,#082e2a_31%,transparent_75%),linear-gradient(0deg,#03081780,transparent_58%)] [clip-path:polygon(0_36%,20%_54%,32%_57%,43%_67%,60%_72%,72%_83%,91%_62%,100%_50%,100%_100%,0_100%)]",
};

export function Artwork({ background }: { background: CardBackground }) {
  if (background === "blank") return null;
  if (background === "mountains")
    return (
      <span aria-hidden="true" data-artwork={background} className={mountains.sky}>
        <span className={mountains.sun} />
        <span className={mountains.peak} />
        <span className={mountains.ridge} />
        <span className={mountains.shore} />
        <span className={mountains.forest} />
      </span>
    );
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 300 120"
      preserveAspectRatio="none"
      data-artwork={background}
      className={
        artwork +
        (background === "coast"
          ? " bg-[linear-gradient(#287395,#b2eddf_42%)]"
          : " bg-[linear-gradient(#b46660,#ffda9d_42%)]")
      }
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
            <span className="relative isolate mb-1.5 block aspect-[2/1] overflow-hidden rounded-md bg-[#164d43] ring-offset-2 peer-checked:ring-2 peer-checked:ring-teal-700 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-teal-900">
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
