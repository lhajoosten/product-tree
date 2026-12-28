import {
  type PointerEvent,
  type ReactNode,
  type Ref,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

const minimum = 345;
// A layout preference shared by inspectors until this tab reloads.
let preferredWidth: number | undefined;

function subscribe(listener: () => void) {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}

function viewportWidth() {
  return window.innerWidth;
}

type Props = {
  ref: Ref<HTMLDialogElement>;
  children: ReactNode;
  onDismiss: () => void;
};

export function ResizableInspector({ ref, children, onDismiss }: Props) {
  const id = useId();
  const viewport = useSyncExternalStore(subscribe, viewportWidth);
  const maximum = Math.max(minimum, Math.min(600, Math.floor(viewport * 0.6)));
  const [preference, setPreference] = useState(() => preferredWidth);
  const width = Math.min(maximum, preference ?? (viewport <= 1260 ? 365 : 410));
  const drag = useRef<{ pointerId: number; x: number; width: number } | null>(null);

  function resize(value?: number) {
    preferredWidth =
      value === undefined ? undefined : Math.max(minimum, Math.min(maximum, Math.round(value)));
    setPreference(preferredWidth);
  }

  function finishDrag(event: PointerEvent<HTMLInputElement>) {
    // Capture is released natively on pointerup, cancellation or removal.
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  }

  return (
    <dialog
      id={id}
      ref={ref}
      aria-labelledby="inspected-title"
      onCancel={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
          onDismiss();
        }
      }}
      style={{ width }}
      className="fixed inset-y-0 right-0 left-auto z-30 m-0 h-dvh max-h-none max-w-full overflow-y-auto overscroll-contain border-l border-divider bg-raised text-foreground shadow-2xl max-md:w-full!"
    >
      {children}
      <div
        className="fixed inset-y-0 z-20 hidden w-6 items-center justify-center md:flex"
        style={{ right: width - 12 }}
      >
        <input
          type="range"
          dir="rtl"
          aria-controls={id}
          aria-label="Inspector width"
          min={minimum}
          max={maximum}
          value={width}
          aria-valuetext={width + " pixels"}
          title="Drag or press ← and → to resize. Double-click or press Enter to reset."
          className="peer absolute inset-0 h-full w-full min-w-0 cursor-col-resize touch-none appearance-none border-0 bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus [&::-webkit-slider-thumb]:appearance-none [&::-moz-range-thumb]:opacity-0"
          onChange={(event) => resize(event.currentTarget.valueAsNumber)}
          onDoubleClick={() => resize()}
          onKeyDown={(event) => {
            if (event.altKey || event.metaKey || event.ctrlKey) return;
            if (event.key === "ArrowLeft") resize(width + 20);
            else if (event.key === "ArrowRight") resize(width - 20);
            else if (event.key === "Home") resize(minimum);
            else if (event.key === "End") resize(maximum);
            else if (event.key === "Enter") resize();
            else return;
            event.preventDefault();
            event.stopPropagation();
          }}
          onPointerDown={(event) => {
            event.preventDefault();
            if (event.button !== 0 || drag.current) return;
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { pointerId: event.pointerId, x: event.clientX, width };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (start?.pointerId === event.pointerId) resize(start.width + start.x - event.clientX);
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
        />
        <span className="pointer-events-none h-10 w-1 rounded-full bg-muted ring-2 ring-raised peer-hover:bg-action peer-focus-visible:bg-focus peer-active:bg-action" />
      </div>
    </dialog>
  );
}
