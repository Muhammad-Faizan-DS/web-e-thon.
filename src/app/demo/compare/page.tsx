import type { Metadata } from "next";
import { CompareAnswers } from "@/components/demo/compare";
import { DemoHeader } from "@/components/demo/shared";

export const metadata: Metadata = {
  title: "Compare two answers",
  description: "Equivalent answers in English and Roman Urdu, marked independently. Predict the marks, then reveal them with the evidence.",
};

/** Public, no sign-in (PRD §24.16, G10). */
export default function ComparePage() {
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <DemoHeader current="compare" />
      <main id="main"><CompareAnswers /></main>
    </div>
  );
}
