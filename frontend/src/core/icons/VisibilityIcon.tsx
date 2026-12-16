import { Eye, EyeOff } from "lucide-react";
export function VisibilityIcon({ visible }: { visible: boolean }) {
  const Icon = visible ? EyeOff : Eye;
  return <Icon size={20} aria-hidden="true" strokeWidth={1.7} />;
}
