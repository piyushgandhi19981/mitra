import type { Metadata } from "next";
import { DataSettings } from "@/components/settings/data";

export const metadata: Metadata = { title: "Your data" };

export default function Page() {
  return <DataSettings />;
}
