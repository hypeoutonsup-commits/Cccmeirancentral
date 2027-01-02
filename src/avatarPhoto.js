export function squarePhoto(file, size = 800) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      const side = Math.min(image.width, image.height);
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext("2d");
      context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
      const type = file.type === "image/webp" ? "image/webp" : "image/jpeg";
      canvas.toBlob((blob) => {
        URL.revokeObjectURL(url);
        if (!blob) reject(new Error("The photo could not be prepared"));
        else resolve(blob);
      }, type, 0.86);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Choose a photo"));
    };
    image.src = url;
  });
}

export async function uploadAvatar(blob) {
  const { auth } = await import("./firebase/config");
  const token = await auth.currentUser.getIdToken();
  const response = await fetch("/api/account/avatar", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": blob.type || "image/jpeg" },
    body: blob,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const { friendlyError } = await import("./friendlyError.js");
    throw new Error(friendlyError(data.error, "The photo could not be saved. Please try again."));
  }
  return data;
}

export async function uploadAvatarPair(file) {
  const large = await squarePhoto(file, 800);
  const thumb = await squarePhoto(file, 96);
  const saved = await uploadAvatar(large);
  const { auth } = await import("./firebase/config");
  const token = await auth.currentUser.getIdToken();
  await fetch("/api/account/avatar-thumb", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": thumb.type || "image/jpeg" },
    body: thumb,
  }).catch(() => {});
  return saved;
}
