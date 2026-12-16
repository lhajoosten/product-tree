import { toast } from "sonner";

export function notifySuccess(message: string | undefined) {
  if (message) toast.success(message);
}
