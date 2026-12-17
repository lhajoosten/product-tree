import { tv } from "tailwind-variants";
import { useRef, type ReactNode } from "react";

import tree from "@/assets/product-tree.svg?no-inline";

const account = tv({
  slots: {
    root: "grid min-h-dvh justify-items-center px-6 pt-36 pb-10 max-[920px]:has-[form]:pt-[116px] min-[920px]:items-center [&_h1]:text-[clamp(24px,7.4vw,32px)] [&_h1]:leading-[1.2] [&_h1]:tracking-[-0.045em]",
    panel: "min-w-0 w-full max-w-[374px] wrap-anywhere",
    image:
      "hidden min-[920px]:block absolute left-[52%] top-4 h-[calc(100%-32px)] w-[calc(48%-16px)] rounded-xl cursor-pointer bg-[linear-gradient(130deg,light-dark(#eff3e9,#192d3e),light-dark(#dcece3,#103434))] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
  },
  variants: {
    illustrated: {
      true: {
        root: "min-[920px]:grid-cols-[52%_48%] min-[920px]:p-0",
        panel: "min-[920px]:mt-24 min-[920px]:mb-20",
      },
      false: {
        root: "px-4 pt-28 sm:px-10 min-[920px]:py-[100px]",
        panel:
          "max-w-[440px] self-start min-[920px]:self-center rounded-2xl border border-divider bg-raised p-5 sm:p-8 shadow-sm",
      },
    },
  },
});
export function AccountLayout({
  children,
  illustrated = true,
}: {
  children: ReactNode;
  illustrated?: boolean;
}) {
  const { root, panel, image } = account({ illustrated });
  return (
    <div className={root()} data-illustrated={illustrated}>
      <div className={panel()}>{children}</div>
      {illustrated && <TreeIllustration className={image()} />}
    </div>
  );
}

function TreeIllustration({ className }: { className: string }) {
  const highlight = useRef<HTMLImageElement>(null);

  function trace() {
    const layer = highlight.current;
    if (!layer) return;
    layer.getAnimations().forEach((animation) => animation.cancel());
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      layer.animate([{ opacity: 1 }, { opacity: 1 }], 600);
      return;
    }
    layer.animate(
      [
        { maskPosition: "120% 0", opacity: 0 },
        { opacity: 1, offset: 0.15 },
        { opacity: 1, offset: 0.85 },
        { maskPosition: "-20% 0", opacity: 0 },
      ],
      1400,
    );
  }

  return (
    <button
      type="button"
      className={className}
      aria-label="Trace Product → Release → Epic → Feature → Story → Task"
      onClick={trace}
      onPointerMove={(event) => {
        if (event.pointerType !== "mouse" || !highlight.current) return;
        const { left, width } = event.currentTarget.getBoundingClientRect();
        // The mask is twice the panel width, so its center moves opposite its position.
        highlight.current.style.maskPosition = `${100 - ((event.clientX - left) / width) * 100}% 0`;
      }}
    >
      <img
        className="absolute inset-0 size-full object-contain"
        src={tree}
        draggable={false}
        alt="Product → Release → Epic → Feature → Story → Task"
      />
      <img
        ref={highlight}
        src={tree + "#highlight"}
        alt=""
        draggable={false}
        className="absolute inset-0 size-full object-contain opacity-0 motion-safe:mask-[linear-gradient(90deg,transparent_42%,black_49%,black_51%,transparent_58%)] motion-safe:[mask-size:200%_100%] motion-safe:hover:opacity-100"
      />
    </button>
  );
}
