/**
 * Las opiniones de la página pública (public/article-view.js, opinionsHtml): "¿Te sirvió?", ♥ y comentarios. Lo que
 * eligió el lector se recuerda en su navegador, para mostrarlo marcado al volver.
 */
for (const box of document.querySelectorAll(".rx-opinions")) {
  const id = box.dataset.article;
  const memory = `rx-opinion-${id}`;
  const saved = JSON.parse(localStorage.getItem(memory) || "{}");
  const mark = () => {
    box.querySelector("[data-react=like]").setAttribute("aria-pressed", String(Boolean(saved.like)));
    for (const kind of ["yes", "no"]) box.querySelector(`[data-react=${kind}]`).setAttribute("aria-pressed", String(saved.useful === kind));
  };
  mark();
  box.querySelectorAll("[data-react]").forEach((button) =>
    button.addEventListener("click", async () => {
      const kind = button.dataset.react;
      button.disabled = true;
      try {
        const response = await fetch(`/api/public/articles/${id}/react`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind }) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        box.querySelector("[data-count=like]").textContent = data.likes;
        box.querySelector("[data-count=yes]").textContent = data.useful.yes;
        box.querySelector("[data-count=no]").textContent = data.useful.no;
        if (kind === "like") saved.like = data.mine === "like";
        else saved.useful = kind;
        localStorage.setItem(memory, JSON.stringify(saved));
        mark();
        box.querySelector(".rx-react-thanks").hidden = false;
      } catch {
        // Sin conexión o la nota ya no está: no se marca nada.
      }
      button.disabled = false;
    })
  );
  const form = box.querySelector(".rx-comment-form");
  const msg = form.querySelector(".rx-comment-msg");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    msg.hidden = true;
    try {
      const response = await fetch(`/api/public/articles/${id}/comments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: form.name.value, text: form.text.value, website: form.website.value }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      form.text.value = "";
      msg.textContent = "¡Gracias! Tu comentario aparece cuando lo lea la redacción.";
      msg.className = "rx-comment-msg ok";
    } catch (error) {
      msg.textContent = error.message || "No se pudo mandar. Probá de nuevo.";
      msg.className = "rx-comment-msg error";
    }
    msg.hidden = false;
    button.disabled = false;
  });
}
