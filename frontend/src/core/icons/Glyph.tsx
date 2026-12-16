const paths = {
  box: "M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5",
  chef: "M5 15a5 5 0 0 1 2-10 6 6 0 0 1 10 0 5 5 0 0 1 2 10v6H5z M5 17h14",
  leaf: "M20 3C14 7 3 2 4 14a7 7 0 0 0 11 5c6-3 6-10 5-16z M3 22l11-11",
  code: "M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18",
  star: "M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z",
  book: "M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15",
  epic: "M14 2 3 14h8l-1 8 11-13h-8z",
  feature: "m12 2 10 5-10 5L2 7z M2 12l10 5 10-5 M2 17l10 5 10-5",
  task: "M4 4h16v16H4z M8 12l3 3 5-6",
  pbi: "M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h3",
  unscheduled: "M3 4h18v16H3z M7 2v4 M17 2v4 M3 9h18 M9 15h6",
  right: "m9 6 6 6-6 6",
  collapse: "m6 3 6 6 6-6M6 21l6-6 6 6",
};
export function Glyph({ icon }: { icon: keyof typeof paths }) {
  return (
    <svg
      data-icon={icon}
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d={paths[icon]} />
    </svg>
  );
}
