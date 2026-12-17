import { useEffect, useRef } from "react";

export function PageHeading({
  children,
  content,
  focus = false,
  title = children,
}: {
  children: string;
  content?: React.ReactNode;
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
    <h1 ref={heading} tabIndex={-1} className="w-fit rounded-sm page-title">
      {content ?? children}
    </h1>
  );
}
