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
  if (index + 1 < length) {
    return { action: "next", repeat: nextRepeat, repeatedOnce: false, index: index + 1 };
  }
  if (nextRepeat === "all" && length > 0) {
    return { action: "next", repeat: "all", repeatedOnce: false, index: 0 };
  }
  return { action: "stop", repeat: nextRepeat, repeatedOnce: false, index };
}
