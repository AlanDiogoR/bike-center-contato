import type { Metadata } from "next";
import { store } from "@/lib/links";

export const metadata: Metadata = {
  title: `Admin VIP | ${store.name}`,
  description: "Área administrativa restrita.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function AdminLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <div className="min-h-screen bg-paper text-ink">{children}</div>;
}
