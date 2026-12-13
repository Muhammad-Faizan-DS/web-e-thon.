import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";

export const metadata: Metadata = {
  title: "Terms",
  description: "The terms for using Fairmark to set, sit and review online exams.",
};

export default function Terms() {
  return (
    <LegalPage title="Terms" updated="13 December 2026">
      <p>
        Fairmark was built for the Technoverse 5.0 Web-e-Thon at COMSATS Lahore. By signing in you agree to these terms and to your institution&apos;s
        own exam rules, which take priority where they differ.
      </p>
      <h2>Your account</h2>
      <ul>
        <li>Accounts are created by your institution. Keep your password and activation keys to yourself.</li>
        <li>Each activation key is personal and starts one attempt.</li>
      </ul>
      <h2>Sitting an exam</h2>
      <ul>
        <li>The server keeps the time. Your device clock does not change your deadline.</li>
        <li>
          Before an exam starts you are told what is observed. Observations are reviewed by a person, and you can explain what happened.
        </li>
        <li>Questions are for this exam only. Do not copy, record or share them.</li>
      </ul>
      <h2>Results</h2>
      <p>
        Marks come from your examiner. A result is final once published, unless your institution accepts a dispute or a re-attempt request.
      </p>
      <h2>Availability</h2>
      <p>
        Fairmark is provided as is. Answers are kept on your device if the connection drops and sent when it returns, but no service can
        promise to never be interrupted. Report problems to your examiner as soon as they happen.
      </p>
    </LegalPage>
  );
}
