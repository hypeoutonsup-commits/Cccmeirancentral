export function compactCount(value) {
  const count = Math.max(0, Number(value) || 0);
  if (count < 1000) return String(count);
  if (count < 1_000_000) {
    const scaled = count / 1000;
    return `${scaled >= 10 ? Math.round(scaled) : scaled.toFixed(1).replace(/\.0$/, "")}K`;
  }
  const scaled = count / 1_000_000;
  return `${scaled >= 10 ? Math.round(scaled) : scaled.toFixed(1).replace(/\.0$/, "")}M`;
}

export function activityLabel({ amens = 0, comments = 0, views = 0 } = {}) {
  const amenWord = Number(amens) === 1 ? "Amen" : "Amens";
  const commentWord = Number(comments) === 1 ? "comment" : "comments";
  const viewWord = Number(views) === 1 ? "view" : "views";
  return `${amens} ${amenWord}, ${comments} ${commentWord}, ${views} ${viewWord}`;
}
