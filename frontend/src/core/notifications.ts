import { toast } from "sonner";

export function notifySuccess(message: string | undefined) {
  if (message) toast.success(message, { id: "save-confirmation", duration: 2500 });
}

export function notifyError(message: string | undefined) {
  if (message) toast.error(message);
}

export function notifyRefreshFailure(retry: () => Promise<boolean>) {
  toast.warning("Saved, but the latest data couldn't be loaded.", {
    action: {
      label: "Retry",
      onClick: () => {
        void retry();
      },
    },
  });
}
