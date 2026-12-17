"use strict";

/* ANIMSTAR — site estático, sem build.
   Animes: dados reais da API pública da Kitsu (sem chave).
   Contas e listas pessoais: Supabase (Auth + banco com RLS),
   chamado direto por fetch (REST/Auth), sem biblioteca externa —
   assim funciona igual no site publicado e na prévia de arquivo
   único, sem depender de CDN.
   A estrutura já está pronta para expandir para séries e filmes
   (fonte futura: TMDB) — veja MEDIA_TYPES abaixo. */

/* ---------- Configuração do Supabase ----------
   A URL e a chave "publishable" são PÚBLICAS por desenho:
   foram feitas para ficar no código do site. Quem protege os
   dados é o Row Level Security (cada usuário só acessa os
   próprios itens). A chave SECRET/service_role NUNCA entra aqui. */
const SUPABASE_CONFIG = {
  url: "https://djcfebghjmawdhdzddlh.supabase.co",
  publishableKey: "sb_publishable_gcjrnt1DieJ2ZGSzJ9Envg_99xNjZ0q",
};

const KITSU_API = "https://kitsu.io/api/edge/anime";
const PAGE_LIMIT = 12;

/* Status da lista pessoal (iguais aos do banco de dados). */
const STATUS_LABELS = {
  watching: "Assistindo",
  want: "Quero ver",
  completed: "Já assisti",
  dropped: "Dropado",
};

/* ---------- Temporadas de anime ----------
   inverno: jan–mar · primavera: abr–jun
   verão:   jul–set · outono:    out–dez            */
const SEASONS = [
  { key: "winter", name: "inverno" },
  { key: "spring", name: "primavera" },
  { key: "summer", name: "verão" },
  { key: "fall", name: "outono" },
];

function currentSeason(date = new Date()) {
  const index = Math.floor(date.getMonth() / 3);
  return { ...SEASONS[index], year: date.getFullYear(), index };
}

function nextSeason(date = new Date()) {
  const current = currentSeason(date);
  const index = (current.index + 1) % 4;
  const year = index === 0 ? current.year + 1 : current.year;
  return { ...SEASONS[index], year, index };
}

/* Temporada vizinha (delta +1 = próxima, -1 = anterior),
   virando o ano quando passa de outono/inverno. */
function shiftSeason(season, delta) {
  const total = season.year * 4 + season.index + delta;
  const year = Math.floor(total / 4);
  const index = ((total % 4) + 4) % 4;
  return { ...SEASONS[index], year, index };
}

function seasonFromKeyYear(key, year) {
  const index = Math.max(0, SEASONS.findIndex((season) => season.key === key));
  return { ...SEASONS[index], year, index };
}

const seasonLabel = (season) =>
  `${season.name.charAt(0).toUpperCase()}${season.name.slice(1)} de ${season.year}`;

/* ---------- Tipos de mídia (pronto para expandir) ----------
   Cada tipo sabe: seu rótulo, de onde vêm os dados, como buscar,
   como montar as seções da página inicial e como o progresso
   funciona na lista do usuário.
   - anime:  episódio atual (ex.: ep. 6 de 24). Fonte: Kitsu. ✅ no ar
   - series: temporada + episódio (ex.: T2 E5). Fonte futura: TMDB.
   - movie:  só "quero ver / já vi" + nota.     Fonte futura: TMDB.
   Itens da lista são gravados com media_type/source daqui.      */
const MEDIA_TYPES = {
  anime: {
    id: "anime",
    label: "Animes",
    singular: "anime",
    article: "um",
    none: "Nenhum",
    found: "encontrado",
    source: "kitsu",
    available: true,
    progress: { kind: "episode", label: "Episódio atual" },
    searchPlaceholder: "Buscar anime… ex.: Monster, Frieren, PLUTO",
    buildSearchParams: (query) => ({ "filter[text]": query, "page[limit]": "18" }),
    fetchItems: (params) => fetchAnime(params),
    homeSections: () => {
      const current = currentSeason();
      const next = nextSeason();
      return [
        {
          gridId: "temporada-grid",
          stateId: "temporada-state",
          seasonLabelId: "temporada-nome",
          season: current,
          seasonLabel: `${current.name} de ${current.year}`,
          params: seasonParams(current),
          emptyMessage: "Ainda não há animes cadastrados para esta temporada.",
        },
        {
          gridId: "proxima-grid",
          stateId: "proxima-state",
          seasonLabelId: "proxima-nome",
          season: next,
          seasonLabel: `${next.name} de ${next.year}`,
          params: seasonParams(next),
          emptyMessage: "Ainda não há animes cadastrados para a próxima temporada.",
        },
      ];
    },
  },
  series: {
    id: "series",
    label: "Séries",
    singular: "série",
    article: "uma",
    none: "Nenhuma",
    found: "encontrada",
    source: "tmdb", // fonte futura — ainda não ligada, sem chave no código
    available: false,
    progress: { kind: "season-episode", label: "Temporada e episódio atuais" },
    searchPlaceholder: "Buscar série…",
    buildSearchParams: null, // TODO expansão: busca no TMDB (search/tv)
    fetchItems: null,
    homeSections: () => [], // TODO expansão: em alta / estreias de séries
  },
  movie: {
    id: "movie",
    label: "Filmes",
    singular: "filme",
    article: "um",
    none: "Nenhum",
    found: "encontrado",
    source: "tmdb", // fonte futura — ainda não ligada, sem chave no código
    available: false,
    progress: { kind: "status-rating", label: "Quero ver / já vi + nota" },
    searchPlaceholder: "Buscar filme…",
    buildSearchParams: null, // TODO expansão: busca no TMDB (search/movie)
    fetchItems: null,
    homeSections: () => [], // TODO expansão: em alta / estreias de filmes
  },
};

let activeMediaType = "anime";
const activeMedia = () => MEDIA_TYPES[activeMediaType];

/* ---------- Céu estrelado decorativo ---------- */
function makeStars() {
  const wrap = document.getElementById("stars");
  if (!wrap) return;
  const total = 130;
  for (let i = 0; i < total; i += 1) {
    const star = document.createElement("span");
    const size = Math.random() < 0.12 ? 3 : Math.random() < 0.4 ? 2 : 1;
    star.style.width = `${size}px`;
    star.style.height = `${size}px`;
    star.style.left = `${Math.random() * 100}%`;
    star.style.top = `${Math.random() * 100}%`;
    star.style.animationDelay = `${(Math.random() * 3.2).toFixed(2)}s`;
    if (Math.random() < 0.18) star.style.background = "#fde68a"; // algumas douradas
    wrap.appendChild(star);
  }
}

/* ---------- Aviso (toast) ---------- */
let toastTimer = null;
function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4200);
}

/* Abas Animes / Séries / Filmes. Só o tipo disponível vira ativo;
   os outros avisam "em breve" sem fingir que funcionam. */
function setupMediaTabs() {
  const tabs = document.querySelectorAll("[data-media-type]");
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const type = MEDIA_TYPES[tab.dataset.mediaType];
      if (!type) return;
      if (!type.available) {
        showToast(
          `✦ ${type.label} chega em breve! Por enquanto o ANIMSTAR é só de animes — mas já está pronto para expandir.`
        );
        return;
      }
      activeMediaType = type.id;
      tabs.forEach((other) => {
        const isActive = other.dataset.mediaType === type.id;
        other.classList.toggle("is-active", isActive);
        other.setAttribute("aria-pressed", String(isActive));
      });
      const input = document.getElementById("search-input");
      if (input) input.placeholder = type.searchPlaceholder;
    });
  });
}

/* ---------- Chamada à Kitsu ---------- */
/* Retorna também o total real (meta.count), para a temporada
   completa saber quantos animes existem e paginar até o fim. */
async function fetchAnimePage(params) {
  const url = `${KITSU_API}?${new URLSearchParams(params).toString()}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/vnd.api+json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Kitsu respondeu ${response.status}`);
    const json = await response.json();
    const items = Array.isArray(json.data) ? json.data : [];
    const total = Number(json.meta?.count);
    return { items, total: Number.isFinite(total) ? total : items.length };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchAnime(params) {
  const { items } = await fetchAnimePage(params);
  return items;
}

function seasonParams(season) {
  return {
    "filter[season]": season.key,
    "filter[seasonYear]": String(season.year),
    "filter[subtype]": "TV",
    sort: "-userCount",
    "page[limit]": String(PAGE_LIMIT),
  };
}

/* ---------- Formatação ---------- */
function formatRating(averageRating) {
  if (!averageRating) return null;
  const value = Number(averageRating) / 10;
  if (!Number.isFinite(value)) return null;
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

function formatDate(startDate) {
  if (!startDate) return null;
  const date = new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("pt-BR", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/* ---------- Tempo assistido (estimativa) ----------
   Episódios vistos × duração média do episódio (episodeLength
   da Kitsu). A duração fica guardada no item da lista quando a
   coluna episode_duration_minutes existe (SQL v2); antes disso,
   buscamos na Kitsu e guardamos em cache no navegador, para o
   tempo já aparecer sem esperar o SQL. */
const DURATION_CACHE_KEY = "animstar.durations.v1";
const durationCache = new Map(); // kitsu id → minutos | null
let durationColumnAvailable = null; // null = ainda não sabemos

function loadDurationCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(DURATION_CACHE_KEY) || "{}");
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    Object.entries(raw).forEach(([id, entry]) => {
      if (entry && entry.at > cutoff) durationCache.set(id, entry.minutes ?? null);
    });
  } catch { /* cache é só um atalho; sem ele, busca de novo */ }
}

function saveDurationCache() {
  try {
    const raw = {};
    durationCache.forEach((minutes, id) => { raw[id] = { minutes, at: Date.now() }; });
    localStorage.setItem(DURATION_CACHE_KEY, JSON.stringify(raw));
  } catch { /* idem */ }
}
loadDurationCache();

/* "3 dias e 4 horas", "12h 30min", "45 min" — tempo de gente. */
function formatWatchTime(totalMinutes) {
  const minutes = Math.round(Number(totalMinutes) || 0);
  if (minutes <= 0) return "0 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) {
    return restMinutes ? `${hours}h ${restMinutes}min` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  const dayText = days === 1 ? "1 dia" : `${days} dias`;
  if (!restHours) return dayText;
  return `${dayText} e ${restHours} ${restHours === 1 ? "hora" : "horas"}`;
}

function episodesWatched(item) {
  const current = item.current_episode || 0;
  if (item.status === "completed" && item.total_episodes && current < item.total_episodes) {
    return item.total_episodes;
  }
  return current;
}

function itemDurationMinutes(item) {
  const saved = Number(item.episode_duration_minutes);
  if (Number.isFinite(saved) && saved > 0) return saved;
  const cached = durationCache.get(String(item.external_id));
  return cached && cached > 0 ? cached : null;
}

/* Minutos estimados neste item, ou null se a duração é desconhecida. */
function itemWatchMinutes(item) {
  if (item.media_type === "movie") return null;
  const watched = episodesWatched(item);
  if (!watched) return 0;
  const duration = itemDurationMinutes(item);
  return duration ? watched * duration : null;
}

function isMissingColumnError(error) {
  const message = String(error?.message || "");
  return error?.code === "PGRST204" || error?.code === "42703" ||
    /episode_duration_minutes/.test(message) && /column|schema cache/i.test(message);
}

function isMissingTableError(error) {
  const message = String(error?.message || "");
  return error?.code === "PGRST205" || error?.code === "42P01" ||
    (error?.status === 404 && /comments|relation|table|schema cache/i.test(message));
}

/* Garante a duração dos itens (banco → cache → Kitsu em lote) e,
   se a coluna já existir, grava de volta para não buscar de novo. */
async function ensureItemDurations(items) {
  const missing = (items || []).filter((item) =>
    item.media_type === "anime" && item.source === "kitsu" &&
    episodesWatched(item) > 0 && !itemDurationMinutes(item) &&
    !durationCache.has(String(item.external_id))
  );
  for (let start = 0; start < missing.length; start += 20) {
    const chunk = missing.slice(start, start + 20);
    const ids = chunk.map((item) => String(item.external_id)).join(",");
    try {
      const { items: entries } = await fetchAnimePage({
        "filter[id]": ids,
        "fields[anime]": "canonicalTitle,episodeLength,episodeCount",
        "page[limit]": "20",
      });
      const found = new Map(entries.map((entry) => [String(entry.id), entry.attributes || {}]));
      chunk.forEach((item) => {
        const attrs = found.get(String(item.external_id));
        const minutes = Number(attrs?.episodeLength);
        durationCache.set(String(item.external_id),
          Number.isFinite(minutes) && minutes > 0 ? minutes : null);
      });
    } catch {
      chunk.forEach((item) => durationCache.set(String(item.external_id), null));
    }
  }
  if (missing.length) saveDurationCache();

  // Backfill silencioso no banco (só se a coluna do SQL v2 existir).
  if (currentUser() && durationColumnAvailable !== false) {
    const toSave = (items || []).filter((item) =>
      item.id && !item.episode_duration_minutes && itemDurationMinutes(item)
    );
    for (const item of toSave) {
      const minutes = itemDurationMinutes(item);
      try {
        await restFetch(`/rest/v1/user_list_items?id=eq.${item.id}`, {
          method: "PATCH",
          body: { episode_duration_minutes: minutes },
        });
        item.episode_duration_minutes = minutes;
        durationColumnAvailable = true;
      } catch (error) {
        if (isMissingColumnError(error)) {
          durationColumnAvailable = false;
          break; // SQL v2 ainda não rodou: o cache segura o tempo
        }
        break; // rede etc.: tenta de novo numa próxima visita
      }
    }
  }
}

/* ---------- Capas: cadeia de fallback ----------
   Investigado em 17/12/2026: alguns animes novos na Kitsu (ex.:
   "Seitokai ni mo Ana wa Aru!", id 49877) só têm posterImage.original
   — uma URL assinada que expira em ~15 min — sem medium/small/large.
   O código antigo só olhava medium/small/large e mostrava a estrela.
   Agora tentamos todos os tamanhos, depois a coverImage, e por fim
   uma capa gerada bonita no tema espacial com o título.
   Para guardar no banco (snapshot), só URLs estáveis servem: a
   assinada expira, então ela é usada só para exibir na hora. */
function isStableImageUrl(url) {
  return Boolean(url) && !url.includes("X-Amz-");
}

function posterCandidatesFromAttrs(attrs) {
  const poster = attrs?.posterImage || {};
  const cover = attrs?.coverImage || {};
  const urls = [
    poster.medium, poster.small, poster.large, poster.tiny, poster.original,
    cover.large, cover.small, cover.tiny, cover.original,
  ].filter(Boolean);
  return [...new Set(urls)];
}

function generatedCover(title) {
  const cover = document.createElement("div");
  cover.className = "generated-cover";
  // Cor derivada do título: cada anime sem capa ganha sua nebulosa.
  let hash = 0;
  for (const ch of title) hash = (hash * 31 + ch.codePointAt(0)) % 360;
  cover.style.background =
    `radial-gradient(circle at 78% 16%, hsla(${hash}, 85%, 68%, 0.75), transparent 46%),` +
    `radial-gradient(circle at 16% 82%, hsla(${(hash + 70) % 360}, 85%, 60%, 0.55), transparent 52%),` +
    `linear-gradient(165deg, #1d2760, #0a1030)`;
  const star = document.createElement("span");
  star.className = "generated-cover__star";
  star.textContent = "✦";
  star.setAttribute("aria-hidden", "true");
  const name = document.createElement("span");
  name.className = "generated-cover__title";
  name.textContent = title;
  cover.append(star, name);
  return cover;
}

/* Monta a área da capa tentando cada URL; se todas falharem (ou não
   houver nenhuma), mostra a capa gerada. Se onOpen for passado, a
   capa vira botão que abre os detalhes. */
function createPosterWrap({ title, candidates = [], onOpen = null, large = false }) {
  const wrap = document.createElement("div");
  wrap.className = large ? "card__poster-wrap detail__poster-wrap" : "card__poster-wrap";
  const urls = [...new Set((candidates || []).filter(Boolean))];
  let index = 0;

  function showGenerated() {
    wrap.replaceChildren(generatedCover(title));
  }
  function tryNext() {
    if (index >= urls.length) {
      showGenerated();
      return;
    }
    const img = document.createElement("img");
    img.className = "card__poster";
    img.alt = `Capa de ${title}`;
    img.loading = large ? "eager" : "lazy";
    img.addEventListener("error", () => {
      index += 1;
      tryNext();
    }, { once: true });
    img.src = urls[index];
    wrap.replaceChildren(img);
  }
  tryNext();

  if (!onOpen) return wrap;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "card__poster-btn";
  button.setAttribute("aria-label", `Ver detalhes de ${title}`);
  button.appendChild(wrap);
  button.addEventListener("click", onOpen);
  return button;
}

/* ============================================================
   Supabase: sessão, autenticação e lista pessoal
   ============================================================ */
const SESSION_KEY = "animstar.session.v1";
let session = null; // { access_token, refresh_token, expires_at, user: {id, email} }
let myProfile = null; // linha de public.profiles do usuário logado
let myItems = new Map(); // chave: media_type:source:external_id → item do banco
let myItemsLoaded = false;
let listFilter = "all";
let pendingAdd = null; // { snapshot, mediaType } aguardando login
let pendingOpenList = false;
const cardButtons = []; // { button, snapshot, mediaType } p/ atualizar "na lista"
const expandedItems = new Set(); // itens da lista com "+ mais informações" aberto
let currentView = "home"; // home | search | list | detail | profile
let detailState = null; // { snapshot, mediaType, returnView, returnScroll }
const detailCache = new Map(); // kitsu id → detalhes já buscados
const posterRefreshTried = new Set(); // itens cuja capa já tentamos atualizar

const itemKey = (mediaType, source, externalId) => `${mediaType}:${source}:${externalId}`;
const currentUser = () => session?.user || null;

function saveSession(next) {
  session = next;
  try {
    if (next) localStorage.setItem(SESSION_KEY, JSON.stringify(next));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* sem localStorage (ex.: visualizador restrito): sessão só nesta visita */
  }
}

function loadStoredSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.access_token && parsed?.user?.id ? parsed : null;
  } catch {
    return null;
  }
}

function sessionFromAuthResponse(data) {
  if (!data?.access_token) return null;
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token || null,
    expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
    user: data.user ? { id: data.user.id, email: data.user.email } : null,
  };
}

/* Chamada genérica ao Supabase. Lança { status, code, message }. */
async function supabaseFetch(path, { method = "GET", body = null, useAuth = false, prefer = null } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  const headers = {
    apikey: SUPABASE_CONFIG.publishableKey,
    "Content-Type": "application/json",
  };
  if (useAuth && session?.access_token) {
    headers.Authorization = `Bearer ${session.access_token}`;
  }
  if (prefer) headers.Prefer = prefer;
  try {
    const response = await fetch(`${SUPABASE_CONFIG.url}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : null,
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!response.ok) {
      const error = new Error(data?.msg || data?.message || data?.error_description || `Erro ${response.status}`);
      error.status = response.status;
      error.code = data?.code || data?.error_code || data?.error || null;
      throw error;
    }
    return data;
  } catch (error) {
    if (error.name === "AbortError") {
      const timeoutError = new Error("A conexão demorou demais. Verifique sua internet e tente de novo.");
      timeoutError.code = "timeout";
      throw timeoutError;
    }
    if (error instanceof TypeError) {
      const networkError = new Error("Sem conexão com o servidor. Verifique sua internet e tente de novo.");
      networkError.code = "network";
      throw networkError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/* Renova o token se ele estiver vencido ou perto de vencer. */
async function ensureFreshSession() {
  if (!session) return false;
  const now = Math.floor(Date.now() / 1000);
  if (session.expires_at && session.expires_at - now > 60) return true;
  if (!session.refresh_token) return false;
  try {
    const data = await supabaseFetch("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: { refresh_token: session.refresh_token },
    });
    const renewed = sessionFromAuthResponse(data);
    if (!renewed) return false;
    if (!renewed.user) renewed.user = session.user;
    saveSession(renewed);
    return true;
  } catch {
    return false;
  }
}

/* Chamada ao banco (PostgREST) já logado; tenta renovar 1x se der 401. */
async function restFetch(path, options = {}) {
  await ensureFreshSession();
  try {
    return await supabaseFetch(path, { ...options, useAuth: true });
  } catch (error) {
    if (error.status === 401 && session?.refresh_token) {
      const renewed = await ensureFreshSession().catch(() => false);
      if (renewed) return supabaseFetch(path, { ...options, useAuth: true });
    }
    throw error;
  }
}

/* Mensagens de erro de autenticação em português simples. */
function authErrorMessage(error, mode) {
  const code = String(error.code || "");
  const message = String(error.message || "");
  if (code === "network" || code === "timeout") return error.message;
  if (code.includes("invalid_credentials") || /invalid login credentials/i.test(message)) {
    return "E-mail ou senha incorretos. Confira e tente de novo.";
  }
  if (code.includes("email_not_confirmed") || /email not confirmed/i.test(message)) {
    return "Seu e-mail ainda não foi confirmado. Abra a caixa de entrada (e o spam), clique no link que enviamos e depois entre aqui.";
  }
  if (code.includes("user_already_exists") || /already registered/i.test(message)) {
    return "Esse e-mail já tem conta. Toque em “Entrar” e use sua senha.";
  }
  if (code.includes("weak_password") || /password.*(at least|short|weak)/i.test(message)) {
    return "Senha muito curta ou fraca. Use pelo menos 6 caracteres, misturando letras e números.";
  }
  if (/invalid email|unable to validate email/i.test(message)) {
    return "Esse e-mail não parece válido. Confira se digitou certinho.";
  }
  if (error.status === 429 || code.includes("rate_limit")) {
    return "Muitas tentativas em pouco tempo. Espere um minutinho e tente de novo.";
  }
  return mode === "signup"
    ? "Não consegui criar sua conta agora. Tente de novo em instantes."
    : "Não consegui entrar agora. Tente de novo em instantes.";
}

/* ---------- Interface de conta (barra superior + modal) ---------- */
let authMode = "login";

function profileDisplayName() {
  const user = currentUser();
  return (
    myProfile?.display_name?.trim() ||
    myProfile?.username ||
    (user?.email || "").split("@")[0] ||
    "Usuário"
  );
}

/* Avatar: foto salva ou inicial dourada sobre nebulosa. */
function createAvatarFor(profile, fallbackName = "Usuário", sizeClass = "") {
  const avatar = document.createElement("span");
  avatar.className = `avatar ${sizeClass}`.trim();
  avatar.setAttribute("aria-hidden", "true");
  const initial = () =>
    document.createTextNode(
      (profile?.display_name || profile?.username || fallbackName || "✦")
        .trim().charAt(0).toUpperCase() || "✦"
    );
  const url = profile?.avatar_url;
  if (url) {
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    img.loading = "lazy";
    img.addEventListener("error", () => avatar.replaceChildren(initial()), { once: true });
    avatar.appendChild(img);
  } else {
    avatar.appendChild(initial());
  }
  return avatar;
}

function createAvatar(sizeClass = "") {
  return createAvatarFor(myProfile, profileDisplayName(), sizeClass);
}

function updateAuthUI() {
  const user = currentUser();
  const chip = document.getElementById("user-chip");
  const button = document.getElementById("auth-top");
  if (user) {
    const name = document.createElement("span");
    name.className = "user-chip__name";
    name.textContent = profileDisplayName();
    chip.replaceChildren(createAvatar(), name);
    chip.title = "Meu perfil";
    chip.setAttribute("aria-label", `Abrir meu perfil (${profileDisplayName()})`);
    chip.hidden = false;
    button.textContent = "Sair";
  } else {
    chip.hidden = true;
    chip.replaceChildren();
    button.textContent = "Entrar";
  }
}

/* ---------- Perfil (public.profiles) ---------- */
async function loadMyProfile() {
  if (!currentUser()) return null;
  const rows = await restFetch(
    `/rest/v1/profiles?select=*&id=eq.${currentUser().id}`
  );
  myProfile = Array.isArray(rows) && rows[0] ? rows[0] : null;
  updateAuthUI();
  return myProfile;
}

function setProfileMessage(text, isOk = false) {
  const box = document.getElementById("perfil-message");
  if (!text) {
    box.hidden = true;
    box.textContent = "";
    return;
  }
  box.textContent = text;
  box.classList.toggle("is-ok", isOk);
  box.hidden = false;
}

let pendingAvatarDataUrl = undefined; // undefined = não mexeu; null = remover; string = nova foto

function renderProfile() {
  const user = currentUser();
  if (!user) return;
  const avatarBox = document.getElementById("perfil-avatar");
  const previewUrl = pendingAvatarDataUrl === undefined
    ? myProfile?.avatar_url
    : pendingAvatarDataUrl;
  avatarBox.replaceChildren();
  if (previewUrl) {
    const img = document.createElement("img");
    img.src = previewUrl;
    img.alt = "Sua foto de perfil";
    avatarBox.appendChild(img);
  } else {
    avatarBox.textContent = profileDisplayName().charAt(0).toUpperCase() || "✦";
  }
  document.getElementById("perfil-nome-exibicao").textContent = profileDisplayName();
  document.getElementById("perfil-username-exibicao").textContent =
    `@${myProfile?.username || "—"}`;
  document.getElementById("perfil-email").textContent = user.email || "";
  document.getElementById("perfil-email-input").value = user.email || "";
  document.getElementById("perfil-display-name").value = myProfile?.display_name || "";
  document.getElementById("perfil-username").value = myProfile?.username || "";
  document.getElementById("perfil-foto-remover").hidden = !previewUrl;

  const all = [...myItems.values()];
  const counts = Object.keys(STATUS_LABELS).map(
    (status) => `${STATUS_LABELS[status]}: ${all.filter((i) => i.status === status).length}`
  );
  document.getElementById("perfil-stats").textContent = all.length
    ? `✦ ${all.length} ${all.length === 1 ? "item" : "itens"} na sua constelação · ${counts.join(" · ")}`
    : "✦ Sua constelação ainda está vazia — adicione um anime para estrear.";
  renderWatchTime();
}

/* Tempo assistido no perfil: total + tempo em cada anime,
   do maior para o menor. Estimativa pela duração média. */
let watchTimeToken = 0;
async function renderWatchTime() {
  const box = document.getElementById("perfil-tempo");
  if (!box || !currentUser()) return;
  const token = ++watchTimeToken;
  const all = [...myItems.values()].filter((item) => episodesWatched(item) > 0);
  if (!all.length) {
    box.replaceChildren();
    const title = document.createElement("h3");
    title.className = "watch-time__title";
    title.textContent = "⏱ Tempo assistido";
    const note = document.createElement("p");
    note.className = "watch-time__note";
    note.textContent = "Marque episódios como vistos na sua lista e o tempo total aparece aqui.";
    box.append(title, note);
    return;
  }
  await ensureItemDurations(all).catch(() => {});
  if (token !== watchTimeToken || currentView !== "profile") return;

  const rows = all
    .map((item) => ({ item, minutes: itemWatchMinutes(item) }))
    .sort((a, b) => (b.minutes || 0) - (a.minutes || 0));
  const known = rows.filter((row) => row.minutes !== null);
  const unknown = rows.length - known.length;
  const totalMinutes = known.reduce((sum, row) => sum + row.minutes, 0);
  const totalEpisodes = known.reduce((sum, row) => sum + episodesWatched(row.item), 0);

  box.replaceChildren();
  const title = document.createElement("h3");
  title.className = "watch-time__title";
  title.textContent = "⏱ Tempo assistido";
  const total = document.createElement("p");
  total.className = "watch-time__total";
  total.textContent = formatWatchTime(totalMinutes);
  const note = document.createElement("p");
  note.className = "watch-time__note";
  note.textContent =
    `Estimativa: ${totalEpisodes.toLocaleString("pt-BR")} ` +
    `${totalEpisodes === 1 ? "episódio visto" : "episódios vistos"} × duração média de cada anime.` +
    (unknown ? ` ${unknown} ${unknown === 1 ? "anime ficou" : "animes ficaram"} de fora por a fonte não informar a duração.` : "");
  box.append(title, total, note);

  const list = document.createElement("ul");
  list.className = "watch-time__list";
  rows.forEach(({ item, minutes }) => {
    const li = document.createElement("li");
    li.className = "watch-time__item";
    const left = document.createElement("span");
    const name = document.createElement("span");
    name.className = "watch-time__anime";
    name.textContent = item.title_snapshot;
    const detail = document.createElement("span");
    detail.className = "watch-time__detail";
    const duration = itemDurationMinutes(item);
    detail.textContent = duration
      ? `${episodesWatched(item).toLocaleString("pt-BR")} ep. × ~${duration} min`
      : `${episodesWatched(item).toLocaleString("pt-BR")} ep. · duração não informada`;
    left.append(name, detail);
    const value = document.createElement("span");
    value.className = "watch-time__value";
    value.textContent = minutes === null ? "—" : formatWatchTime(minutes);
    li.append(left, value);
    list.appendChild(li);
  });
  box.appendChild(list);
}

async function openProfile() {
  if (!currentUser()) {
    openAuthModal("login", "Entre ou crie sua conta grátis para ver seu perfil.");
    return;
  }
  hideAllViews();
  currentView = "profile";
  detailState = null;
  document.getElementById("perfil").hidden = false;
  document.getElementById("perfil").scrollIntoView({ behavior: "smooth" });
  pendingAvatarDataUrl = undefined;
  setProfileMessage(null);
  renderProfile();
  if (!myItemsLoaded) {
    loadMyItems().then(() => renderProfile()).catch(() => {});
  }
  if (!myProfile) {
    try {
      await loadMyProfile();
      renderProfile();
    } catch {
      setProfileMessage("Não consegui carregar seu perfil agora. Verifique sua internet e tente de novo.");
    }
  }
}

/* Recorta em quadrado e comprime a foto no próprio aparelho.
   Resultado: data URL JPEG pequena (~dezenas de KB) guardada em
   profiles.avatar_url — sem precisar de Storage nem SQL novo. */
async function compressAvatarFile(file) {
  if (!file.type.startsWith("image/")) {
    throw new Error("Esse arquivo não é uma imagem. Escolha uma foto JPG ou PNG.");
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error("Essa foto é muito grande (mais de 12 MB). Escolha uma menor.");
  }
  const bitmap = await createImageBitmap(file).catch(() => null);
  let source = bitmap;
  if (!source) {
    source = await new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Não consegui abrir essa imagem. Tente outra foto.")); };
      img.src = url;
    });
  }
  const side = Math.min(source.width, source.height);
  const sx = (source.width - side) / 2;
  const sy = (source.height - side) / 2;
  for (const [size, quality] of [[256, 0.82], [224, 0.75], [192, 0.68], [160, 0.6]]) {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    canvas.getContext("2d").drawImage(source, sx, sy, side, side, 0, 0, size, size);
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrl.length <= 140000) return dataUrl; // ~105 KB de texto no banco
  }
  throw new Error("Não consegui comprimir essa foto o bastante. Tente outra imagem.");
}

async function handleProfileSubmit(event) {
  event.preventDefault();
  if (!currentUser()) return;
  const displayName = document.getElementById("perfil-display-name").value.trim();
  const username = document.getElementById("perfil-username").value.trim().toLowerCase();
  const save = document.getElementById("perfil-salvar");
  if (username.length < 3 || username.length > 30) {
    setProfileMessage("O nome de usuário precisa ter de 3 a 30 caracteres.");
    return;
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(username)) {
    setProfileMessage("O nome de usuário só pode ter letras, números, ponto, hífen ou _. Sem espaços nem acentos.");
    return;
  }
  if (displayName.length > 50) {
    setProfileMessage("O nome de exibição pode ter no máximo 50 caracteres.");
    return;
  }
  const patch = {
    username,
    display_name: displayName || null,
  };
  if (pendingAvatarDataUrl !== undefined) patch.avatar_url = pendingAvatarDataUrl;
  save.disabled = true;
  save.textContent = "Salvando…";
  setProfileMessage(null);
  try {
    let rows = await restFetch(`/rest/v1/profiles?id=eq.${currentUser().id}`, {
      method: "PATCH",
      body: patch,
      prefer: "return=representation",
    });
    if (!Array.isArray(rows) || !rows.length) {
      // Perfil ainda não existia (não deveria acontecer): cria agora.
      rows = await restFetch("/rest/v1/profiles", {
        method: "POST",
        body: { id: currentUser().id, ...patch },
        prefer: "return=representation",
      });
    }
    myProfile = rows[0];
    pendingAvatarDataUrl = undefined;
    updateAuthUI();
    renderProfile();
    setProfileMessage("Perfil salvo! ✦", true);
    showToast("✦ Perfil atualizado.");
  } catch (error) {
    console.error("ANIMSTAR: falha ao salvar perfil", error);
    if (error.status === 409 || String(error.code) === "23505") {
      setProfileMessage(`O nome de usuário “${username}” já está em uso. Escolha outro.`);
    } else if (String(error.code) === "23514") {
      setProfileMessage("Algum campo não passou nas regras do banco. Confira o nome de usuário (3 a 30 caracteres).");
    } else {
      setProfileMessage("Não consegui salvar agora. Verifique sua internet e tente de novo.");
    }
  } finally {
    save.disabled = false;
    save.textContent = "Salvar alterações";
  }
}

function setupProfile() {
  document.getElementById("user-chip").addEventListener("click", openProfile);
  document.getElementById("perfil-voltar").addEventListener("click", () => showHomeView());
  document.getElementById("perfil-form").addEventListener("submit", handleProfileSubmit);
  document.getElementById("perfil-foto-input").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setProfileMessage(null);
    try {
      pendingAvatarDataUrl = await compressAvatarFile(file);
      renderProfile();
      setProfileMessage("Foto pronta! Toque em “Salvar alterações” para guardar.", true);
    } catch (error) {
      setProfileMessage(error.message || "Não consegui usar essa foto. Tente outra imagem.");
    }
  });
  document.getElementById("perfil-foto-remover").addEventListener("click", () => {
    pendingAvatarDataUrl = null;
    renderProfile();
    setProfileMessage("Foto removida da prévia. Toque em “Salvar alterações” para confirmar.", true);
  });
}

function setAuthMessage(text, isOk = false) {
  const box = document.getElementById("auth-message");
  if (!text) {
    box.hidden = true;
    box.textContent = "";
    return;
  }
  box.textContent = text;
  box.classList.toggle("is-ok", isOk);
  box.hidden = false;
}

function setAuthMode(mode) {
  authMode = mode;
  const isLogin = mode === "login";
  document.getElementById("auth-title").textContent = isLogin
    ? "Entrar no ANIMSTAR"
    : "Criar sua conta";
  document.getElementById("auth-submit").textContent = isLogin ? "Entrar" : "Criar conta grátis";
  document.getElementById("auth-password").autocomplete = isLogin
    ? "current-password"
    : "new-password";
  document.getElementById("auth-hint").textContent = isLogin
    ? "Ainda não tem conta? Toque em “Criar conta” — é grátis e rapidinho."
    : "Com a conta, sua lista fica guardada e você acessa de qualquer aparelho.";
  const loginTab = document.getElementById("auth-tab-login");
  const signupTab = document.getElementById("auth-tab-signup");
  loginTab.classList.toggle("is-active", isLogin);
  signupTab.classList.toggle("is-active", !isLogin);
  loginTab.setAttribute("aria-pressed", String(isLogin));
  signupTab.setAttribute("aria-pressed", String(!isLogin));
  setAuthMessage(null);
}

function openAuthModal(mode = "login", message = null) {
  setAuthMode(mode);
  document.getElementById("auth-modal").hidden = false;
  if (message) setAuthMessage(message, true);
  setTimeout(() => document.getElementById("auth-email").focus(), 50);
}

function closeAuthModal() {
  document.getElementById("auth-modal").hidden = true;
  setAuthMessage(null);
}

/* Depois de entrar/criar conta com sessão ativa. */
async function onSignedIn(welcomeMessage) {
  updateAuthUI();
  closeAuthModal();
  showToast(welcomeMessage);
  await loadMyProfile().catch(() => {});
  await loadMyItems();
  refreshCardButtons();
  if (detailState) {
    renderDetailListArea();
    renderComments();
  }
  if (pendingAdd) {
    const { snapshot, mediaType } = pendingAdd;
    pendingAdd = null;
    openStatusPicker(snapshot, mediaType);
  } else if (pendingOpenList) {
    pendingOpenList = false;
    openMyList();
  }
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const submit = document.getElementById("auth-submit");
  if (!email || !password) {
    setAuthMessage("Preencha seu e-mail e sua senha.");
    return;
  }
  if (authMode === "signup" && password.length < 6) {
    setAuthMessage("Senha muito curta. Use pelo menos 6 caracteres.");
    return;
  }
  submit.disabled = true;
  submit.textContent = authMode === "login" ? "Entrando…" : "Criando conta…";
  setAuthMessage(null);
  try {
    if (authMode === "login") {
      const data = await supabaseFetch("/auth/v1/token?grant_type=password", {
        method: "POST",
        body: { email, password },
      });
      const next = sessionFromAuthResponse(data);
      if (!next?.user) throw new Error("Resposta inesperada do servidor.");
      saveSession(next);
      await onSignedIn(`✦ Bem-vindo de volta, ${email.split("@")[0]}!`);
    } else {
      const data = await supabaseFetch("/auth/v1/signup", {
        method: "POST",
        body: { email, password },
      });
      const next = sessionFromAuthResponse(data);
      if (next?.user) {
        saveSession(next);
        await onSignedIn("✦ Conta criada! Bem-vindo ao ANIMSTAR.");
      } else if (Array.isArray(data?.identities) && data.identities.length === 0) {
        // O Supabase esconde se o e-mail já existe; identities vazio = já cadastrado.
        setAuthMode("login");
        setAuthMessage("Esse e-mail já tem conta. Entre com sua senha — ou confira sua caixa de entrada se ainda não confirmou o cadastro.");
      } else {
        setAuthMode("login");
        setAuthMessage(
          "Conta criada! Enviamos um link de confirmação para o seu e-mail. Abra a caixa de entrada (e o spam), clique no link e depois entre aqui.",
          true
        );
      }
    }
  } catch (error) {
    console.error("ANIMSTAR: falha de autenticação", error);
    setAuthMessage(authErrorMessage(error, authMode));
  } finally {
    submit.disabled = false;
    submit.textContent = authMode === "login" ? "Entrar" : "Criar conta grátis";
  }
}

async function signOut() {
  try {
    await supabaseFetch("/auth/v1/logout", { method: "POST", useAuth: true });
  } catch {
    /* mesmo se a rede falhar, a sessão local é apagada */
  }
  saveSession(null);
  myProfile = null;
  myItems = new Map();
  myItemsLoaded = false;
  expandedItems.clear();
  pendingAdd = null;
  pendingOpenList = false;
  updateAuthUI();
  refreshCardButtons();
  showHomeView();
  showToast("Você saiu. Até logo! ✦");
}

function setupAuth() {
  document.getElementById("auth-top").addEventListener("click", () => {
    if (currentUser()) signOut();
    else openAuthModal("login");
  });
  document.getElementById("auth-close").addEventListener("click", closeAuthModal);
  document.getElementById("auth-modal").addEventListener("click", (event) => {
    if (event.target.id === "auth-modal") closeAuthModal();
  });
  document.getElementById("auth-tab-login").addEventListener("click", () => setAuthMode("login"));
  document.getElementById("auth-tab-signup").addEventListener("click", () => setAuthMode("signup"));
  document.getElementById("auth-form").addEventListener("submit", handleAuthSubmit);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeAuthModal();
      closeStatusPicker();
    }
  });
}

/* Se a pessoa voltou pelo link de confirmação de e-mail, a sessão
   vem no endereço (#access_token=...). Guardamos e limpamos a URL. */
function captureSessionFromHash() {
  if (!window.location.hash.includes("access_token")) return false;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const accessToken = params.get("access_token");
  if (!accessToken) return false;
  saveSession({
    access_token: accessToken,
    refresh_token: params.get("refresh_token"),
    expires_at: Math.floor(Date.now() / 1000) + Number(params.get("expires_in") || 3600),
    user: null, // preenchido logo abaixo, buscando /auth/v1/user
  });
  history.replaceState(null, "", window.location.pathname + window.location.search);
  return true;
}

async function restoreSession() {
  const fromHash = captureSessionFromHash();
  if (!session) session = loadStoredSession();
  if (!session) {
    updateAuthUI();
    return;
  }
  const fresh = await ensureFreshSession();
  if (!fresh && session.expires_at && session.expires_at < Math.floor(Date.now() / 1000)) {
    saveSession(null);
    updateAuthUI();
    return;
  }
  if (!session.user) {
    try {
      const user = await supabaseFetch("/auth/v1/user", { useAuth: true });
      session.user = { id: user.id, email: user.email };
      saveSession(session);
    } catch {
      saveSession(null);
      updateAuthUI();
      return;
    }
  }
  updateAuthUI();
  if (fromHash) showToast("✦ E-mail confirmado! Você já está dentro do ANIMSTAR.");
  await loadMyProfile().catch(() => {});
  await loadMyItems();
  refreshCardButtons();
}

/* ---------- Lista pessoal: carregar e desenhar ---------- */
async function loadMyItems() {
  if (!currentUser()) return;
  try {
    const rows = await restFetch(
      "/rest/v1/user_list_items?select=*&order=created_at.desc"
    );
    myItems = new Map(
      (rows || []).map((row) => [itemKey(row.media_type, row.source, row.external_id), row])
    );
    myItemsLoaded = true;
    // select=* traz a coluna nova quando o SQL v2 já rodou.
    if ((rows || []).some((row) => "episode_duration_minutes" in row)) {
      durationColumnAvailable = true;
    }
    ensureItemDurations([...myItems.values()])
      .then(() => {
        if (currentView === "list") renderMyList();
        if (currentView === "profile") renderWatchTime();
        if (detailState) renderDetailListArea();
      })
      .catch(() => {});
  } catch (error) {
    console.error("ANIMSTAR: falha ao carregar a lista", error);
    myItemsLoaded = false;
    throw error;
  }
}

function refreshCardButtons() {
  for (let i = cardButtons.length - 1; i >= 0; i -= 1) {
    const entry = cardButtons[i];
    if (!entry.button.isConnected) {
      cardButtons.splice(i, 1);
      continue;
    }
    updateCardButton(entry);
  }
}

function updateCardButton({ button, snapshot, mediaType }) {
  const saved = myItems.get(itemKey(mediaType.id, mediaType.source, snapshot.externalId));
  if (saved) {
    button.textContent = `✓ Na minha lista · ${STATUS_LABELS[saved.status] || saved.status}`;
    button.classList.add("is-added");
    button.setAttribute("aria-label", `${snapshot.title} já está na sua lista. Abrir minha lista.`);
  } else {
    button.textContent = "+ Minha lista";
    button.classList.remove("is-added");
    button.setAttribute("aria-label", `Adicionar ${snapshot.title} à minha lista`);
  }
}

/* ---------- Adicionar à lista (modal de status) ---------- */
let pickerTarget = null; // { snapshot, mediaType }

function openStatusPicker(snapshot, mediaType) {
  pickerTarget = { snapshot, mediaType };
  document.getElementById("status-anime-name").textContent = snapshot.title;
  const message = document.getElementById("status-message");
  message.hidden = true;
  message.textContent = "";
  document.getElementById("status-modal").hidden = false;
}

function closeStatusPicker() {
  document.getElementById("status-modal").hidden = true;
  pickerTarget = null;
}

function requestAddToList(snapshot, mediaType) {
  const saved = myItems.get(itemKey(mediaType.id, mediaType.source, snapshot.externalId));
  if (saved) {
    openMyList();
    return;
  }
  if (!currentUser()) {
    pendingAdd = { snapshot, mediaType };
    openAuthModal("login", `Entre ou crie sua conta grátis para salvar “${snapshot.title}” na sua lista.`);
    return;
  }
  openStatusPicker(snapshot, mediaType);
}

/* Grava um título na lista (usado pelo modal e pela página de detalhes). */
async function addSnapshotToList(snapshot, mediaType, status) {
  const payload = {
    user_id: currentUser().id,
    media_type: mediaType.id,
    source: mediaType.source,
    external_id: String(snapshot.externalId),
    title_snapshot: snapshot.title,
    // Só URL estável vai para o banco; a assinada da Kitsu expira.
    poster_url: isStableImageUrl(snapshot.poster) ? snapshot.poster : null,
    status,
    current_episode:
      status === "completed" && snapshot.totalEpisodes ? snapshot.totalEpisodes : 0,
    total_episodes: snapshot.totalEpisodes || null,
  };
  if (snapshot.episodeDurationMinutes) {
    payload.episode_duration_minutes = snapshot.episodeDurationMinutes;
    durationCache.set(String(snapshot.externalId), snapshot.episodeDurationMinutes);
    saveDurationCache();
  }
  let rows;
  try {
    rows = await restFetch("/rest/v1/user_list_items", {
      method: "POST",
      body: payload,
      prefer: "return=representation",
    });
    if ("episode_duration_minutes" in payload) durationColumnAvailable = true;
  } catch (error) {
    // SQL v2 ainda não rodou: salva sem a duração (o cache segura).
    if (!isMissingColumnError(error) || !("episode_duration_minutes" in payload)) throw error;
    durationColumnAvailable = false;
    delete payload.episode_duration_minutes;
    rows = await restFetch("/rest/v1/user_list_items", {
      method: "POST",
      body: payload,
      prefer: "return=representation",
    });
  }
  const saved = Array.isArray(rows) ? rows[0] : payload;
  myItems.set(itemKey(mediaType.id, mediaType.source, snapshot.externalId), saved);
  myItemsLoaded = true;
  refreshCardButtons();
  if (detailState) renderDetailListArea();
  return saved;
}

async function addToList(status) {
  if (!pickerTarget || !currentUser()) return;
  const { snapshot, mediaType } = pickerTarget;
  const buttons = document.querySelectorAll("[data-add-status]");
  const message = document.getElementById("status-message");
  buttons.forEach((button) => { button.disabled = true; });
  message.hidden = true;
  try {
    await addSnapshotToList(snapshot, mediaType, status);
    closeStatusPicker();
    showToast(`✦ “${snapshot.title}” entrou na sua lista: ${STATUS_LABELS[status]}.`);
  } catch (error) {
    console.error("ANIMSTAR: falha ao adicionar à lista", error);
    if (error.status === 409) {
      await loadMyItems().catch(() => {});
      refreshCardButtons();
      closeStatusPicker();
      showToast(`“${snapshot.title}” já estava na sua lista. ✦`);
    } else {
      message.textContent = "Não consegui salvar agora. Verifique sua internet e toque de novo.";
      message.hidden = false;
    }
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
}

function setupStatusPicker() {
  document.getElementById("status-close").addEventListener("click", closeStatusPicker);
  document.getElementById("status-modal").addEventListener("click", (event) => {
    if (event.target.id === "status-modal") closeStatusPicker();
  });
  document.querySelectorAll("[data-add-status]").forEach((button) => {
    button.addEventListener("click", () => addToList(button.dataset.addStatus));
  });
}

/* ---------- Navegação entre telas ---------- */
function hideAllViews() {
  document.getElementById("inicio").hidden = true;
  document.getElementById("home-sections").hidden = true;
  document.getElementById("resultados").hidden = true;
  document.getElementById("resultados-voltar").hidden = true;
  document.getElementById("minha-lista").hidden = true;
  document.getElementById("anime-detalhes").hidden = true;
  document.getElementById("perfil").hidden = true;
  document.getElementById("temporada-completa").hidden = true;
}

/* ---------- Minha lista: tela, filtros e edição ---------- */
function showHomeView(scroll = true) {
  hideAllViews();
  currentView = "home";
  detailState = null;
  document.getElementById("inicio").hidden = false;
  document.getElementById("home-sections").hidden = false;
  if (scroll) document.getElementById("inicio").scrollIntoView({ behavior: "smooth" });
}

function showSearchView() {
  hideAllViews();
  currentView = "search";
  document.getElementById("inicio").hidden = false;
  document.getElementById("resultados").hidden = false;
  document.getElementById("resultados-voltar").hidden = false;
}

async function openMyList() {
  if (!currentUser()) {
    pendingOpenList = true;
    openAuthModal("login", "Entre ou crie sua conta grátis para ver e montar sua lista.");
    return;
  }
  hideAllViews();
  currentView = "list";
  detailState = null;
  const section = document.getElementById("minha-lista");
  section.hidden = false;
  section.scrollIntoView({ behavior: "smooth" });

  const state = document.getElementById("minha-lista-state");
  const grid = document.getElementById("minha-lista-grid");
  if (!myItemsLoaded) {
    grid.replaceChildren();
    state.replaceChildren();
    const box = document.createElement("div");
    box.className = "state__box";
    const spinner = document.createElement("div");
    spinner.className = "spinner";
    spinner.setAttribute("aria-hidden", "true");
    const text = document.createElement("p");
    text.textContent = "Buscando sua constelação… carregando sua lista.";
    box.append(spinner, text);
    state.appendChild(box);
    try {
      await loadMyItems();
      refreshCardButtons();
    } catch {
      state.replaceChildren();
      const errorBox = document.createElement("div");
      errorBox.className = "state__box state__box--error";
      const errorText = document.createElement("p");
      errorText.textContent = "Ops! Não consegui carregar sua lista agora. Verifique sua internet e tente de novo.";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn--ghost";
      retry.textContent = "Tentar de novo";
      retry.addEventListener("click", openMyList);
      errorBox.append(errorText, retry);
      state.appendChild(errorBox);
      return;
    }
  }
  renderMyList();
}

function renderMyList() {
  const grid = document.getElementById("minha-lista-grid");
  const state = document.getElementById("minha-lista-state");
  const count = document.getElementById("minha-lista-count");
  const all = [...myItems.values()];
  const visible = listFilter === "all" ? all : all.filter((item) => item.status === listFilter);
  count.textContent = all.length
    ? `${all.length} ${all.length === 1 ? "item" : "itens"} na sua constelação`
    : "";
  grid.replaceChildren();
  state.replaceChildren();

  if (!visible.length) {
    const box = document.createElement("div");
    box.className = "state__box";
    const text = document.createElement("p");
    text.textContent = all.length
      ? `Nada em “${STATUS_LABELS[listFilter]}” por enquanto.`
      : "Sua lista ainda está vazia — que tal estrear com um anime da temporada? ✦";
    box.appendChild(text);
    if (!all.length) {
      const search = document.createElement("button");
      search.type = "button";
      search.className = "btn btn--cyan";
      search.textContent = "Descobrir animes";
      search.addEventListener("click", () => {
        showHomeView();
        setTimeout(() => document.getElementById("search-input").focus(), 350);
      });
      box.appendChild(search);
    }
    state.appendChild(box);
    return;
  }

  const fragment = document.createDocumentFragment();
  visible.forEach((item) => fragment.appendChild(createListCard(item)));
  grid.appendChild(fragment);
}

/* Salva uma mudança no item; se falhar, volta ao que estava e avisa. */
async function updateListItem(item, patch) {
  const key = itemKey(item.media_type, item.source, item.external_id);
  const before = { ...item };
  Object.assign(item, patch);
  myItems.set(key, item);
  renderMyList();
  refreshCardButtons();
  if (detailState) renderDetailListArea();
  try {
    const rows = await restFetch(`/rest/v1/user_list_items?id=eq.${item.id}`, {
      method: "PATCH",
      body: patch,
      prefer: "return=representation",
    });
    if (Array.isArray(rows) && rows[0]) {
      myItems.set(key, rows[0]);
      renderMyList();
      refreshCardButtons();
      if (detailState) renderDetailListArea();
    }
  } catch (error) {
    console.error("ANIMSTAR: falha ao salvar item da lista", error);
    myItems.set(key, before);
    renderMyList();
    refreshCardButtons();
    if (detailState) renderDetailListArea();
    showToast("Não consegui salvar essa mudança. Verifique sua internet e tente de novo.");
  }
}

async function removeListItem(item) {
  const confirmed = window.confirm(`Remover “${item.title_snapshot}” da sua lista?`);
  if (!confirmed) return;
  const key = itemKey(item.media_type, item.source, item.external_id);
  try {
    await restFetch(`/rest/v1/user_list_items?id=eq.${item.id}`, { method: "DELETE" });
    myItems.delete(key);
    expandedItems.delete(key);
    renderMyList();
    refreshCardButtons();
    if (detailState) renderDetailListArea();
    showToast(`“${item.title_snapshot}” saiu da sua lista.`);
  } catch (error) {
    console.error("ANIMSTAR: falha ao remover item da lista", error);
    showToast("Não consegui remover agora. Verifique sua internet e tente de novo.");
  }
}

/* Snapshot a partir de um item salvo (para abrir os detalhes). */
function snapshotFromListItem(item) {
  return {
    externalId: String(item.external_id),
    title: item.title_snapshot,
    poster: item.poster_url || null,
    posterCandidates: item.poster_url ? [item.poster_url] : [],
    totalEpisodes: item.total_episodes || null,
    episodeDurationMinutes: itemDurationMinutes(item),
  };
}

function progressText(item) {
  if (item.media_type === "movie") return null;
  const current = item.current_episode || 0;
  return item.total_episodes
    ? `Episódio ${current} / ${item.total_episodes}`
    : `Episódio ${current} / ?`;
}

/* Controles de edição de um item da lista — usados no
   "+ mais informações" da Minha lista e na página de detalhes.
   Episódio digitável (escrever o número direto, ex.: One Piece)
   com +/− de atalho e total ao lado. */
function createListControls(item) {
  const controls = document.createElement("div");
  controls.className = "list-card__controls";

  // Status / pasta
  const statusRow = document.createElement("div");
  statusRow.className = "list-card__row";
  const statusLabel = document.createElement("label");
  statusLabel.className = "list-card__label";
  statusLabel.textContent = "Pasta ";
  const statusSelect = document.createElement("select");
  statusSelect.className = "list-select";
  statusSelect.setAttribute("aria-label", `Pasta de ${item.title_snapshot}`);
  Object.entries(STATUS_LABELS).forEach(([value, label]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    option.selected = value === item.status;
    statusSelect.appendChild(option);
  });
  statusSelect.addEventListener("change", () => {
    const patch = { status: statusSelect.value };
    if (patch.status === "completed" && item.total_episodes) {
      patch.current_episode = item.total_episodes;
    }
    updateListItem(item, patch);
  });
  statusLabel.appendChild(statusSelect);
  statusRow.appendChild(statusLabel);
  controls.appendChild(statusRow);

  // Progresso de episódios (anime/série; filme não tem)
  if (item.media_type !== "movie") {
    const epRow = document.createElement("div");
    epRow.className = "list-card__row ep-row";
    const epLabel = document.createElement("label");
    epLabel.className = "list-card__label";
    epLabel.textContent = "Episódio";
    const minus = document.createElement("button");
    minus.type = "button";
    minus.className = "ep-btn";
    minus.textContent = "−";
    minus.disabled = (item.current_episode || 0) <= 0;
    minus.setAttribute("aria-label", `Diminuir episódio de ${item.title_snapshot}`);
    const input = document.createElement("input");
    input.type = "number";
    input.className = "ep-input";
    input.inputMode = "numeric";
    input.min = "0";
    if (item.total_episodes) input.max = String(item.total_episodes);
    input.step = "1";
    input.value = String(item.current_episode || 0);
    input.setAttribute("aria-label",
      `Episódio atual de ${item.title_snapshot}. Digite o número e confirme com Enter.`);
    const total = document.createElement("span");
    total.className = "ep-total";
    total.textContent = item.total_episodes ? `/ ${item.total_episodes}` : "/ ?";
    total.title = item.total_episodes
      ? `Total de episódios: ${item.total_episodes}`
      : "Total de episódios ainda não informado pela fonte (anime em andamento ou sem total fechado)";
    const plus = document.createElement("button");
    plus.type = "button";
    plus.className = "ep-btn";
    plus.textContent = "+";
    plus.disabled = Boolean(item.total_episodes) && (item.current_episode || 0) >= item.total_episodes;
    plus.setAttribute("aria-label", `Aumentar episódio de ${item.title_snapshot}`);

    function commitEpisode() {
      const raw = input.value.trim();
      const value = Number(raw);
      if (raw === "" || !Number.isInteger(value) || value < 0) {
        input.value = String(item.current_episode || 0);
        showToast("Digite um número de episódio válido, a partir de 0.");
        return;
      }
      let next = value;
      if (item.total_episodes && next > item.total_episodes) {
        next = item.total_episodes;
        showToast(`Esse anime tem ${item.total_episodes} episódios no total — ajustei para o máximo.`);
      }
      if (next === (item.current_episode || 0)) {
        input.value = String(next);
        return;
      }
      updateListItem(item, { current_episode: next });
    }
    input.addEventListener("change", commitEpisode);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        input.blur(); // dispara o change, que salva
      }
    });
    minus.addEventListener("click", () =>
      updateListItem(item, { current_episode: Math.max(0, (item.current_episode || 0) - 1) })
    );
    plus.addEventListener("click", () => {
      const next = (item.current_episode || 0) + 1;
      const capped = item.total_episodes ? Math.min(next, item.total_episodes) : next;
      updateListItem(item, { current_episode: capped });
    });
    epLabel.appendChild(input);
    epRow.append(epLabel, minus, total, plus);
    // Ordem visual: Episódio [número] / total, com − e + nas pontas.
    epRow.replaceChildren(minus, epLabel, total, plus);
    controls.appendChild(epRow);
  }

  // Nota + remover
  const bottomRow = document.createElement("div");
  bottomRow.className = "list-card__row";
  const ratingLabel = document.createElement("label");
  ratingLabel.className = "list-card__label";
  ratingLabel.textContent = "Minha nota ";
  const ratingSelect = document.createElement("select");
  ratingSelect.className = "list-select";
  ratingSelect.setAttribute("aria-label", `Sua nota para ${item.title_snapshot}`);
  const noRating = document.createElement("option");
  noRating.value = "";
  noRating.textContent = "Sem nota";
  noRating.selected = item.rating === null || item.rating === undefined;
  ratingSelect.appendChild(noRating);
  for (let value = 1; value <= 10; value += 1) {
    const option = document.createElement("option");
    option.value = String(value);
    option.textContent = `★ ${value}`;
    option.selected = Number(item.rating) === value;
    ratingSelect.appendChild(option);
  }
  ratingSelect.addEventListener("change", () => {
    updateListItem(item, {
      rating: ratingSelect.value === "" ? null : Number(ratingSelect.value),
    });
  });
  ratingLabel.appendChild(ratingSelect);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "list-remove";
  remove.textContent = "Remover";
  remove.addEventListener("click", () => removeListItem(item));
  bottomRow.append(ratingLabel, remove);
  controls.appendChild(bottomRow);

  return controls;
}

/* Se a capa salva falta ou é uma URL assinada expirada, busca uma
   capa fresca na Kitsu pelo id e atualiza a tela (e o banco, se a
   nova URL for estável). Uma tentativa por item e por visita. */
async function refreshListPoster(item, wrapButton) {
  const key = itemKey(item.media_type, item.source, item.external_id);
  if (posterRefreshTried.has(key)) return;
  posterRefreshTried.add(key);
  try {
    const response = await fetch(
      `${KITSU_API}/${encodeURIComponent(item.external_id)}?fields[anime]=posterImage,coverImage`,
      { headers: { Accept: "application/vnd.api+json" } }
    );
    if (!response.ok) return;
    const json = await response.json();
    const candidates = posterCandidatesFromAttrs(json.data?.attributes || {});
    if (!candidates.length || !wrapButton.isConnected) return;
    const fresh = createPosterWrap({
      title: item.title_snapshot,
      candidates,
      onOpen: () => openDetail(snapshotFromListItem(item), MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime),
    });
    wrapButton.replaceWith(fresh);
    const stable = candidates.find(isStableImageUrl);
    if (stable && stable !== item.poster_url && currentUser()) {
      item.poster_url = stable;
      restFetch(`/rest/v1/user_list_items?id=eq.${item.id}`, {
        method: "PATCH",
        body: { poster_url: stable },
      }).catch(() => {});
    }
  } catch {
    /* sem internet ou Kitsu fora: fica a capa gerada, sem quebrar */
  }
}

function createListCard(item) {
  const mediaType = MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime;
  const snapshot = snapshotFromListItem(item);
  const key = itemKey(item.media_type, item.source, item.external_id);
  const card = document.createElement("li");
  card.className = "card";

  const posterButton = createPosterWrap({
    title: item.title_snapshot,
    candidates: snapshot.posterCandidates,
    onOpen: () => openDetail(snapshot, mediaType),
  });
  card.appendChild(posterButton);
  if (!item.poster_url || !isStableImageUrl(item.poster_url)) {
    refreshListPoster(item, posterButton);
  }

  const body = document.createElement("div");
  body.className = "card__body";

  const heading = document.createElement("h3");
  heading.className = "card__title";
  const titleButton = document.createElement("button");
  titleButton.type = "button";
  titleButton.className = "card__title-btn";
  titleButton.textContent = item.title_snapshot;
  titleButton.setAttribute("aria-label", `Ver detalhes de ${item.title_snapshot}`);
  titleButton.addEventListener("click", () => openDetail(snapshot, mediaType));
  heading.appendChild(titleButton);
  body.appendChild(heading);

  // Card limpo: status, nota e progresso resumido.
  const badgeRow = document.createElement("p");
  badgeRow.className = "card__meta";
  const badge = document.createElement("span");
  badge.className = "status-badge";
  badge.textContent = STATUS_LABELS[item.status] || item.status;
  badgeRow.appendChild(badge);
  if (item.rating !== null && item.rating !== undefined) {
    const rating = document.createElement("span");
    rating.className = "card__rating";
    rating.textContent = `★ ${Number(item.rating).toLocaleString("pt-BR")}`;
    badgeRow.appendChild(rating);
  }
  const progress = progressText(item);
  if (progress) {
    const progressEl = document.createElement("span");
    progressEl.className = "card__progress";
    progressEl.textContent = progress;
    badgeRow.appendChild(progressEl);
  }
  const watchMinutes = itemWatchMinutes(item);
  if (watchMinutes) {
    const timeEl = document.createElement("span");
    timeEl.className = "card__watch-time";
    timeEl.textContent = `⏱ ${formatWatchTime(watchMinutes)}`;
    timeEl.title = "Tempo estimado assistido neste anime (episódios × duração média)";
    badgeRow.appendChild(timeEl);
  }
  body.appendChild(badgeRow);

  // "+ mais informações": esconde/mostra os controles de edição.
  const expanded = expandedItems.has(key);
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "card__more";
  toggle.textContent = expanded ? "− menos informações" : "+ mais informações";
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.addEventListener("click", () => {
    if (expandedItems.has(key)) expandedItems.delete(key);
    else expandedItems.add(key);
    renderMyList();
  });
  body.appendChild(toggle);

  if (expanded) {
    body.appendChild(createListControls(item));
    const detailButton = document.createElement("button");
    detailButton.type = "button";
    detailButton.className = "card__detail-link";
    detailButton.textContent = "Ver página do anime →";
    detailButton.addEventListener("click", () => openDetail(snapshot, mediaType));
    body.appendChild(detailButton);
  }

  card.appendChild(body);
  return card;
}

function setupMyList() {
  document.getElementById("my-list-top").addEventListener("click", openMyList);
  document.getElementById("minha-lista-voltar").addEventListener("click", () => showHomeView());
  document.querySelectorAll("[data-status-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      listFilter = button.dataset.statusFilter;
      document.querySelectorAll("[data-status-filter]").forEach((other) => {
        const isActive = other === button;
        other.classList.toggle("is-active", isActive);
        other.setAttribute("aria-pressed", String(isActive));
      });
      renderMyList();
    });
  });
}

/* ---------- Página de detalhes do anime ----------
   Dados da Kitsu (investigados em 17/12/2026): sinopse, datas,
   status, episódios, nota, gêneros, estúdio/produtoras
   (animeProductions com papel studio/producer) e criador original
   / direção (animeStaff com papéis "Original Creator"/"Director").
   A sinopse vem em inglês — a tela avisa, sem inventar tradução.
   Quando a fonte não tem um dado, mostramos "não informado". */
const GENRE_PT = {
  Action: "Ação", Adventure: "Aventura", Comedy: "Comédia", Drama: "Drama",
  Fantasy: "Fantasia", Horror: "Terror", Mecha: "Mecha", Music: "Música",
  Mystery: "Mistério", Police: "Policial", Psychological: "Psicológico",
  Romance: "Romance", "Sci-Fi": "Ficção científica", "Slice of Life": "Cotidiano",
  Space: "Espaço", Sports: "Esportes", Supernatural: "Sobrenatural",
  Thriller: "Suspense", School: "Escolar", Military: "Militar",
  Historical: "Histórico", MartialArts: "Artes marciais", "Martial Arts": "Artes marciais",
  Demons: "Demônios", Magic: "Magia", Vampire: "Vampiros", Game: "Jogos",
  Parody: "Paródia", Samurai: "Samurai", Seinen: "Seinen", Shounen: "Shounen",
  Shoujo: "Shoujo", Josei: "Josei", Kids: "Infantil", Cars: "Carros",
  Dementia: "Psicológico", Ecchi: "Ecchi", Harem: "Harém",
};

const AIRING_STATUS_PT = {
  current: "Em exibição",
  finished: "Finalizado",
  upcoming: "Ainda vai estrear",
  unreleased: "Ainda não lançado",
  tba: "Data a anunciar",
};

async function fetchAnimeDetail(externalId) {
  if (detailCache.has(externalId)) return detailCache.get(externalId);
  const params = new URLSearchParams({
    include: "genres,animeProductions.producer,animeStaff.person",
    "fields[anime]":
      "canonicalTitle,titles,synopsis,startDate,endDate,status,episodeCount,episodeLength,averageRating,ageRating,subtype,posterImage,coverImage",
    "fields[genres]": "name",
    "fields[animeProductions]": "role,producer",
    "fields[producers]": "name",
    "fields[animeStaff]": "role,person",
    "fields[people]": "name",
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${KITSU_API}/${encodeURIComponent(externalId)}?${params}`, {
      headers: { Accept: "application/vnd.api+json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Kitsu respondeu ${response.status}`);
    const json = await response.json();
    const included = json.included || [];
    const people = new Map(
      included.filter((i) => i.type === "people").map((i) => [i.id, i.attributes?.name])
    );
    const producers = new Map(
      included.filter((i) => i.type === "producers").map((i) => [i.id, i.attributes?.name])
    );
    const studios = [];
    const productionCompanies = [];
    included.filter((i) => i.type === "animeProductions").forEach((prod) => {
      const name = producers.get(prod.relationships?.producer?.data?.id);
      if (!name) return;
      if (prod.attributes?.role === "studio") studios.push(name);
      else if (prod.attributes?.role === "producer") productionCompanies.push(name);
    });
    const creators = [];
    const directors = [];
    included.filter((i) => i.type === "animeStaff").forEach((staff) => {
      const name = people.get(staff.relationships?.person?.data?.id);
      if (!name) return;
      const roles = String(staff.attributes?.role || "").split(",").map((r) => r.trim());
      if (roles.includes("Original Creator")) creators.push(name);
      if (roles.includes("Director")) directors.push(name);
    });
    const dedupe = (list) => [...new Map(list.map((n) => [n.toLowerCase(), n])).values()];
    const detail = {
      attrs: json.data?.attributes || {},
      genres: included.filter((i) => i.type === "genres").map((i) => i.attributes?.name).filter(Boolean),
      studios: dedupe(studios),
      productionCompanies: dedupe(productionCompanies)
        .filter((name) => !studios.some((s) => s.toLowerCase() === name.toLowerCase())),
      creators: dedupe(creators),
      directors: dedupe(directors),
    };
    detailCache.set(externalId, detail);
    return detail;
  } finally {
    clearTimeout(timeout);
  }
}

function openDetail(snapshot, mediaType = MEDIA_TYPES.anime) {
  if (currentView !== "detail") {
    detailState = {
      snapshot,
      mediaType,
      returnView: currentView,
      returnScroll: window.scrollY,
    };
  } else if (detailState) {
    detailState.snapshot = snapshot;
    detailState.mediaType = mediaType;
  }
  hideAllViews();
  currentView = "detail";
  document.getElementById("anime-detalhes").hidden = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
  renderDetail(null);
  fetchAnimeDetail(snapshot.externalId)
    .then((detail) => {
      if (currentView === "detail" && detailState?.snapshot.externalId === snapshot.externalId) {
        renderDetail(detail);
      }
    })
    .catch((error) => {
      console.error("ANIMSTAR: falha ao carregar detalhes", error);
      if (currentView === "detail" && detailState?.snapshot.externalId === snapshot.externalId) {
        renderDetail(null, true);
      }
    });
}

function closeDetail() {
  const target = detailState?.returnView || "home";
  const scroll = detailState?.returnScroll || 0;
  detailState = null;
  if (target === "list") {
    hideAllViews();
    currentView = "list";
    document.getElementById("minha-lista").hidden = false;
    renderMyList();
  } else if (target === "search") {
    showSearchView();
  } else if (target === "season") {
    hideAllViews();
    currentView = "season";
    document.getElementById("temporada-completa").hidden = false;
  } else if (target === "profile") {
    hideAllViews();
    currentView = "profile";
    document.getElementById("perfil").hidden = false;
  } else {
    showHomeView(false);
  }
  window.scrollTo({ top: scroll, behavior: "smooth" });
}

function detailFact(label, value) {
  const wrap = document.createElement("div");
  wrap.className = "detail__fact";
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  dd.textContent = value || "Não informado";
  if (!value) dd.className = "detail__unknown";
  wrap.append(dt, dd);
  return wrap;
}

/* Área "na minha lista" dos detalhes: adicionar ou editar
   pasta/status, episódio digitável, nota e remover — sincronizado. */
function renderDetailListArea() {
  const area = document.getElementById("detalhes-lista");
  if (!area || !detailState) return;
  const { snapshot, mediaType } = detailState;
  area.replaceChildren();
  const heading = document.createElement("h3");
  heading.className = "detail__list-title";
  heading.textContent = "✦ Na minha lista";
  area.appendChild(heading);

  const saved = myItems.get(itemKey(mediaType.id, mediaType.source, snapshot.externalId));
  if (!currentUser()) {
    const text = document.createElement("p");
    text.className = "detail__list-text";
    text.textContent = "Entre na sua conta para salvar este anime, marcar a pasta, o episódio e sua nota.";
    const login = document.createElement("button");
    login.type = "button";
    login.className = "btn btn--amber btn--small";
    login.textContent = "Entrar / criar conta";
    login.addEventListener("click", () => {
      pendingAdd = { snapshot, mediaType };
      openAuthModal("login", `Entre ou crie sua conta grátis para salvar “${snapshot.title}” na sua lista.`);
    });
    area.append(text, login);
    return;
  }
  if (!saved) {
    const text = document.createElement("p");
    text.className = "detail__list-text";
    text.textContent = "Este anime ainda não está na sua lista. Escolha a pasta:";
    area.appendChild(text);
    const options = document.createElement("div");
    options.className = "detail__status-options";
    Object.entries(STATUS_LABELS).forEach(([status, label]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "status-option";
      button.textContent = label;
      button.addEventListener("click", async () => {
        options.querySelectorAll("button").forEach((b) => { b.disabled = true; });
        try {
          await addSnapshotToList(snapshot, mediaType, status);
          showToast(`✦ “${snapshot.title}” entrou na sua lista: ${label}.`);
        } catch (error) {
          console.error("ANIMSTAR: falha ao adicionar pelos detalhes", error);
          if (error.status === 409) {
            await loadMyItems().catch(() => {});
            refreshCardButtons();
            renderDetailListArea();
          } else {
            showToast("Não consegui salvar agora. Verifique sua internet e tente de novo.");
            options.querySelectorAll("button").forEach((b) => { b.disabled = false; });
          }
        }
      });
      options.appendChild(button);
    });
    area.appendChild(options);
    return;
  }
  const summary = document.createElement("p");
  summary.className = "detail__list-text";
  const progress = progressText(saved);
  const watchMinutes = itemWatchMinutes(saved);
  summary.textContent =
    `${STATUS_LABELS[saved.status] || saved.status}` +
    (progress ? ` · ${progress}` : "") +
    (watchMinutes ? ` · ⏱ ${formatWatchTime(watchMinutes)} assistidos (estimativa)` : "") +
    (saved.rating !== null && saved.rating !== undefined
      ? ` · sua nota ★ ${Number(saved.rating).toLocaleString("pt-BR")}`
      : "");
  area.append(summary, createListControls(saved));
}

function renderDetail(detail, failed = false) {
  if (!detailState) return;
  const { snapshot } = detailState;
  const state = document.getElementById("detalhes-state");
  const content = document.getElementById("detalhes-conteudo");
  state.replaceChildren();
  content.replaceChildren();

  const attrs = detail?.attrs || {};
  const title = attrs.canonicalTitle || snapshot.title;
  const candidates = detail
    ? posterCandidatesFromAttrs(attrs)
    : snapshot.posterCandidates || (snapshot.poster ? [snapshot.poster] : []);
  // Mantém o snapshot atualizado com o total/capa estáveis dos detalhes.
  if (detail) {
    if (attrs.episodeCount) snapshot.totalEpisodes = attrs.episodeCount;
    if (attrs.episodeLength) {
      snapshot.episodeDurationMinutes = attrs.episodeLength;
      durationCache.set(String(snapshot.externalId), attrs.episodeLength);
      saveDurationCache();
    }
    const stable = candidates.find(isStableImageUrl);
    if (stable) snapshot.poster = stable;
    snapshot.posterCandidates = candidates;
  }

  const layout = document.createElement("div");
  layout.className = "detail__layout";
  layout.appendChild(createPosterWrap({ title, candidates, large: true }));

  const info = document.createElement("div");
  info.className = "detail__info";
  const heading = document.createElement("h2");
  heading.className = "detail__title";
  heading.id = "detalhes-title";
  heading.textContent = title;
  info.appendChild(heading);

  const altTitles = [attrs.titles?.en, attrs.titles?.ja_jp]
    .filter((t) => t && t !== title);
  if (altTitles.length) {
    const alt = document.createElement("p");
    alt.className = "detail__alt-titles";
    alt.textContent = altTitles.join(" · ");
    info.appendChild(alt);
  }

  if (!detail && !failed) {
    const loading = document.createElement("p");
    loading.className = "detail__loading";
    loading.textContent = "Buscando informações entre as estrelas…";
    info.appendChild(loading);
  }
  if (failed) {
    const errorBox = document.createElement("div");
    errorBox.className = "state__box state__box--error";
    const text = document.createElement("p");
    text.textContent = "Não consegui carregar as informações deste anime agora. Verifique sua internet e tente de novo.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--ghost";
    retry.textContent = "Tentar de novo";
    retry.addEventListener("click", () => openDetail(snapshot, detailState.mediaType));
    errorBox.append(text, retry);
    info.appendChild(errorBox);
  }

  if (detail) {
    const year = attrs.startDate ? attrs.startDate.slice(0, 4) : null;
    const start = formatDate(attrs.startDate);
    const end = formatDate(attrs.endDate);
    const rating = formatRating(attrs.averageRating);
    const facts = document.createElement("dl");
    facts.className = "detail__facts";
    facts.append(
      detailFact("Lançamento", start ? `${start}${year ? ` (${year})` : ""}` : null),
      detailFact("Status de exibição", AIRING_STATUS_PT[attrs.status] || attrs.status || null),
      detailFact("Episódios",
        attrs.episodeCount
          ? `${attrs.episodeCount}${attrs.episodeLength ? ` · ${attrs.episodeLength} min cada` : ""}`
          : "Total ainda não informado"),
      detailFact("Nota na Kitsu", rating ? `★ ${rating} de 10` : null),
      detailFact("Criador original", detail.creators.join(", ") || null),
      detailFact("Direção", detail.directors.join(", ") || null),
      detailFact("Estúdio (empresa que animou)", detail.studios.join(", ") || null),
      detailFact("Produtoras", detail.productionCompanies.join(", ") || null),
      detailFact("Classificação", attrs.ageRating || null),
      detailFact("Tipo", attrs.subtype || null),
    );
    if (end && attrs.endDate !== attrs.startDate) {
      facts.appendChild(detailFact("Terminou em", end));
    }
    info.appendChild(facts);

    if (detail.genres.length) {
      const genresTitle = document.createElement("h3");
      genresTitle.className = "detail__subtitle";
      genresTitle.textContent = "Gêneros";
      const chips = document.createElement("p");
      chips.className = "detail__genres";
      detail.genres.forEach((genre) => {
        const chip = document.createElement("span");
        chip.className = "genre-chip";
        chip.textContent = GENRE_PT[genre] || genre;
        chips.appendChild(chip);
      });
      info.append(genresTitle, chips);
    }

    const synopsisTitle = document.createElement("h3");
    synopsisTitle.className = "detail__subtitle";
    synopsisTitle.textContent = "Sinopse";
    const synopsis = document.createElement("p");
    synopsis.className = "detail__synopsis";
    synopsis.textContent = attrs.synopsis?.trim() || "Sinopse não informada pela fonte.";
    info.append(synopsisTitle, synopsis);
    if (attrs.synopsis?.trim()) {
      const note = document.createElement("p");
      note.className = "detail__source-note";
      note.textContent = "Sinopse em inglês, como publicada na Kitsu (a fonte dos dados).";
      info.appendChild(note);
    }
  }

  const listArea = document.createElement("div");
  listArea.className = "detail__list-area";
  listArea.id = "detalhes-lista";
  info.appendChild(listArea);

  layout.appendChild(info);
  content.appendChild(layout);

  const commentsArea = document.createElement("div");
  commentsArea.className = "comments";
  commentsArea.id = "detalhes-comentarios";
  content.appendChild(commentsArea);

  renderDetailListArea();
  renderComments();
}

function setupDetail() {
  document.getElementById("detalhes-voltar").addEventListener("click", closeDetail);
}

/* ---------- Comentários na página do anime ----------
   Leitura pública; comentar exige login; apagar só o próprio.
   Spoiler nasce borrado e só revela ao clicar naquele comentário.
   Texto do usuário entra sempre via textContent (nada de HTML
   injetado). Se a tabela comments ainda não existir (SQL v2 não
   rodado), a seção avisa com carinho e a página não quebra. */
const COMMENT_MAX = 1000;
let commentsToken = 0;

function formatCommentDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  }).format(date);
}

/* Leitura pública: usa a sessão se houver, senão só a chave pública. */
function publicRestFetch(path) {
  if (currentUser()) return restFetch(path);
  return supabaseFetch(path);
}

async function fetchCommentAuthors(userIds) {
  const authors = new Map();
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return authors;
  try {
    const rows = await publicRestFetch(
      `/rest/v1/profiles?select=id,username,display_name,avatar_url&id=in.(${ids.join(",")})`
    );
    (rows || []).forEach((row) => authors.set(row.id, row));
  } catch {
    /* antes do SQL v2, perfil de outra pessoa não é legível:
       o comentário aparece como "Usuário ANIMSTAR", sem quebrar */
  }
  if (currentUser() && myProfile) authors.set(currentUser().id, myProfile);
  return authors;
}

function createCommentElement(comment, author) {
  const li = document.createElement("li");
  li.className = "comment";

  const head = document.createElement("div");
  head.className = "comment__head";
  const name = author?.display_name?.trim() || author?.username || "Usuário ANIMSTAR";
  head.appendChild(createAvatarFor(author, name, "avatar--small"));
  const authorEl = document.createElement("span");
  authorEl.className = "comment__author";
  authorEl.textContent = name;
  head.appendChild(authorEl);
  if (author?.username) {
    const username = document.createElement("span");
    username.className = "comment__username";
    username.textContent = `@${author.username}`;
    head.appendChild(username);
  }
  const date = document.createElement("span");
  date.className = "comment__date";
  date.textContent = formatCommentDate(comment.created_at);
  head.appendChild(date);
  li.appendChild(head);

  if (comment.is_spoiler) {
    const wrap = document.createElement("div");
    wrap.className = "comment__spoiler-wrap";
    const body = document.createElement("p");
    body.className = "comment__body comment__body--spoiler";
    body.textContent = comment.body;
    body.setAttribute("aria-hidden", "true");
    const reveal = document.createElement("button");
    reveal.type = "button";
    reveal.className = "comment__reveal";
    reveal.textContent = "⚠ Spoiler — toque para revelar";
    reveal.setAttribute("aria-label", "Comentário com spoiler. Toque para revelar o texto.");
    reveal.addEventListener("click", () => {
      body.classList.remove("comment__body--spoiler");
      body.removeAttribute("aria-hidden");
      reveal.remove();
    });
    wrap.append(body, reveal);
    li.appendChild(wrap);
  } else {
    const body = document.createElement("p");
    body.className = "comment__body";
    body.textContent = comment.body;
    li.appendChild(body);
  }

  if (currentUser() && comment.user_id === currentUser().id) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "comment__delete";
    remove.textContent = "Apagar meu comentário";
    remove.addEventListener("click", async () => {
      if (!window.confirm("Apagar seu comentário?")) return;
      remove.disabled = true;
      try {
        await restFetch(`/rest/v1/comments?id=eq.${comment.id}`, { method: "DELETE" });
        li.remove();
        showToast("Comentário apagado.");
        const title = document.getElementById("comentarios-title");
        const list = document.getElementById("comentarios-lista");
        if (title && list) {
          const count = list.children.length;
          title.textContent = `💬 Comentários${count ? ` (${count})` : ""}`;
        }
      } catch (error) {
        console.error("ANIMSTAR: falha ao apagar comentário", error);
        remove.disabled = false;
        showToast("Não consegui apagar agora. Verifique sua internet e tente de novo.");
      }
    });
    li.appendChild(remove);
  }
  return li;
}

async function renderComments() {
  const area = document.getElementById("detalhes-comentarios");
  if (!area || !detailState) return;
  const { snapshot, mediaType } = detailState;
  const token = ++commentsToken;
  const stillHere = () =>
    token === commentsToken && currentView === "detail" &&
    detailState?.snapshot.externalId === snapshot.externalId;

  area.replaceChildren();
  const title = document.createElement("h3");
  title.className = "comments__title";
  title.id = "comentarios-title";
  title.textContent = "💬 Comentários";
  area.appendChild(title);

  // Formulário (ou convite para entrar)
  if (currentUser()) {
    const form = document.createElement("form");
    form.className = "comment-form";
    const textarea = document.createElement("textarea");
    textarea.rows = 3;
    textarea.maxLength = COMMENT_MAX;
    textarea.placeholder = `Elogie, opine, fale sobre “${snapshot.title}”…`;
    textarea.setAttribute("aria-label", "Escrever um comentário");
    const row = document.createElement("div");
    row.className = "comment-form__row";
    const spoilerLabel = document.createElement("label");
    spoilerLabel.className = "comment-form__spoiler";
    const spoilerBox = document.createElement("input");
    spoilerBox.type = "checkbox";
    spoilerLabel.append(spoilerBox, document.createTextNode("Contém spoiler"));
    const counter = document.createElement("span");
    counter.className = "comment-form__count";
    counter.textContent = `0/${COMMENT_MAX}`;
    textarea.addEventListener("input", () => {
      counter.textContent = `${textarea.value.length}/${COMMENT_MAX}`;
    });
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "btn btn--amber btn--small";
    submit.textContent = "Comentar";
    row.append(spoilerLabel, counter, submit);
    const message = document.createElement("p");
    message.className = "auth-message";
    message.hidden = true;
    form.append(textarea, row, message);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const body = textarea.value.trim();
      if (!body) {
        message.textContent = "Escreva alguma coisa antes de comentar. ✦";
        message.hidden = false;
        return;
      }
      submit.disabled = true;
      submit.textContent = "Enviando…";
      message.hidden = true;
      try {
        await restFetch("/rest/v1/comments", {
          method: "POST",
          body: {
            user_id: currentUser().id,
            media_type: mediaType.id,
            source: mediaType.source,
            external_id: String(snapshot.externalId),
            body,
            is_spoiler: spoilerBox.checked,
          },
          prefer: "return=representation",
        });
        showToast("✦ Comentário publicado!");
        renderComments();
      } catch (error) {
        console.error("ANIMSTAR: falha ao comentar", error);
        message.textContent = isMissingTableError(error)
          ? "Os comentários estão quase lá: falta rodar a atualização do banco (SQL v2). Tente de novo depois disso."
          : "Não consegui publicar agora. Verifique sua internet e tente de novo.";
        message.hidden = false;
        submit.disabled = false;
        submit.textContent = "Comentar";
      }
    });
    area.appendChild(form);
  } else {
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent = "Entre na sua conta para comentar e elogiar este anime.";
    const login = document.createElement("button");
    login.type = "button";
    login.className = "btn btn--amber btn--small";
    login.textContent = "Entrar / criar conta";
    login.addEventListener("click", () =>
      openAuthModal("login", "Entre ou crie sua conta grátis para comentar."));
    area.append(note, login);
  }

  const listWrap = document.createElement("div");
  area.appendChild(listWrap);
  const loading = document.createElement("p");
  loading.className = "comments__note";
  loading.textContent = "Carregando comentários…";
  listWrap.appendChild(loading);

  try {
    const query =
      `/rest/v1/comments?select=*` +
      `&media_type=eq.${encodeURIComponent(mediaType.id)}` +
      `&source=eq.${encodeURIComponent(mediaType.source)}` +
      `&external_id=eq.${encodeURIComponent(String(snapshot.externalId))}` +
      `&order=created_at.desc&limit=50`;
    const comments = await publicRestFetch(query);
    if (!stillHere()) return;
    const authors = await fetchCommentAuthors((comments || []).map((c) => c.user_id));
    if (!stillHere()) return;
    listWrap.replaceChildren();
    title.textContent = `💬 Comentários${comments?.length ? ` (${comments.length})` : ""}`;
    if (!comments?.length) {
      const empty = document.createElement("p");
      empty.className = "comments__empty";
      empty.textContent = "Nenhum comentário ainda — seja a primeira estrela a falar deste anime. ✦";
      listWrap.appendChild(empty);
      return;
    }
    const list = document.createElement("ul");
    list.className = "comments__list";
    list.id = "comentarios-lista";
    comments.forEach((comment) =>
      list.appendChild(createCommentElement(comment, authors.get(comment.user_id))));
    listWrap.appendChild(list);
  } catch (error) {
    if (!stillHere()) return;
    listWrap.replaceChildren();
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent = isMissingTableError(error)
      ? "✦ Os comentários estão quase lá! Falta só rodar a atualização do banco (arquivo supabase-schema-v2.sql) no Supabase — depois disso, a conversa aparece aqui."
      : "Não consegui carregar os comentários agora. Verifique sua internet e abra o anime de novo.";
    listWrap.appendChild(note);
  }
}

/* ---------- Cards do catálogo (DOM seguro, sem innerHTML) ---------- */
function entrySnapshot(entry, mediaType) {
  const attrs = entry.attributes || {};
  const candidates = posterCandidatesFromAttrs(attrs);
  return {
    externalId: String(entry.id),
    title: attrs.canonicalTitle || `${mediaType.singular} sem título`,
    // poster = primeira URL estável (para o banco); candidates =
    // todas, incluindo a assinada temporária, para exibir na hora.
    poster: candidates.find(isStableImageUrl) || null,
    posterCandidates: candidates,
    totalEpisodes: attrs.episodeCount || null,
    episodeDurationMinutes: attrs.episodeLength || null,
    subtype: attrs.subtype || null,
  };
}

const FORMAT_LABELS = {
  TV: "TV", movie: "Filme", OVA: "OVA", ONA: "ONA",
  special: "Especial", music: "Música",
};

function createCard(entry, mediaType = activeMedia(), { showFormat = false } = {}) {
  const attrs = entry.attributes || {};
  const snapshot = entrySnapshot(entry, mediaType);
  const title = snapshot.title;

  const item = document.createElement("li");
  item.className = "card";

  item.appendChild(createPosterWrap({
    title,
    candidates: snapshot.posterCandidates,
    onOpen: () => openDetail(snapshot, mediaType),
  }));

  const body = document.createElement("div");
  body.className = "card__body";

  const heading = document.createElement("h3");
  heading.className = "card__title";
  const titleButton = document.createElement("button");
  titleButton.type = "button";
  titleButton.className = "card__title-btn";
  titleButton.textContent = title;
  titleButton.setAttribute("aria-label", `Ver detalhes de ${title}`);
  titleButton.addEventListener("click", () => openDetail(snapshot, mediaType));
  heading.appendChild(titleButton);
  body.appendChild(heading);

  const meta = document.createElement("p");
  meta.className = "card__meta";

  if (showFormat && attrs.subtype) {
    const format = document.createElement("span");
    format.className = "card__format";
    format.textContent = FORMAT_LABELS[attrs.subtype] || attrs.subtype;
    meta.appendChild(format);
  }
  const rating = formatRating(attrs.averageRating);
  if (rating) {
    const ratingEl = document.createElement("span");
    ratingEl.className = "card__rating";
    ratingEl.textContent = `★ ${rating}`;
    ratingEl.setAttribute("aria-label", `Nota ${rating} de 10`);
    meta.appendChild(ratingEl);
  }
  if (attrs.episodeCount) {
    const eps = document.createElement("span");
    eps.textContent = `${attrs.episodeCount} ep.`;
    meta.appendChild(eps);
  }
  const date = formatDate(attrs.startDate);
  if (date) {
    const dateEl = document.createElement("span");
    dateEl.textContent = date;
    meta.appendChild(dateEl);
  }
  if (!meta.childNodes.length) {
    const soon = document.createElement("span");
    soon.textContent = "Estreia a anunciar";
    meta.appendChild(soon);
  }
  body.appendChild(meta);

  const add = document.createElement("button");
  add.type = "button";
  add.className = "card__add";
  add.addEventListener("click", () => requestAddToList(snapshot, mediaType));
  body.appendChild(add);
  const registryEntry = { button: add, snapshot, mediaType };
  cardButtons.push(registryEntry);
  updateCardButton(registryEntry);

  item.appendChild(body);
  return item;
}

/* ---------- Estados de cada seção ---------- */
function setLoading(stateEl, mediaType = activeMedia()) {
  stateEl.replaceChildren();
  const box = document.createElement("div");
  box.className = "state__box";
  const spinner = document.createElement("div");
  spinner.className = "spinner";
  spinner.setAttribute("aria-hidden", "true");
  const text = document.createElement("p");
  text.textContent = `Buscando estrelas… carregando ${mediaType.label.toLowerCase()}.`;
  box.append(spinner, text);
  stateEl.appendChild(box);
}

function setEmpty(stateEl, message) {
  stateEl.replaceChildren();
  const box = document.createElement("div");
  box.className = "state__box";
  const text = document.createElement("p");
  text.textContent = message;
  box.appendChild(text);
  stateEl.appendChild(box);
}

function setError(stateEl, onRetry, mediaType = activeMedia()) {
  stateEl.replaceChildren();
  const box = document.createElement("div");
  box.className = "state__box state__box--error";
  const text = document.createElement("p");
  text.textContent = `Ops! Não consegui carregar ${mediaType.label.toLowerCase()} agora. Verifique sua internet e tente de novo.`;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "btn btn--ghost";
  retry.textContent = "Tentar de novo";
  retry.addEventListener("click", onRetry);
  box.append(text, retry);
  stateEl.appendChild(box);
}

async function loadSection({ gridId, stateId, params, emptyMessage, mediaType = activeMedia() }) {
  const grid = document.getElementById(gridId);
  const state = document.getElementById(stateId);
  grid.replaceChildren();
  setLoading(state, mediaType);
  try {
    const items = await mediaType.fetchItems(params);
    state.replaceChildren();
    if (!items.length) {
      setEmpty(state, emptyMessage);
      return;
    }
    const fragment = document.createDocumentFragment();
    items.forEach((item) => fragment.appendChild(createCard(item, mediaType)));
    grid.appendChild(fragment);
  } catch (error) {
    console.error(`ANIMSTAR: falha ao carregar ${mediaType.label.toLowerCase()}`, error);
    setError(state, () => loadSection({ gridId, stateId, params, emptyMessage, mediaType }), mediaType);
  }
}

/* ---------- Temporada completa + arquivo de temporadas ----------
   TODOS os animes da temporada na Kitsu (TV, filme, OVA, ONA,
   especial, música), paginando com page[offset] até o total
   real (meta.count). Dá para viajar para qualquer estação/ano.
   Limite honesto: é tudo o que a Kitsu tem cadastrado naquela
   temporada — a fonte é a mesma da home, então nada some entre
   a vitrine e a lista completa. */
const SEASON_PAGE_SIZE = 20;
const SEASON_SORTS = {
  popularidade: "-userCount",
  nota: "-averageRating",
  "estreia-recente": "-startDate",
  "estreia-antiga": "startDate",
  // nome: a Kitsu não ordena por título (responde erro), então
  // buscamos a temporada inteira e ordenamos aqui no aparelho.
  nome: null,
};
let seasonArchive = null;
// { season, format, sort, offset, total, shown, loading, token }

function seasonArchiveParams(offset) {
  const params = {
    "filter[season]": seasonArchive.season.key,
    "filter[seasonYear]": String(seasonArchive.season.year),
    "page[limit]": String(SEASON_PAGE_SIZE),
    "page[offset]": String(offset),
    "fields[anime]":
      "canonicalTitle,subtype,episodeCount,episodeLength,averageRating,startDate,posterImage,coverImage,userCount",
  };
  if (seasonArchive.format !== "all") params["filter[subtype]"] = seasonArchive.format;
  const sort = SEASON_SORTS[seasonArchive.sort];
  if (sort) params.sort = sort;
  return params;
}

function updateSeasonArchiveHead() {
  const { season, total, shown } = seasonArchive;
  document.getElementById("temporada-completa-title").textContent =
    `${seasonLabel(season)} — todos os animes`;
  const count = document.getElementById("temporada-completa-count");
  count.textContent = total === null
    ? ""
    : `${total.toLocaleString("pt-BR")} ${total === 1 ? "anime" : "animes"} · mostrando ${shown.toLocaleString("pt-BR")}`;
  document.getElementById("temporada-estacao").value = season.key;
  document.getElementById("temporada-ano").value = String(season.year);
  document.getElementById("temporada-formato").value = seasonArchive.format;
  document.getElementById("temporada-ordem").value = seasonArchive.sort;
  const more = document.getElementById("temporada-carregar-mais");
  // Ordenando por nome, a temporada inteira já vem de uma vez.
  more.hidden = seasonArchive.sort === "nome" || !(total !== null && shown < total);
  more.disabled = seasonArchive.loading;
  more.textContent = seasonArchive.loading
    ? "Carregando…"
    : `Carregar mais animes (${shown.toLocaleString("pt-BR")} de ${(total || 0).toLocaleString("pt-BR")})`;
}

async function loadSeasonArchivePage() {
  const state = document.getElementById("temporada-completa-state");
  const grid = document.getElementById("temporada-completa-grid");
  const token = seasonArchive.token;
  seasonArchive.loading = true;
  updateSeasonArchiveHead();
  if (seasonArchive.shown === 0) setLoading(state, MEDIA_TYPES.anime);
  try {
    let entries;
    if (seasonArchive.sort === "nome") {
      // Busca a temporada inteira (páginas de 20) e ordena A–Z aqui.
      entries = [];
      let offset = 0;
      let total = null;
      do {
        const page = await fetchAnimePage(seasonArchiveParams(offset));
        total = page.total;
        entries.push(...page.items);
        offset += page.items.length;
        if (!page.items.length) break;
      } while (offset < total && offset < 1000);
      seasonArchive.total = total;
      entries.sort((a, b) =>
        String(a.attributes?.canonicalTitle || "")
          .localeCompare(String(b.attributes?.canonicalTitle || ""), "pt-BR")
      );
    } else {
      const page = await fetchAnimePage(seasonArchiveParams(seasonArchive.offset));
      entries = page.items;
      seasonArchive.total = page.total;
      seasonArchive.offset += page.items.length;
    }
    if (token !== seasonArchive.token || currentView !== "season") return;
    state.replaceChildren();
    if (!entries.length && seasonArchive.shown === 0) {
      setEmpty(state,
        `Nenhum anime cadastrado em ${seasonLabel(seasonArchive.season).toLowerCase()} com esse formato na Kitsu.`);
    }
    const fragment = document.createDocumentFragment();
    entries.forEach((entry) =>
      fragment.appendChild(createCard(entry, MEDIA_TYPES.anime, { showFormat: true })));
    grid.appendChild(fragment);
    seasonArchive.shown += entries.length;
    refreshCardButtons();
  } catch (error) {
    console.error("ANIMSTAR: falha ao carregar a temporada completa", error);
    if (token !== seasonArchive.token) return;
    if (seasonArchive.shown === 0) {
      setError(state, () => loadSeasonArchivePage(), MEDIA_TYPES.anime);
    } else {
      showToast("Não consegui carregar mais animes agora. Verifique sua internet e tente de novo.");
    }
  } finally {
    if (token === seasonArchive.token) {
      seasonArchive.loading = false;
      updateSeasonArchiveHead();
    }
  }
}

function openSeasonArchive(season, { keepFilters = false } = {}) {
  seasonArchive = {
    season,
    format: keepFilters ? (seasonArchive?.format || "all") : "all",
    sort: keepFilters ? (seasonArchive?.sort || "popularidade") : "popularidade",
    offset: 0,
    total: null,
    shown: 0,
    loading: false,
    token: (seasonArchive?.token || 0) + 1,
  };
  hideAllViews();
  currentView = "season";
  detailState = null;
  const section = document.getElementById("temporada-completa");
  section.hidden = false;
  document.getElementById("temporada-completa-grid").replaceChildren();
  document.getElementById("temporada-completa-state").replaceChildren();
  updateSeasonArchiveHead();
  section.scrollIntoView({ behavior: "smooth" });
  loadSeasonArchivePage();
}

function setupSeasonArchive() {
  document.getElementById("temporada-completa-voltar")
    .addEventListener("click", () => showHomeView());
  document.getElementById("temporada-carregar-mais")
    .addEventListener("click", () => {
      if (seasonArchive && !seasonArchive.loading) loadSeasonArchivePage();
    });
  document.getElementById("temporada-anterior")
    .addEventListener("click", () => {
      if (seasonArchive) openSeasonArchive(shiftSeason(seasonArchive.season, -1), { keepFilters: true });
    });
  document.getElementById("temporada-proxima")
    .addEventListener("click", () => {
      if (seasonArchive) openSeasonArchive(shiftSeason(seasonArchive.season, 1), { keepFilters: true });
    });
  function goToChosenSeason() {
    const key = document.getElementById("temporada-estacao").value;
    const year = Number(document.getElementById("temporada-ano").value);
    if (!Number.isInteger(year) || year < 1900 || year > 2035) {
      showToast("Digite um ano válido, entre 1900 e 2035.");
      return;
    }
    openSeasonArchive(seasonFromKeyYear(key, year), { keepFilters: true });
  }
  document.getElementById("temporada-ir").addEventListener("click", goToChosenSeason);
  document.getElementById("temporada-ano").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      goToChosenSeason();
    }
  });
  document.getElementById("temporada-formato").addEventListener("change", (event) => {
    if (!seasonArchive) return;
    seasonArchive.format = event.target.value;
    openSeasonArchive(seasonArchive.season, { keepFilters: true });
  });
  document.getElementById("temporada-ordem").addEventListener("change", (event) => {
    if (!seasonArchive) return;
    seasonArchive.sort = event.target.value;
    openSeasonArchive(seasonArchive.season, { keepFilters: true });
  });
}

/* ---------- Busca ---------- */
function setupSearch() {
  const form = document.getElementById("search-form");
  const input = document.getElementById("search-input");
  const results = document.getElementById("resultados");
  const home = document.getElementById("home-sections");
  const term = document.getElementById("resultados-termo");
  const back = document.getElementById("resultados-voltar");

  function closeResults() {
    input.value = "";
    showHomeView();
  }
  back.addEventListener("click", closeResults);

  // Logo (canto superior esquerdo) sempre volta para a tela inicial,
  // limpando a busca e saindo da Minha lista se estiver aberta.
  const logo = document.getElementById("logo-home");
  if (logo) {
    logo.addEventListener("click", (event) => {
      event.preventDefault();
      closeResults();
    });
  }
  const navHome = document.getElementById("nav-home");
  if (navHome) {
    navHome.addEventListener("click", (event) => {
      event.preventDefault();
      closeResults();
    });
  }
  const navSeason = document.getElementById("nav-season");
  if (navSeason) {
    navSeason.addEventListener("click", (event) => {
      event.preventDefault();
      openSeasonArchive(currentSeason());
    });
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = input.value.trim();
    const mediaType = activeMedia();
    if (!query) {
      showToast(`Digite o nome de ${mediaType.article} ${mediaType.singular} para buscar. ✦`);
      input.focus();
      return;
    }
    term.textContent = `“${query}”`;
    detailState = null;
    showSearchView();
    // Mantém a barra de busca e o botão Voltar visíveis, com os
    // resultados logo abaixo.
    back.scrollIntoView({ behavior: "smooth", block: "center" });
    loadSection({
      gridId: "resultados-grid",
      stateId: "resultados-state",
      params: mediaType.buildSearchParams(query),
      emptyMessage: `${mediaType.none} ${mediaType.singular} ${mediaType.found} para “${query}”. Tente outro nome.`,
      mediaType,
    });
  });
}

/* ---------- Início ---------- */
function init() {
  makeStars();
  setupMediaTabs();
  setupSearch();
  setupAuth();
  setupStatusPicker();
  setupMyList();
  setupProfile();
  setupDetail();
  setupSeasonArchive();
  updateAuthUI();

  // Seções da página inicial do tipo ativo (hoje: temporadas de anime).
  const mediaType = activeMedia();
  mediaType.homeSections().forEach((section) => {
    if (section.seasonLabelId) {
      const label = document.getElementById(section.seasonLabelId);
      label.textContent = section.seasonLabel;
      if (section.season) {
        label.setAttribute("aria-label",
          `Ver todos os animes de ${section.seasonLabel}`);
        label.addEventListener("click", () => openSeasonArchive(section.season));
      }
    }
    loadSection({ ...section, mediaType });
  });

  // Restaura a sessão salva (se houver) e carrega a lista do usuário.
  restoreSession().catch((error) =>
    console.error("ANIMSTAR: falha ao restaurar sessão", error)
  );
}

document.addEventListener("DOMContentLoaded", init);
