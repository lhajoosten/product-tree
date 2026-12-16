import { toast } from "sonner";

export function notifySuccess(message: string | undefined) {
  if (message) toast.success(message);
}

export function notifyError(message: string | undefined) {
  if (message) toast.error(message);
}
