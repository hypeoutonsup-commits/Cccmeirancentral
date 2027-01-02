let noticeListener = null;
let confirmListener = null;

export function setNoticeListener(listener) {
  noticeListener = listener;
}

export function setConfirmListener(listener) {
  confirmListener = listener;
}

export function showAppNotice(text) {
  const message = String(text || "This is not available right now. Please try again.");
  if (noticeListener) noticeListener(message);
}

export function askAppConfirm(text) {
  if (!confirmListener) return Promise.resolve(false);
  return new Promise((resolve) => confirmListener(String(text || ""), resolve));
}
