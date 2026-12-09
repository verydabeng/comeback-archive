/**
 * Typeahead search, main-thread side. Deliberately tiny: it only wires DOM events
 * and renders results. The index download and all matching happen in a Web Worker
 * (public/search-worker.js), started lazily on first focus / ⌘K, so pages that are
 * never searched never pay for search.
 */
export function mountSearch() {
  const input = document.getElementById("q") as HTMLInputElement | null;
  const list = document.getElementById("results") as HTMLUListElement | null;
  if (!input || !list) return;

  let worker: Worker | null = null;
  let seq = 0;
  let active = -1;

  const boot = () => {
    if (worker) return;
    worker = new Worker("/search-worker.js");
    worker.onmessage = (e: MessageEvent<{ seq: number; hits: [string, string, string, string][] }>) => {
      if (e.data.seq !== seq) return; // stale response from an earlier keystroke
      active = -1;
      list.replaceChildren(
        ...e.data.hits.map(([slug, title, artist, kind], i) => {
          const li = document.createElement("li");
          const a = document.createElement("a");
          a.href = `/p/${slug}`;
          a.id = `r${i}`;
          a.setAttribute("role", "option");
          const t = document.createElement("span");
          t.className = "t";
          t.textContent = title;
          const m = document.createElement("span");
          m.className = "m mono muted";
          m.textContent = [artist, kind].filter(Boolean).join(" · ");
          a.append(t, m);
          li.append(a);
          return li;
        }),
      );
    };
  };

  const select = (i: number) => {
    const links = list.querySelectorAll("a");
    if (!links.length) return;
    active = (i + links.length) % links.length;
    links.forEach((l, j) => l.setAttribute("aria-selected", String(j === active)));
    input.setAttribute("aria-activedescendant", links[active]!.id);
    links[active]!.scrollIntoView({ block: "nearest" });
  };

  input.addEventListener("focus", boot, { once: true });
  input.addEventListener("input", () => {
    boot();
    worker!.postMessage({ q: input.value, seq: ++seq });
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); select(active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); select(active - 1); }
    else if (e.key === "Enter" && active >= 0) { e.preventDefault(); list.querySelectorAll("a")[active]?.click(); }
    else if (e.key === "Escape") { list.replaceChildren(); input.blur(); }
  });
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.focus(); input.select(); }
  });
  document.addEventListener("click", (e) => { if (!input.form!.contains(e.target as Node)) list.replaceChildren(); });

  // /search?q=… lands here with the box pre-filled (no-JS fallback is the /search page itself)
  const q = new URLSearchParams(location.search).get("q");
  if (q && location.pathname === "/search") { input.value = q; input.focus(); input.dispatchEvent(new Event("input")); }
}
