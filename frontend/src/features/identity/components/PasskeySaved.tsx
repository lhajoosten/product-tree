import { Link } from "@tanstack/react-router";
import { PageHeading } from "../../../core/components/PageHeading";
import { AccountLayout } from "./AccountLayout";
import { SignInAction } from "./SignIn";

export function PasskeySaved({ replacement = false }: { replacement?: boolean }) {
  return (
    <AccountLayout>
      <div
        aria-hidden="true"
        className="mb-5 grid size-11 place-items-center rounded-full bg-[#e2f3eb] text-xl text-[#075e48]"
      >
        ✓
      </div>
      <PageHeading focus>{replacement ? "Passkey replaced" : "Passkey saved"}</PageHeading>
      <p className="mt-3 mb-7 text-[15px] leading-relaxed text-slate-600">
        {replacement
          ? "Your previous passkeys no longer work. All sessions have ended. Sign in with your new passkey to continue."
          : "Sign in with the passkey you just created to open your workspace."}
      </p>
      <SignInAction saved />
      {!replacement && (
        <Link
          to="/recover"
          className="block py-2 text-center text-sm font-medium text-teal-900 hover:underline"
        >
          Can’t use your passkey?
        </Link>
      )}
    </AccountLayout>
  );
}
