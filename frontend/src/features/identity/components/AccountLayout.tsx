import type { ReactNode } from "react";

import tree from "../../../assets/product-tree.svg";

export function AccountLayout({
  children,
  illustrated = true,
}: {
  children: ReactNode;
  illustrated?: boolean;
}) {
  return (
    <div className="sign-in">
      <div className="sign-in-panel">{children}</div>
      {illustrated && (
        <img
          className="hidden min-[920px]:block h-full w-full object-contain"
          src={tree}
          alt="Product → Release → Epic → Feature → Story → Task"
        />
      )}
    </div>
  );
}
