import { accountInput } from "./GrantCode";

export function PasswordField({ create = false }: { create?: boolean }) {
  return (
    <label className="block text-sm font-medium">
      {create ? "New password" : "Password"}
      <input
        name="password"
        className={accountInput()}
        type="password"
        autoComplete={create ? "new-password" : "current-password"}
        minLength={create ? 15 : undefined}
        maxLength={256}
        required
      />
      {create && (
        <span className="mt-1 block font-normal text-muted">
          Use at least 15 characters. A password manager can generate one for you.
        </span>
      )}
    </label>
  );
}

export function AuthenticatorField() {
  return (
    <label className="block text-sm font-medium">
      Authenticator code
      <input
        className={accountInput()}
        name="code"
        autoComplete="one-time-code"
        inputMode="numeric"
        pattern="[0-9]{6}"
        maxLength={6}
        placeholder="6-digit code"
        required
      />
    </label>
  );
}

export function formValue(data: FormData, name: string) {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}
