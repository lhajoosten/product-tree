import { useEffect, useRef } from "react";

export function PageHeading({ children, focus = false }: { children: string; focus?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) heading.current?.focus({ preventScroll: true });
  }, [focus]);
  return (
    <h1 ref={heading} tabIndex={-1} className="w-fit rounded-sm text-2xl font-semibold sm:text-3xl">
      {children}
    </h1>
  );
}
