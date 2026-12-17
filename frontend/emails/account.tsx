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
        Enter this 8-digit code in <strong>My profile</strong> in Product Tree. It expires in 10
        minutes.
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
