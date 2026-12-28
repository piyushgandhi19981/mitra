import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppProvider } from "@/client/app-context";
import { Shell } from "@/components/shell/shell";
import { readSession } from "@/server/auth/sessions";
import { setupComplete } from "@/server/env";
import { readSessionCookie } from "@/server/http/session-cookie";
import { userView } from "@/server/settings/service";

/** Everything below needs a signed-in user. The data itself is protected again in every API route. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!setupComplete()) redirect("/setup");
  const token = readSessionCookie(await cookies());
  const auth = token ? await readSession(token) : null;
  if (!auth) redirect("/login");
  return <AppProvider user={userView(auth.user)}><Shell>{children}</Shell></AppProvider>;
}
