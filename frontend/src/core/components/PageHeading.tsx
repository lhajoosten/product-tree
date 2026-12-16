import { useEffect, useRef } from "react";

export function PageHeading({
  children,
  focus = false,
  title = `${children} · Product Tree`,
}: {
  children: string;
  focus?: boolean;
  title?: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) heading.current?.focus({ preventScroll: true });
  }, [focus]);
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);

  return (
    <h1 ref={heading} tabIndex={-1} className="w-fit rounded-sm text-2xl font-semibold sm:text-3xl">
      {children}
    </h1>
  );
}
