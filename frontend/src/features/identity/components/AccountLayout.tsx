import { tv } from "tailwind-variants";
import type { ReactNode } from "react";

import tree from "@/assets/product-tree.svg";

const account = tv({
  slots: {
    root: "grid min-h-dvh justify-items-center px-6 pt-36 pb-10 max-[920px]:has-[form]:pt-[116px] min-[920px]:items-center [&_h1]:text-[clamp(24px,7.4vw,32px)] [&_h1]:leading-[1.2] [&_h1]:tracking-[-0.045em]",
    panel: "w-full max-w-[374px]",
    image:
      "hidden min-[920px]:block absolute left-[52%] top-4 h-[calc(100%-32px)] w-[calc(48%-16px)] rounded-xl bg-[linear-gradient(130deg,#eff3e9,#dcece3)] object-contain",
  },
  variants: {
    illustrated: {
      true: {
        root: "min-[920px]:grid-cols-[52%_48%] min-[920px]:p-0",
        panel: "min-[920px]:mt-24 min-[920px]:mb-20",
      },
      false: { root: "min-[920px]:px-10 min-[920px]:py-[100px]" },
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
      {illustrated && (
        <img
          className={image()}
          src={tree}
          alt="Product → Release → Epic → Feature → Story → Task"
        />
      )}
    </div>
  );
}
