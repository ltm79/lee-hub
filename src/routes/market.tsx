import { createFileRoute } from "@tanstack/react-router";
import { DeskFrame } from "@/components/desk-frame";
import { MarketInsight } from "@/components/market-dashboard";
import { marketForOffice } from "@/lib/market.places";

export const Route = createFileRoute("/market")({
  component: MarketPage,
  head: () => ({
    meta: [{ title: "Market Analytics · Lee Hub" }],
  }),
});

function MarketPage() {
  return (
    <DeskFrame section="market">
      {(snap) => <MarketInsight isAdmin={snap.member.role === "admin"} homeMarket={marketForOffice(snap.member.office)} />}
    </DeskFrame>
  );
}
