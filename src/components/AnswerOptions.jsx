import React from "react";

const STATES = {
  chosen: { label: "You chose this", style: { background: "#FEF08A", borderColor: "#A16207", color: "#1F2937" } },
  correct: { label: "Correct answer", style: { background: "#DCFCE7", borderColor: "#15803D", color: "#14532D" } },
  wrong: { label: "Your answer", style: { background: "#FEE2E2", borderColor: "#B42318", color: "#7F1D1D" } },
};

function stateOf(index, chosen, result) {
  if (!result) return index === chosen ? "chosen" : null;
  if (result.correct) return index === chosen ? "correct" : null;
  if (index === result.reveal?.correct_index) return "correct";
  return !result.reveal?.timed_out && index === result.reveal?.chosen_index ? "wrong" : null;
}

/** How a judged answer is read aloud. */
export function resultMessage(result) {
  if (result.correct) return "Correct.";
  const { timed_out: late, correct_text: correct, chosen_text: chosen } = result.reveal || {};
  return `${late ? "Time is up." : "Not correct."}${correct ? ` Correct answer: ${correct}.` : ""}${chosen ? ` Your answer: ${chosen}.` : ""}`;
}

/**
 * The answer buttons for Practice, Contests and lesson quizzes. A tapped answer turns yellow at once,
 * then green or red when it has been checked. Locked buttons stay focusable so screen readers keep
 * their place.
 */
export default function AnswerOptions({ options, chosen, locked, result, onChoose, className = "card answer-btn" }) {
  return (
    <div className="space-y-2" role="group" aria-label="Answer choices">
      {options.map((option) => {
        const state = stateOf(option.index, chosen, result);
        return (
          <button
            key={option.index}
            type="button"
            className={className}
            style={state ? STATES[state].style : undefined}
            data-state={state || undefined}
            aria-disabled={locked ? "true" : undefined}
            onClick={() => { if (!locked) onChoose(option.index); }}
          >
            <span>{option.text}</span>
            {state && <span className="mt-1 block text-sm font-semibold">{STATES[state].label}</span>}
          </button>
        );
      })}
    </div>
  );
}
