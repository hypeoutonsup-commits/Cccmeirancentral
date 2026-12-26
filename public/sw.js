self.addEventListener("push", (event) => {
  let payload = { title: "CCC Meiran Central Parish", body: "You have a new parish update." };
  try {
    payload = { ...payload, ...event.data.json() };
  } catch {
    // Keep the default text when the payload is not JSON.
  }
  event.waitUntil(self.registration.showNotification(payload.title, { body: payload.body, icon: "/icon-192.png" }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/"));
});
