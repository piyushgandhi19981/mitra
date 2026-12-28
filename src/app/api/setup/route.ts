import packageJson from "@/../package.json";
import { registrationState } from "@/server/auth/service";
import { isShared, setupComplete, setupItems } from "@/server/env";
import { publicRoute } from "@/server/http/handler";
import type { SetupView } from "@/shared/types";

export const GET = publicRoute({ allowIncompleteSetup: true }, async (): Promise<SetupView> => {
  const ready = setupComplete();
  return {
    ready,
    missing: setupItems().filter((item) => !item.ok).map((item) => item.id),
    registration: ready ? await registrationState() : "first_run",
    needsSetupCode: isShared(),
    version: packageJson.version,
  };
});
