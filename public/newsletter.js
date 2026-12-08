/** La caja del boletín de la página pública (server/site.js, newsletterBoxHtml): pide la suscripción. */
for (const box of document.querySelectorAll(".rx-newsletter")) {
  const form = box.querySelector("form");
  const msg = box.querySelector(".rx-newsletter-msg");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const response = await fetch("/api/public/newsletter/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ publication: box.dataset.publication, email: form.email.value, website: form.website.value }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      msg.textContent = data.status === "active" ? "Ya estabas suscripto: te siguen llegando las notas." : `¡Listo! Ahora revisá ${form.email.value}: te mandamos un email para confirmar. Si no lo ves, buscalo en «Correo no deseado».`;
      msg.className = "rx-newsletter-msg ok";
      form.hidden = true;
    } catch (error) {
      msg.textContent = error.message || "No se pudo. Probá de nuevo.";
      msg.className = "rx-newsletter-msg error";
      button.disabled = false;
    }
    msg.hidden = false;
  });
}
