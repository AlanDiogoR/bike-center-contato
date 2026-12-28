import type { Metadata } from "next";
import { OptOutForm } from "@/components/OptOutForm";
import { store } from "@/lib/links";

export const metadata: Metadata = {
  title: `Sair da lista VIP | ${store.name}`,
  description:
    "Solicite a remoção do seu WhatsApp da lista VIP da Bike Center Fartura.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function SairPage() {
  return (
    <main className="relative min-h-screen bg-paper text-ink">
      <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
        <header className="mb-6 text-center">
          <p className="font-display text-xs uppercase tracking-[0.18em] text-[#9a3412]">
            {store.name}
          </p>
          <h1 className="mt-1 font-display text-3xl uppercase leading-tight text-ink">
            Sair da lista VIP
          </h1>
        </header>
        <OptOutForm />
      </div>
    </main>
  );
}
