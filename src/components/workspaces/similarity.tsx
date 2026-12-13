"use client";

import { Feedback } from "./common";
import { useResource } from "./client";

/** Written answers that read alike: pairs to read side by side, with the shared wording marked. Evidence, never a score. */
type Segment = { text: string; shared: boolean };
type Side = { attemptId: string; candidate: string; segments: Segment[]; signals: string[] };
type Pair = { questionId: string; questionNumber: number; question: string; reason: "long_passage" | "mostly_same"; longestPassage: number; left: Side; right: Side };
type Similarity = { writtenQuestions: number; answersCompared: number; pairs: Pair[]; more: number };

const signalLabel: Record<string, string> = { text_inserted: "large text insert recorded", paste_blocked: "blocked paste recorded" };

function Answer({ side }: { side: Side }) {
  return <div className="similar-answer">
    <h4>{side.candidate}</h4>
    <p>{side.segments.map((segment, index) => segment.shared ? <mark key={index}>{segment.text}</mark> : <span key={index}>{segment.text}</span>)}</p>
    {side.signals.length > 0 && <small className="muted">On this question: {side.signals.map((type) => signalLabel[type] ?? type.replaceAll("_", " ")).join(", ")}</small>}
  </div>;
}

export function WrittenSimilarity({ examId }: { examId: string }) {
  const similarity = useResource<Similarity>(`/api/exams/${examId}/analytics/similarity`);
  const data = similarity.data;
  return <section className="panel" aria-labelledby="similarity-heading"><h2 id="similarity-heading">Written answers that read alike</h2>
    <p className="muted">Pairs of written answers that share unusual wording, with the shared wording <mark>marked</mark>. Wording from the question,
      the model answer, or used by many candidates is ignored. Similar is not the same as copied: read both answers, and talk to the candidates
      before deciding anything. Nothing here changes a mark.</p>
    <Feedback error={similarity.error} pending={similarity.pending} />
    {data && (!data.writtenQuestions ? <p className="empty">This exam has no written questions.</p>
      : !data.pairs.length ? <p className="empty">No pairs stand out across {data.answersCompared} written answers.</p>
        : <>{data.pairs.map((pair) => <details key={`${pair.questionId}:${pair.left.attemptId}:${pair.right.attemptId}`} className="similar-pair">
          <summary><strong>Q{pair.questionNumber}</strong> · {pair.left.candidate} and {pair.right.candidate} · {pair.reason === "long_passage"
            ? `a ${pair.longestPassage}-word passage worded the same` : "most of the shorter answer worded the same"}</summary>
          <p className="similar-question">{pair.question}</p>
          <div className="similar-answers"><Answer side={pair.left} /><Answer side={pair.right} /></div>
        </details>)}
        {data.more > 0 && <p className="muted">{data.more} more pairs are not shown. Start with these.</p>}</>)}
  </section>;
}
