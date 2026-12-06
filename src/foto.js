// Rimpicciolisce e comprime la foto (≈15-25 KB) per risparmiare spazio su Firebase.
// La foto della fotocamera (12+ megapixel) viene decodificata fuori dal thread
// principale con createImageBitmap, così l'app non si blocca mentre elabora.
async function apriImmagine(file) {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {}
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function comprimiFoto(file, lato = 360, qualita = 0.6) {
  const img = await apriImmagine(file);
  const s = Math.min(1, lato / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * s);
  c.height = Math.round(img.height * s);
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, c.width, c.height);
  img.close?.();
  let out = c.toDataURL("image/jpeg", qualita);
  if (out.length > 60000) out = c.toDataURL("image/jpeg", 0.45);
  return out;
}
