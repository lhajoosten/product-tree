import * as React from "react";
import { Body, Container, Head, Heading, Hr, Html, Preview, Section, Text } from "react-email";

function AccountEmail({
  title,
  preview,
  children,
}: {
  title: string;
  preview: string;
  children: React.ReactNode;
}) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{preview}</Preview>
      <Body
        style={{
          backgroundColor: "#edf4f1",
          fontFamily: "Arial, Helvetica, sans-serif",
          color: "#172f36",
          margin: 0,
          padding: "32px 12px",
        }}
      >
        <Container
          style={{
            maxWidth: "520px",
            backgroundColor: "#ffffff",
            borderRadius: "16px",
            borderTop: "5px solid #11675c",
            padding: "28px",
          }}
        >
          <Text style={{ fontWeight: 700, fontSize: "18px", color: "#11675c", margin: "0 0 32px" }}>
            Product Tree
          </Text>
          <Heading
            as="h1"
            style={{
              fontSize: "26px",
              lineHeight: "32px",
              letterSpacing: "-0.6px",
              margin: "0 0 16px",
            }}
          >
            {title}
          </Heading>
          {children}
          <Hr style={{ borderColor: "#dae6e3", margin: "28px 0 16px" }} />
          <Text style={{ fontSize: "13px", lineHeight: "20px", color: "#52686d", margin: 0 }}>
            Product Tree · Account security
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

const paragraph = { fontSize: "16px", lineHeight: "24px", margin: "12px 0" };

export function VerifyEmail({ code }: { code: string }) {
  return (
    <AccountEmail title="Verify your email" preview="Your verification code expires in 10 minutes.">
      <Text style={paragraph}>
        Enter this 8-digit code where you requested it in Product Tree. It expires in 10 minutes.
      </Text>
      <Section
        style={{
          backgroundColor: "#e5f6ef",
          borderRadius: "10px",
          padding: "18px 12px",
          margin: "20px 0",
          tableLayout: "fixed",
          width: "100%",
        }}
      >
        <Text
          style={{
            fontFamily: "Consolas, monospace",
            fontSize: "26px",
            lineHeight: "34px",
            fontWeight: 700,
            letterSpacing: "2px",
            textAlign: "center",
            color: "#104b41",
            margin: 0,
          }}
        >
          {code}
        </Text>
      </Section>
      <Text style={paragraph}>
        Keep this code private. If you didn’t request it, you can ignore this email.
      </Text>
    </AccountEmail>
  );
}

export function EmailChanged() {
  return (
    <AccountEmail
      title="Your email address changed"
      preview="A new email address was verified for your Product Tree account."
    >
      <Text style={paragraph}>
        Your Product Tree account now uses a different verified email address for recovery.
      </Text>
      <Text style={paragraph}>
        If you made this change, you’re all set. Otherwise,{" "}
        <strong>contact your deployment operator immediately</strong> to protect your account.
      </Text>
    </AccountEmail>
  );
}

export function ResetPassword({ link }: { link: string }) {
  return (
    <AccountEmail title="Reset your password" preview="Your link expires in 15 minutes.">
      <Text style={paragraph}>
        Use your authenticator app and this link to choose a new password. The link expires in 15
        minutes.
      </Text>
      <Text style={paragraph}>
        <a href={link}>Reset password</a>
      </Text>
      <Text style={paragraph}>
        Keep this link private. If you didn’t request a reset, ignore this email.
      </Text>
    </AccountEmail>
  );
}

export function PasswordChanged() {
  return (
    <AccountEmail title="Your password changed" preview="We signed you out on all devices.">
      <Text style={paragraph}>
        Your Product Tree password was reset. We signed you out on all devices. Your authenticator
        and passkeys still work.
      </Text>
      <Text style={paragraph}>
        If this wasn’t you, contact the person who runs Product Tree for your team immediately.
      </Text>
    </AccountEmail>
  );
}

export function RecoverAccount({ link }: { link: string }) {
  return (
    <AccountEmail
      title="Recover your account"
      preview="Use an unused recovery code within 15 minutes."
    >
      <Text style={paragraph}>
        Open this link within 15 minutes and enter an unused recovery code to start replacing your
        sign-in methods.
      </Text>
      <Text style={paragraph}>
        <a href={link}>Recover account</a>
      </Text>
      <Text style={paragraph}>
        Keep this link and your codes private. If you didn’t request recovery, ignore this email.
      </Text>
    </AccountEmail>
  );
}

export function WorkspaceInvitation({ link }: { link: string }) {
  return (
    <AccountEmail
      title="You’re invited to Product Tree"
      preview="Review your workspace invitation within one hour."
    >
      <Text style={paragraph}>
        Review the workspace and your role before joining. You can sign in or set up an account
        using this email address.
      </Text>
      <Text style={paragraph}>
        <a href={link}>Review invitation</a>
      </Text>
      <Text style={paragraph}>
        This private link expires in one hour. Don’t forward it. If you weren’t expecting an
        invitation, you can ignore this email.
      </Text>
    </AccountEmail>
  );
}
