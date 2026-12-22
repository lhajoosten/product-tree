/** Remove OAuth callback query parameters from development server diagnostics. */
export function redactGitHubCallback(message: string) {
  return message.replace(/(\/api\/github\/oauth\/callback)\?[^\s]*/g, "$1?[redacted]");
}
