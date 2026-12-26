export const REPEAT_STATES = ["off", "once", "all"];

export function cycleRepeat(state) {
  if (state === "once") return "all";
  if (state === "all") return "off";
  return "once";
}

export function repeatLabel(state) {
  if (state === "once") return "Repeat once";
  if (state === "all") return "Repeat all";
  return "Repeat off";
}

export function afterEnded({ repeat = "off", repeatedOnce = false, index = 0, length = 0 } = {}) {
  if (repeat === "once" && !repeatedOnce) {
    return { action: "replay", repeat: "once", repeatedOnce: true, index };
  }
  const nextRepeat = repeat === "once" ? "off" : repeat;
  if (repeat !== "off" && repeat !== "once" && repeat !== "all") {
    return { action: "stop", repeat: "off", repeatedOnce: false, index };
  }
  if (index + 1 < length) {
    return { action: "next", repeat: nextRepeat, repeatedOnce: false, index: index + 1 };
  }
  if (nextRepeat === "all" && length > 0) {
    return { action: "next", repeat: "all", repeatedOnce: false, index: 0 };
  }
  return { action: "stop", repeat: nextRepeat, repeatedOnce: false, index };
}

export function createRepeatPlayer(length = 0) {
  let repeat = "off";
  let repeatedOnce = false;
  let index = 0;
  const events = [];
  return {
    setRepeat(state) {
      repeat = state === "once" || state === "all" ? state : "off";
      repeatedOnce = false;
    },
    ended() {
      const decision = afterEnded({ repeat, repeatedOnce, index, length });
      repeat = decision.repeat;
      repeatedOnce = decision.repeatedOnce;
      if (decision.action === "replay") {
        events.push({ action: "replay", currentTime: 0, repeat, index });
      } else if (decision.action === "next") {
        index = decision.index;
        events.push({ action: "next", repeat, index });
      } else {
        events.push({ action: "stop", repeat, index });
      }
      return decision;
    },
    snapshot() {
      return { repeat, repeatedOnce, index, events: [...events] };
    },
  };
}
