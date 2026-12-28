import type { Metadata } from "next";
import { Suspense } from "react";
import { FilesPage } from "@/components/pages/files";

export const metadata: Metadata = { title: "Files" };

export default function Page() {
  return <Suspense><FilesPage /></Suspense>;
}
