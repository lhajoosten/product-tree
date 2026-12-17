import type { Role } from "./generated/types.gen";
import { zInvitationDirectory } from "./generated/zod.gen";
import { requireSuccess } from "./failure";
import {
  listInvitationsApiWorkspacesWorkspaceIdEmailInvitationsGet,
  sendInvitationApiWorkspacesWorkspaceIdEmailInvitationsPost,
  revokeInvitationApiWorkspacesWorkspaceIdEmailInvitationsInvitationIdDelete,
  resendInvitationApiWorkspacesWorkspaceIdEmailInvitationsInvitationIdResendPost,
} from "./generated/sdk.gen";

export async function listInvitations(workspace_id: string, signal: AbortSignal) {
  const result = await listInvitationsApiWorkspacesWorkspaceIdEmailInvitationsGet({
    path: { workspace_id },
    signal,
  });
  requireSuccess(result);
  return zInvitationDirectory.parse(result.data);
}

export async function sendInvitation(workspace_id: string, email: string, role: Role) {
  requireSuccess(
    await sendInvitationApiWorkspacesWorkspaceIdEmailInvitationsPost({
      path: { workspace_id },
      body: { email, role },
    }),
  );
}

export async function changeInvitation(
  workspace_id: string,
  invitation_id: string,
  action: "resend" | "revoke",
) {
  const path = { workspace_id, invitation_id };
  if (action === "resend")
    requireSuccess(
      await resendInvitationApiWorkspacesWorkspaceIdEmailInvitationsInvitationIdResendPost({
        path,
      }),
    );
  else
    requireSuccess(
      await revokeInvitationApiWorkspacesWorkspaceIdEmailInvitationsInvitationIdDelete({ path }),
    );
}
