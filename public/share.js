/**
 * Los botones para compartir de la página pública (public/article-view.js, shareHtml). En el celular (dedo, no mouse)
 * y si el navegador puede, un solo botón abre el menú de compartir del teléfono; en la computadora quedan los links
 * (WhatsApp, Facebook, LinkedIn, X) y "Copiar link", como en Brykko.
 */
for (const box of document.querySelectorAll(".rx-share")) {
  const { url, title } = box.dataset;
  const native = box.querySelector(".rx-share-native");
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    native.hidden = false;
    box.querySelector(".rx-share-links").hidden = true;
    native.addEventListener("click", () => navigator.share({ title, url }).catch(() => {}));
  }
  const copy = box.querySelector(".rx-share-copy");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url);
      copy.textContent = "¡Copiado!";
    } catch {
      prompt("Copiá el link:", url);
    }
    setTimeout(() => (copy.textContent = "Copiar link"), 2500);
  });
}
