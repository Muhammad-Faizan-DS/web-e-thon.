import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Fairmark stores about candidates, examiners and administrators, why, and who can see it.",
};

export default function Privacy() {
  return (
    <LegalPage title="Privacy" updated="13 December 2026">
      <p>
        Fairmark runs online exams for an institution. The institution decides who has an account and which exams they sit. This page says
        what Fairmark keeps and who can see it.
      </p>
      <h2>What is stored</h2>
      <ul>
        <li><strong>Your account:</strong> name, email, role and a hashed password. Fairmark never stores the password itself.</li>
        <li><strong>Your exam work:</strong> the questions you were given, your answers with their save times, your marks and any feedback.</li>
        <li>
          <strong>Integrity observations:</strong> events you are told about before an exam starts, such as leaving full screen, switching tabs,
          blocked pastes, developer tools or print shortcuts, and dropped connections. For pasted or inserted text only the length is kept, never
          the text.
        </li>
        <li>
          <strong>Camera checks,</strong> only on exams that say so before you start: a face count is worked out in your browser, and three small
          still frames are sent when something needs a person to look. No video is recorded.
        </li>
        <li>
          <strong>AI marking suggestions,</strong> only on exams whose examiner turns them on: when the examiner asks for a suggestion, that one
          written answer is sent to Groq&apos;s AI service with your name, email addresses and phone numbers removed. The suggestion is a draft
          your examiner checks; your mark is always their decision.
        </li>
        <li>
          <strong>A short typed viva,</strong> only on exams whose examiner turns it on: after you submit, you can answer one or two questions about
          your written answer. To write those questions, the exam question, your answer and your replies are sent to Groq&apos;s AI service with your
          name, email addresses and phone numbers removed. Your examiner reads the replies; they do not change your mark by themselves.
        </li>
        <li><strong>An audit log</strong> of administrative actions such as grading changes, so every decision can be traced.</li>
      </ul>
      <h2>Who can see it</h2>
      <p>
        Your examiner sees your work and observations for their own exams. Administrators of your institution manage accounts and review
        requests. Anyone holding your result PDF can check it is genuine on the public verify page, which shows masked details only.
      </p>
      <h2>What Fairmark does not do</h2>
      <ul>
        <li>No advertising, tracking pixels or selling of data.</li>
        <li>No automatic penalties or cheating scores. Observations are notes for a person, who decides what they mean.</li>
      </ul>
      <h2>Questions and corrections</h2>
      <p>Ask your institution&apos;s exam office. They can correct your account details or remove an account they created.</p>
    </LegalPage>
  );
}
