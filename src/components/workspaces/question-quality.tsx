"use client";

import { useState } from "react";

export type QualityReport = {
  choiceQuestions: number; guessScore: number;
  strategies: Array<{ name: string; detail: string; score: number; questions: number }>;
  flagged: Array<{ questionId: string; text: string; issues: string[] }>;
  lookAlikes: Array<{ questionIds: string[]; sample: string }>;
  reused: Array<{ word: string; questions: number }>;
};

/** A trick counts as a giveaway when it scores this many points above random guessing. */
const GIVEAWAY_POINTS = 15;

export const betterQuestionsPrompt = `Write multiple-choice questions on [TOPIC] for [LEVEL] students.
Rules for every question:
- Exactly one correct option and three wrong options.
- All four options about the same length and the same level of detail. The correct option must not be the longest.
- Wrong options must be believable mistakes a student who half-knows the topic would make, not obviously silly.
- Do not repeat words from the question only in the correct option.
- Do not use "all of the above", "none of the above", or words like always and never only in wrong options.
- Same grammar and punctuation in every option (no full stop only on the correct one).
- Every question uses a different scenario, different names and different numbers. Do not reuse a template.
- Vary which option is correct.
Return a CSV with columns: text, topic, difficulty (1-3), option1, option2, option3, option4, correct (1-4).`;

/** The question checker's findings for an exam (PRD §6.6): warnings for a person, never a publishing block. */
export function QuestionQuality({ report }: { report?: QualityReport }) {
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!report) return null;
  const giveaways = report.strategies.filter(({ score }) => score >= report.guessScore + GIVEAWAY_POINTS);
  const problems = giveaways.length + report.flagged.length + report.lookAlikes.length + report.reused.length;
  const shown = all ? report.flagged : report.flagged.slice(0, 6);
  return <section className="panel question-quality" aria-labelledby="quality-title">
    <h2 id="quality-title">Question checker</h2>
    {report.choiceQuestions === 0 ? <p className="muted">Add multiple-choice questions and they are checked here for patterns that give the answer away.</p>
      : problems === 0 ? <p className="notice">No giveaway patterns found in {report.choiceQuestions} multiple-choice questions.</p>
      : <p>Students spot patterns fast. These could let someone score without knowing the subject. They are warnings only: publishing is not blocked.</p>}

    {report.choiceQuestions > 0 && <>
      <h3>Tricks a student could use</h3>
      <table className="quality-tricks"><thead><tr><th scope="col">Trick</th><th scope="col">Score with it</th><th scope="col">Verdict</th></tr></thead>
        <tbody>
          <tr><td>Guess at random</td><td className="num">{report.guessScore}%</td><td className="muted">Baseline</td></tr>
          {report.strategies.map((strategy) => {
            const giveaway = strategy.score >= report.guessScore + GIVEAWAY_POINTS;
            return <tr key={strategy.name}><td>{strategy.name}<small>{strategy.detail} Applies to {strategy.questions} of {report.choiceQuestions}.</small></td>
              <td className="num">{strategy.score}%</td>
              <td><span className="quality-verdict" data-level={giveaway ? "bad" : "ok"}>{giveaway ? `Gives answers away (+${strategy.score - report.guessScore} points)` : "No better than guessing"}</span></td></tr>;
          })}
        </tbody></table>
    </>}

    {report.flagged.length > 0 && <>
      <h3>{report.flagged.length} {report.flagged.length === 1 ? "question gives" : "questions give"} the answer away</h3>
      <ul className="quality-list">{shown.map((item) => <li key={item.questionId}><strong>{item.text}</strong>
        <ul>{item.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul></li>)}</ul>
      {report.flagged.length > shown.length && <button onClick={() => setAll(true)}>Show all {report.flagged.length}</button>}
    </>}

    {report.lookAlikes.length > 0 && <>
      <h3>Look-alike questions</h3>
      <ul className="quality-list">{report.lookAlikes.slice(0, 6).map((group) => <li key={group.questionIds[0]}>
        <strong>{group.questionIds.length} versions of: {group.sample}</strong>
        <span className="muted">Same question with new numbers or near-identical wording. A paper draws different questions before repeating one of these.</span></li>)}</ul>
    </>}

    {report.reused.length > 0 && <>
      <h3>Reused demo names</h3>
      <p>{report.reused.map(({ word, questions }) => `${word} (${questions} questions)`).join(", ")}. The same made-up data across many
        questions is a sign of one generated batch, and makes questions easier to recognise.</p>
    </>}

    <details className="quality-prompt"><summary>Writing questions with an AI assistant?</summary>
      <p>Paste this into your assistant to get questions without these patterns, then import the CSV here.</p>
      <pre>{betterQuestionsPrompt}</pre>
      <button onClick={() => void navigator.clipboard.writeText(betterQuestionsPrompt).then(() => setCopied(true))}>{copied ? "Copied" : "Copy prompt"}</button>
    </details>
  </section>;
}
