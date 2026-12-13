import type { Metadata } from "next";
import { DemoHeader } from "@/components/demo/shared";
import { DemoTour } from "@/components/demo/tour";

export const metadata: Metadata = {
  title: "Try the 3-minute demo",
  description: "Answer a fictional exam, face a viva follow-up, review it as the examiner and open the student's result. No account needed.",
};

/** Public, no sign-in (PRD §24.16). A fictional exam; state stays in the visitor's tab. */
export default function DemoPage() {
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <DemoHeader current="tour" />
      <main id="main"><DemoTour /></main>
    </div>
  );
}
