import { createFileRoute } from "@tanstack/react-router";
import { DeskFrame } from "@/components/desk-frame";
import { TimeClock } from "@/components/time-clock";

export const Route = createFileRoute("/time")({
  component: TimePage,
  head: () => ({ meta: [{ title: "Time clock · Lee Hub" }] }),
});

function TimePage() {
  return <DeskFrame section="time">{() => <TimeClock />}</DeskFrame>;
}
