import type { Metadata } from "next";
import { ModelSettings } from "@/components/settings/models";

export const metadata: Metadata = { title: "AI models" };

export default function Page() {
  return <ModelSettings />;
}
