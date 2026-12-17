import { requireSuccess } from "./failure";
import { updateProfileApiAccountsMePatch } from "./generated/sdk.gen";

export async function updateDisplayName(accountId: string, name: string) {
  requireSuccess(
    await updateProfileApiAccountsMePatch({
      body: { expected_account_id: accountId, name },
    }),
  );
}
