import type { Metadata } from "next";
import { Suspense } from "react";
import { ToolSettings } from "@/components/settings/tools";

export const metadata: Metadata = { title: "Tools" };

export default function Page() {
  return <Suspense><ToolSettings /></Suspense>;
}
