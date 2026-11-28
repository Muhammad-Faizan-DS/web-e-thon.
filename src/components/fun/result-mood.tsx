import { Confetti } from "./confetti";
import { HourglassSticker, MountainSticker, RocketSticker, SproutSticker, TrophySticker } from "./stickers";

type Tone = "mint" | "sun" | "coral" | "sky" | "pink" | "lilac";
type Mood = {
  key: "legend" | "great" | "passed" | "climb" | "pending";
  tone: Tone;
  Sticker: typeof TrophySticker;
  headlines: string[];
  message: string;
  tips?: string[];
  confetti?: boolean;
};

/** Pass mark used across Fairmark analytics. */
export const PASS_PERCENT = 50;

const MOODS: Record<Mood["key"], Mood> = {
  legend: {
    key: "legend", tone: "sun", Sticker: TrophySticker, confetti: true,
    headlines: ["You absolutely nailed it!", "Top-of-the-class energy!", "That's a standing-ovation score!"],
    message: "This is what real preparation looks like. Take a moment to enjoy it — you earned every single mark.",
  },
  great: {
    key: "great", tone: "sky", Sticker: RocketSticker, confetti: true,
    headlines: ["Brilliant work!", "You're flying!", "Seriously impressive!"],
    message: "Only a couple of small slips stand between you and a perfect score. The feedback below shows exactly where they are.",
  },
  passed: {
    key: "passed", tone: "mint", Sticker: SproutSticker,
    headlines: ["You passed — nice one!", "Passed, and still growing!", "Solid result, well done!"],
    message: "You've built a real foundation. Every question you missed is a free lesson for next time, and the feedback below points the way.",
  },
  climb: {
    key: "climb", tone: "coral", Sticker: MountainSticker,
    headlines: ["Not this time — and that's okay.", "Hey, don't worry about this one.", "This is a starting point, not a verdict."],
    message: "Honestly? Most people don't get it right on the first try. One result doesn't define you — it just shows you where to aim next. You've got this.",
    tips: [
      "Start with the questions that lost the most marks below.",
      "Ask your examiner about the one topic that felt the hardest.",
      "Try a practice exam again in a few days — the second climb is always easier.",
    ],
  },
  pending: {
    key: "pending", tone: "lilac", Sticker: HourglassSticker,
    headlines: ["Your marks are in!"],
    message: "Open the breakdown below to see how each question went.",
  },
};

export function moodFor(percentage: number | null | undefined): Mood {
  if (percentage === null || percentage === undefined || Number.isNaN(percentage)) return MOODS.pending;
  if (percentage >= 90) return MOODS.legend;
  if (percentage >= 75) return MOODS.great;
  if (percentage >= PASS_PERCENT) return MOODS.passed;
  return MOODS.climb;
}

function pick<T>(list: T[], seed: string) {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return list[hash % list.length];
}

/** Circular score meter in the mood's colour. */
export function ScoreRing({ percentage, tone, size = 132, label }: { percentage: number | null; tone: Tone; size?: number; label?: string }) {
  const value = Math.max(0, Math.min(100, percentage ?? 0));
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  return <div className={`score-ring tone-${tone}`} style={{ width: size, height: size }}>
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r={radius} fill="none" stroke="var(--tone-soft)" strokeWidth="12" />
      <circle cx="60" cy="60" r={radius} fill="none" stroke="var(--tone)" strokeWidth="12" strokeLinecap="round"
        strokeDasharray={`${(value / 100) * circumference} ${circumference}`} transform="rotate(-90 60 60)" className="score-ring-arc" />
    </svg>
    <div className="score-ring-label"><strong>{percentage === null ? "—" : `${Math.round(value)}%`}</strong>{label && <small>{label}</small>}</div>
  </div>;
}

/**
 * The feeling of a result: a sticker, a headline and a few honest, kind words.
 * Strong results celebrate (with confetti); weaker ones encourage and give next steps.
 */
export function ResultMood({ percentage, score, totalMarks, seed, title, celebrate = true }: {
  percentage: number | null; score?: number; totalMarks?: number; seed: string; title?: string; celebrate?: boolean;
}) {
  const mood = moodFor(percentage);
  const headline = pick(mood.headlines, seed);
  return <section className={`result-mood tone-${mood.tone}`} data-mood={mood.key} aria-label={title ? `Result for ${title}` : "Your result"}>
    {celebrate && mood.confetti && <Confetti seed={seed.length * 97 + 13} />}
    <div className="result-mood-art"><mood.Sticker className="result-mood-sticker" /></div>
    <div className="result-mood-copy">
      {title && <p className="result-mood-eyebrow">{title}</p>}
      <h2>{headline}</h2>
      <p>{mood.message}</p>
      {mood.tips && <ul className="result-mood-tips">{mood.tips.map((tip) => <li key={tip}>{tip}</li>)}</ul>}
    </div>
    <div className="result-mood-score">
      <ScoreRing percentage={percentage} tone={mood.tone} label={score !== undefined && totalMarks !== undefined ? `${score} / ${totalMarks} marks` : undefined} />
      {percentage !== null && <span className="result-mood-badge">{percentage >= PASS_PERCENT ? "Passed" : "Keep climbing"}</span>}
    </div>
  </section>;
}
