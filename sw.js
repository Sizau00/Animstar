/* Service worker do ANIMSTAR 3.9.1 (republicação corrigida
 * 197-199, mesma versão a pedido do Sizau: o comentário muda
 * os bytes p/ o navegador instalar o SW novo, que busca a
 * casca com cache:"reload"; código é rede-primeiro).
 *
 * Guarda SÓ a casca do site (página, CSS, JS, ícones e imagens
 * do fundo) para o app abrir rápido e funcionar como aplicativo.
 * NUNCA intercepta outros domínios: Supabase (login, listas,
 * presença), Kitsu, TMDB, MyMemory e YouTube passam direto para
 * a rede — nenhum dado pessoal entra no cache.
 *
 * HTML/CSS/JS são "rede primeiro": com internet, a pessoa sempre
 * recebe a versão mais nova (nada de ficar preso numa versão
 * velha); sem internet, abre a última casca guardada. Ao subir
 * uma versão nova do site, troque o número em CACHE_NAME. */
"use strict";

const CACHE_NAME = "animstar-3.9.1";
const SHELL = [
  "./",
  "index.html",
  "styles.css?v=3.9.1",
  "app.js?v=3.9.1",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
  "fundo/psyduck-pixel.webp",
  "fundo/kenny-pixel.webp",
  "fundo/deadpool-pixel.webp",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // cache:"reload" — mesmo com ?v=3.9.1 igual, busca os
      // arquivos corrigidos na rede, não o HTTP cache velho.
      .then((cache) => cache.addAll(
        SHELL.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Outro domínio (Supabase/Kitsu/TMDB/YouTube): rede direto,
  // sem tocar — login e dados nunca passam pelo cache.
  if (url.origin !== self.location.origin) return;

  const isShellCode = request.mode === "navigate"
    || /\.(?:html|css|js|webmanifest)$/.test(url.pathname);

  if (isShellCode) {
    // Rede primeiro; cache só como reserva sem internet.
    event.respondWith(
      fetch(request, { cache: "no-cache" })
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request, { ignoreSearch: true });
          if (cached) return cached;
          if (request.mode === "navigate") {
            const shell = await caches.match("index.html");
            if (shell) return shell;
          }
          throw new Error("sem rede e sem cache");
        })
    );
    return;
  }

  // Imagens e demais arquivos do próprio site: cache primeiro,
  // guardando o que baixar (fundo animado, ícones).
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
