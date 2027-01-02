export function unreadBadge(count) {
  const unread = Number(count) || 0;
  if (unread <= 0) return "";
  return unread > 9 ? "9+" : String(unread);
}

export function notificationsLabel(count) {
  const unread = Number(count) || 0;
  if (unread <= 0) return "Notifications";
  return `Notifications, ${unread} new`;
}
