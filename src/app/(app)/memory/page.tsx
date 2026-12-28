import type { Metadata } from "next";
import { MemoryPage } from "@/components/pages/memory";

export const metadata: Metadata = { title: "Memory" };

export default function Page() {
  return <MemoryPage />;
}
