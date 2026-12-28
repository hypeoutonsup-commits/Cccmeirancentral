export const NEEDS_INTERNET = "This needs internet to show correct information";

export function offlineRoute(pathname) {
  const path = String(pathname || "/").replace(/\/+$/, "") || "/";
  if (/^\/admin(\/|$)/i.test(path)) return "admin";
  if (["/daily", "/more", "/bible", "/game", "/worldwide/constitution", "/worldwide/order-of-service"].includes(path)) return "available";
  if (
    ["/community", "/news", "/worldwide", "/worldwide/documents", "/worldwide/facts", "/worldwide/about"].includes(path) ||
    /^\/(post|announcement|event)\/[^/]+$/.test(path) ||
    /^\/worldwide\/(documents|about)\/[^/]+$/.test(path)
  ) return "saved";
  if (
    ["/donate", "/premium", "/supporters", "/hall-of-fame"].includes(path) ||
    /^\/(contests?|payments?|give|tithe|needs?|gift-types)(\/|$)/.test(path)
  ) return "online-only";
  return "offline";
}
