import { QRCodeSVG } from "qrcode.react";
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

export function PasswordSetupFields({ email, secret }: { email: string; secret: string }) {
  const uri =
    "otpauth://totp/Product%20Tree:" +
    encodeURIComponent(email) +
    "?secret=" +
    secret +
    "&issuer=Product%20Tree";
  return (
    <>
      <input type="hidden" name="username" autoComplete="username" value={email} />
      <PasswordField create />
      <div className="space-y-2 text-sm">
        <h3 className="font-semibold">Connect your authenticator app</h3>
        <p>
          Scan this QR code for <strong className="wrap-anywhere">{email}</strong> and enter the
          code from your app within five minutes.
        </p>
        <QRCodeSVG value={uri} size={192} marginSize={4} title="Authenticator setup QR code" />
        <details>
          <summary className="cursor-pointer text-link">Enter a setup key manually</summary>
          <p className="my-2">Choose a time-based key in your app. Keep this key private.</p>
          <code className="break-all select-all">{secret}</code>
        </details>
      </div>
      <AuthenticatorField />
    </>
  );
}
