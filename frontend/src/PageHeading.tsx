export function PageHeading({ children }: { children: string }) {
  return (
    <h1 tabIndex={-1} className="w-fit rounded-sm text-2xl font-semibold sm:text-3xl">
      {children}
    </h1>
  );
}
