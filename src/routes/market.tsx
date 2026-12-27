import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { DeskFrame } from "@/components/desk-frame";
import { MarketInsight } from "@/components/market-dashboard";
import { MarketShare } from "@/components/market-share";
import { marketForOffice } from "@/lib/market.places";

export const Route = createFileRoute("/market")({
  component: MarketPage,
  head: () => ({
    meta: [{ title: "Market Analytics · Lee Hub" }],
  }),
});

function MarketPage() {
  const [view, setView] = useState<"insight" | "share">("insight");
  return (
    <DeskFrame section="market">
      {(snap) => (
        <div>
          <div className="mb-5 inline-flex rounded-xl bg-white p-1 shadow-card">
            {([
              ["insight", "Market insight"],
              ["share", "Market share"],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={
                  view === id
                    ? "rounded-lg bg-ink px-3 py-2 text-sm font-semibold text-white"
                    : "rounded-lg px-3 py-2 text-sm font-medium text-muted transition duration-150 hover:bg-paper hover:text-ink"
                }
              >
                {label}
              </button>
            ))}
          </div>
          {view === "share" ? (
            <MarketShare isAdmin={snap.member.role === "admin"} homeMarket={marketForOffice(snap.member.office)} />
          ) : (
            <MarketInsight isAdmin={snap.member.role === "admin"} homeMarket={marketForOffice(snap.member.office)} />
          )}
        </div>
      )}
    </DeskFrame>
  );
}
