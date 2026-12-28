import type { Metadata } from "next";
import { AuthPage } from "../auth-page";

export const metadata: Metadata = { title: "New password" };

export default function Page() {
  return <AuthPage mode="reset" />;
}
