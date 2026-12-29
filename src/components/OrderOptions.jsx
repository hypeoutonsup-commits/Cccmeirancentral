import React, { useEffect, useRef } from "react";

const STYLES = {
  chosen: { background: "#FEF08A", borderColor: "#A16207", color: "#1F2937" },
  correct: { background: "#DCFCE7", borderColor: "#15803D", color: "#14532D" },
  wrong: { background: "#FEE2E2", borderColor: "#B42318", color: "#7F1D1D" },
};
const ROW = "flex w-full items-center gap-3";

export const tapMessage = (position, total, text) => `${position} of ${total} chosen: ${text}`;

export function orderMessage(result) {
  const { reference, chosen_order: taps, correct_text: correct, chosen_text: chosen, timed_out: late } = result.reveal;
  // The last tap is repeated here so it is still heard when the result follows at once.
  const last = late ? "" : `${tapMessage(taps.length, taps.length, taps[taps.length - 1])}. `;
  const where = reference ? ` ${reference}.` : "";
  if (result.correct) return `${last}Correct. ${result.points} points.${where} Score ${result.score}.`;
  return `${last}${late ? "Time is up." : "Not correct."}${where} Correct order: ${correct}${/[.,;:?!]$/.test(correct) ? "" : "."}${chosen ? ` Your order: ${chosen}` : ""}`;
}

function Step({ number, text }) {
  return (
    <span className={ROW}>
      <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold ${number ? "" : "opacity-40"}`} style={{ borderColor: "currentColor" }}>{number || ""}</span>
      <span className="min-w-0 break-words">{text}</span>
    </span>
  );
}

function OrderList({ id, title, items, state, titleRef }) {
  return (
    <div role="group" aria-labelledby={id} data-state={state} className="rounded-xl border-2 p-4" style={STYLES[state]}>
      <h3 id={id} ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="mb-2 font-semibold">{title}</h3>
      <ol className="list-decimal space-y-1 pl-6">{items.map((item, i) => <li key={i} className="break-words">{item}</li>)}</ol>
    </div>
  );
}

/** Choose items in order by tapping. Chosen items keep their place so nothing jumps. */
export default function OrderOptions({ options, taps, locked, result, onTap, onUndo }) {
  const first = useRef(null);
  const wrong = result && !result.correct;
  useEffect(() => { if (wrong) first.current?.focus(); }, [wrong]);

  if (result?.reveal) {
    const { reference, correct_order: correct, chosen_order: chosen, timed_out: late } = result.reveal;
    return (
      <div className="space-y-3">
        {reference && <p className="font-semibold text-[var(--blue-700)]">{reference} (KJV)</p>}
        {result.correct ? <OrderList id="order-correct" title="Correct order" items={correct} state="correct" /> : (
          <>
            <OrderList id="order-correct" title="Correct order" items={correct} state="correct" titleRef={first} />
            <OrderList id="order-chosen" title={chosen.length ? (late ? "Your unfinished order" : "Your order") : "No items chosen"} items={chosen} state="wrong" />
          </>
        )}
      </div>
    );
  }
  const canUndo = !locked && taps.length > 0;
  return (
    <div className="space-y-3">
      <div className="space-y-2" role="group" aria-label="Items to put in order">
        {options.map((option) => {
          const position = taps.indexOf(option.index) + 1;
          const off = locked || position > 0;
          return (
            <button key={option.index} type="button" className="card answer-btn"
              aria-label={position ? `${option.text}, chosen in position ${position} of ${options.length}` : option.text}
              aria-disabled={off ? "true" : undefined}
              style={position ? { ...STYLES.chosen, opacity: 1 } : undefined}
              data-state={position ? "chosen" : undefined}
              onClick={() => { if (!off) onTap(option.index); }}>
              <Step number={position} text={option.text} />
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm">{taps.length} of {options.length} chosen</p>
        <button type="button" className="btn-secondary" aria-disabled={canUndo ? undefined : "true"} onClick={() => { if (canUndo) onUndo(); }}>Undo last tap</button>
      </div>
    </div>
  );
}
