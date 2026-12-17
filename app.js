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
    synopsisLanguage: "en", // Kitsu publica a sinopse em inglês → traduzimos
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
    synopsisLanguage: "pt-BR", // TMDB já entrega sinopse em português: sem tradução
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
    synopsisLanguage: "pt-BR", // TMDB já entrega sinopse em português: sem tradução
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
    (error?.status === 404 && /comments|watch_activity|relation|table|schema cache/i.test(message));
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
let pendingOpenStats = false;
let pendingOpenProfile = false;
let authHashCaptured = false; // voltou do link de confirmação de e-mail
let myActivities = null; // registros de watch_activity (null = não carregado)
let activityTableAvailable = null; // null = ainda não sabemos (SQL v3)
const cardButtons = []; // { button, snapshot, mediaType } p/ atualizar "na lista"
const expandedItems = new Set(); // itens da lista com "+ mais informações" aberto
let currentView = "home"; // home | search | list | detail | profile | season | stats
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
  updateOnlineUI();
}

/* Tempo assistido por anime (total + cada anime, do maior
   para o menor). Morava no perfil; na v8 vive nas Estatísticas.
   Estimativa pela duração média do episódio. */
let watchTimeToken = 0;
async function renderWatchTime(box) {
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
  if (token !== watchTimeToken || currentView !== "stats" || !box.isConnected) return;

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

function openProfile() {
  if (!currentUser()) {
    pendingOpenProfile = true;
    openAuthModal("login", "Entre ou crie sua conta grátis para ver seu perfil.");
    return;
  }
  navigateTo({ name: "profile" });
}

async function showProfileView({ scroll = true } = {}) {
  hideAllViews();
  currentView = "profile";
  detailState = null;
  document.getElementById("perfil").hidden = false;
  updateHelpButton();
  if (scroll) document.getElementById("perfil").scrollIntoView({ behavior: "smooth" });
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
  document.getElementById("perfil-voltar").addEventListener("click", () => goBackOrHome());
  document.getElementById("perfil-estatisticas").addEventListener("click", openStats);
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
  if (message) setAuthMessage(message, true);
  openModal("auth");
  setTimeout(() => document.getElementById("auth-email").focus(), 50);
}

/* keepHistoryEntry: usado quando outro modal vai ocupar o
   mesmo passo do histórico logo em seguida (login → status). */
function closeAuthModal({ keepHistoryEntry = false } = {}) {
  document.getElementById("auth-modal").hidden = true;
  setAuthMessage(null);
  if (!keepHistoryEntry) closeModal("auth");
}

/* Depois de entrar/criar conta com sessão ativa. */
async function onSignedIn(welcomeMessage) {
  updateAuthUI();
  // Se vai abrir o modal de status, ele herda o passo do
  // histórico do modal de login (sem duplicar nem pular).
  closeAuthModal({ keepHistoryEntry: Boolean(pendingAdd) });
  showToast(welcomeMessage);
  restartPresence(); // agora conta como usuário logado
  await loadMyProfile().catch(() => {});
  await loadMyItems().catch(() => {});
  refreshCardButtons();
  if (detailState) {
    renderDetailListArea();
    renderComments();
  }
  if (pendingAdd) {
    const { snapshot, mediaType } = pendingAdd;
    pendingAdd = null;
    openStatusPicker(snapshot, mediaType);
  } else if (pendingOpenStats) {
    pendingOpenStats = false;
    openStats();
  } else if (pendingOpenProfile) {
    pendingOpenProfile = false;
    openProfile();
  } else if (pendingOpenList) {
    pendingOpenList = false;
    openMyList();
  } else if (currentView === "stats") {
    showStatsView({ scroll: false });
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
  myActivities = null;
  expandedItems.clear();
  pendingAdd = null;
  pendingOpenList = false;
  pendingOpenStats = false;
  pendingOpenProfile = false;
  updateAuthUI();
  refreshCardButtons();
  restartPresence(); // volta a contar como visitante
  if (["list", "profile", "stats"].includes(currentView)) {
    // Tela privada sem login não faz sentido: troca o passo
    // atual do histórico pela home (voltar não cai nela de novo).
    navigateTo({ name: "home" }, { replace: true });
  } else if (detailState) {
    renderDetailListArea();
    renderComments();
  }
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
    if (event.key !== "Escape") return;
    if (activeModal === "auth") closeAuthModal();
    else if (activeModal === "status") closeStatusPicker();
    else if (activeModal === "help") closeHelp();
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
  // Limpa o token do endereço e cai na home já como rota
  // válida (#/), sem quebrar o histórico.
  history.replaceState(
    { animstar: true, depth: 0, scrollY: 0 },
    "",
    `${window.location.pathname}${window.location.search}#/`
  );
  authHashCaptured = true;
  return true;
}

async function restoreSession() {
  const fromHash = authHashCaptured;
  if (!session) session = loadStoredSession();
  if (!session) {
    updateAuthUI();
    startPresence();
    return;
  }
  const fresh = await ensureFreshSession();
  if (!fresh && session.expires_at && session.expires_at < Math.floor(Date.now() / 1000)) {
    saveSession(null);
    updateAuthUI();
    startPresence();
    handleAuthRouteWithoutUser();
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
      startPresence();
      handleAuthRouteWithoutUser();
      return;
    }
  }
  updateAuthUI();
  startPresence(); // identidade já conhecida: logado ou visitante
  if (fromHash) showToast("✦ E-mail confirmado! Você já está dentro do ANIMSTAR.");
  await loadMyProfile().catch(() => {});
  await loadMyItems().catch(() => {});
  refreshCardButtons();
  // Se a pessoa abriu um link direto (detalhes/lista/perfil/
  // estatísticas), atualiza a tela agora que a conta carregou.
  if (currentView === "detail" && detailState) {
    renderDetailListArea();
    renderComments();
  } else if (currentView === "list") {
    renderMyList();
  } else if (currentView === "profile") {
    renderProfile();
  } else if (currentView === "stats") {
    showStatsView({ scroll: false });
  }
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
        if (currentView === "stats") showStatsView({ scroll: false });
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
  openModal("status");
}

function closeStatusPicker() {
  document.getElementById("status-modal").hidden = true;
  pickerTarget = null;
  closeModal("status");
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
  // Adicionar já como "Já assisti" conta os episódios de uma
  // vez: 4+ vira registro em bloco (não conta como hoje).
  const watched = episodesWatched(saved);
  if (watched > 0) {
    recordEpisodeDelta(saved, watched).catch(() => {});
  }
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
  document.getElementById("estatisticas").hidden = true;
  document.getElementById("temporada-completa").hidden = true;
}

/* ---------- Minha lista: tela, filtros e edição ---------- */
function showHomeView(scroll = true) {
  hideAllViews();
  currentView = "home";
  detailState = null;
  document.getElementById("inicio").hidden = false;
  document.getElementById("home-sections").hidden = false;
  updateHelpButton();
  if (scroll) document.getElementById("inicio").scrollIntoView({ behavior: "smooth" });
}

function showSearchView() {
  hideAllViews();
  currentView = "search";
  detailState = null;
  document.getElementById("inicio").hidden = false;
  document.getElementById("resultados").hidden = false;
  document.getElementById("resultados-voltar").hidden = false;
  updateHelpButton();
}

function openMyList() {
  if (!currentUser()) {
    pendingOpenList = true;
    openAuthModal("login", "Entre ou crie sua conta grátis para ver e montar sua lista.");
    return;
  }
  navigateTo({ name: "list" });
}

async function showMyListView({ scroll = true } = {}) {
  hideAllViews();
  currentView = "list";
  detailState = null;
  const section = document.getElementById("minha-lista");
  section.hidden = false;
  updateHelpButton();
  if (scroll) section.scrollIntoView({ behavior: "smooth" });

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
      retry.addEventListener("click", () => showMyListView());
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
        navigateTo({ name: "home" });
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

/* Salva uma mudança no item; se falhar, volta ao que estava e avisa.
   Depois de salvar, registra a atividade p/ Estatísticas:
   avanço de 1–3 episódios conta no dia; salto de 4+ vira bloco;
   corrigir para baixo reduz os registros mais recentes.
   O registro é "best-effort": se a tabela ainda não existir
   (SQL v3 não rodado), o item salva normalmente mesmo assim. */
async function updateListItem(item, patch) {
  const key = itemKey(item.media_type, item.source, item.external_id);
  const before = { ...item };
  const watchedBefore = episodesWatched(before);
  Object.assign(item, patch);
  const watchedAfter = episodesWatched(item);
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
    let saved = item;
    if (Array.isArray(rows) && rows[0]) {
      saved = rows[0];
      myItems.set(key, saved);
      renderMyList();
      refreshCardButtons();
      if (detailState) renderDetailListArea();
    }
    const delta = watchedAfter - watchedBefore;
    if (delta !== 0) {
      await recordEpisodeDelta(saved, delta).catch(() => {});
    }
    if ("started_at" in patch || "finished_at" in patch) {
      await syncBulkDates(saved).catch(() => {});
      if (currentView === "stats") showStatsView({ scroll: false });
    }
    return true;
  } catch (error) {
    console.error("ANIMSTAR: falha ao salvar item da lista", error);
    myItems.set(key, before);
    renderMyList();
    refreshCardButtons();
    if (detailState) renderDetailListArea();
    showToast("Não consegui salvar essa mudança. Verifique sua internet e tente de novo.");
    return false;
  }
}

async function removeListItem(item) {
  const confirmed = window.confirm(`Remover “${item.title_snapshot}” da sua lista?`);
  if (!confirmed) return;
  const key = itemKey(item.media_type, item.source, item.external_id);
  try {
    await restFetch(`/rest/v1/user_list_items?id=eq.${item.id}`, { method: "DELETE" });
    myItems.delete(key);
    if (myActivities) {
      myActivities = myActivities.filter((row) => row.list_item_id !== item.id);
    }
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

  // Datas da obra: quando começou e quando terminou de assistir.
  // Servem para distribuir nas Estatísticas o tempo de um salto
  // grande de episódios (4+ de uma vez) entre esses dias.
  const dateRow = document.createElement("div");
  dateRow.className = "list-card__row date-row";
  const todayKey = localDateKey(new Date());
  function makeDateField(labelText, field, value) {
    const wrap = document.createElement("label");
    wrap.className = "date-field";
    const label = document.createElement("span");
    label.textContent = labelText;
    const input = document.createElement("input");
    input.type = "date";
    input.className = "date-input";
    input.max = todayKey;
    input.value = value || "";
    input.setAttribute("aria-label", `${labelText} de ${item.title_snapshot}`);
    input.addEventListener("change", () => {
      const next = input.value || null;
      const started = field === "started_at" ? next : (item.started_at || null);
      const finished = field === "finished_at" ? next : (item.finished_at || null);
      if (next && next > todayKey) {
        input.value = value || "";
        showToast("Essa data ainda não chegou. Escolha um dia até hoje.");
        return;
      }
      if (started && finished && started > finished) {
        input.value = value || "";
        showToast("O início não pode ser depois do fim. Confira as datas.");
        return;
      }
      updateListItem(item, { [field]: next }).then((ok) => {
        if (ok && started && finished) {
          showToast("✦ Datas salvas! O tempo em bloco agora se distribui entre esses dias nas Estatísticas.");
        }
      });
    });
    wrap.append(label, input);
    return wrap;
  }
  dateRow.append(
    makeDateField("Comecei em", "started_at", item.started_at),
    makeDateField("Terminei em", "finished_at", item.finished_at)
  );
  const dateHint = document.createElement("p");
  dateHint.className = "date-hint";
  dateHint.textContent =
    "Marcou muitos episódios de uma vez? Informe as datas para o tempo cair nos períodos certos das Estatísticas.";
  dateRow.appendChild(dateHint);
  controls.appendChild(dateRow);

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
  document.getElementById("minha-lista-voltar").addEventListener("click", () => goBackOrHome());
  document.getElementById("minha-lista-estatisticas").addEventListener("click", openStats);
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
   A sinopse vem em inglês e é traduzida automaticamente
   para português (veja o módulo de tradução abaixo).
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

/* ---------- Temporada anterior / próxima e relacionados ----------
   A Kitsu liga as temporadas de uma franquia em
   /anime/{id}/media-relationships, com papéis prequel (anterior)
   e sequel (próxima) — confirmado em 17/12/2026 com Kusuriya no
   Hitorigoto: a 3rd Season (50021) aponta prequel → 2nd Season
   (48649) e sequel → 3rd Season Part 2 (50896), e os sentidos
   inversos batem. Outros papéis (side_story, spinoff etc.) viram
   a fileira discreta de "Relacionados". Adaptação (mangá/novel)
   e música ficam de fora. Franquia que a Kitsu não ligou
   simplesmente não mostra botões — nada de ligação inventada. */
const RELATION_ROLE_PT = {
  prequel: "Temporada anterior",
  sequel: "Próxima temporada",
  side_story: "História paralela",
  spinoff: "Spin-off",
  alternative_version: "Versão alternativa",
  summary: "Resumo",
  full_story: "História completa",
  parent_story: "História principal",
  other: "Relacionado",
};
const relationsCache = new Map(); // kitsu id → { previous, next, related }

async function fetchAnimeRelations(externalId) {
  const cacheKey = String(externalId);
  if (relationsCache.has(cacheKey)) return relationsCache.get(cacheKey);
  const params = new URLSearchParams({
    include: "destination",
    "page[limit]": "20",
    "fields[mediaRelationships]": "role,destination",
    "fields[anime]":
      "canonicalTitle,subtype,startDate,episodeCount,episodeLength,posterImage,coverImage",
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(
      `${KITSU_API}/${encodeURIComponent(externalId)}/media-relationships?${params}`,
      { headers: { Accept: "application/vnd.api+json" }, signal: controller.signal }
    );
    if (!response.ok) throw new Error(`Kitsu respondeu ${response.status}`);
    const json = await response.json();
    const included = new Map(
      (json.included || []).filter((i) => i.type === "anime").map((i) => [String(i.id), i])
    );
    const entries = [];
    (json.data || []).forEach((rel) => {
      const role = rel.attributes?.role;
      const dest = rel.relationships?.destination?.data;
      if (!role || !dest || dest.type !== "anime") return;
      const entry = included.get(String(dest.id));
      if (!entry) return;
      const attrs = entry.attributes || {};
      if (attrs.subtype === "music") return; // abertura/encerramento não é temporada
      entries.push({
        role,
        startDate: attrs.startDate || "",
        snapshot: entrySnapshot(entry, MEDIA_TYPES.anime),
      });
    });
    const byDate = (a, b) => a.startDate.localeCompare(b.startDate);
    const prequels = entries.filter((e) => e.role === "prequel").sort(byDate);
    const sequels = entries.filter((e) => e.role === "sequel").sort(byDate);
    // Anterior = prequel mais recente; próxima = sequel mais cedo.
    const previous = prequels.length ? prequels[prequels.length - 1] : null;
    const next = sequels.length ? sequels[0] : null;
    const chosen = new Set([previous, next].filter(Boolean).map((e) => e.snapshot.externalId));
    const related = entries
      .filter((e) => RELATION_ROLE_PT[e.role] && !chosen.has(e.snapshot.externalId))
      .sort(byDate)
      .slice(0, 8);
    const relations = { previous, next, related };
    relationsCache.set(cacheKey, relations);
    return relations;
  } finally {
    clearTimeout(timeout);
  }
}

function seasonNavButton(entry, direction) {
  const { snapshot } = entry;
  const button = document.createElement("button");
  button.type = "button";
  button.className = `detail__season-btn detail__season-btn--${direction}`;
  const label = direction === "previous" ? "← Temporada anterior" : "Próxima temporada →";
  button.setAttribute("aria-label", `${label}: ${snapshot.title}`);

  const thumb = document.createElement("span");
  thumb.className = "detail__season-thumb";
  thumb.appendChild(createPosterWrap({
    title: snapshot.title,
    candidates: snapshot.posterCandidates,
  }));

  const text = document.createElement("span");
  text.className = "detail__season-text";
  const labelEl = document.createElement("span");
  labelEl.className = "detail__season-label";
  labelEl.textContent = label;
  const titleEl = document.createElement("span");
  titleEl.className = "detail__season-title";
  titleEl.textContent = snapshot.title;
  text.append(labelEl, titleEl);
  const metaParts = [
    entry.startDate ? entry.startDate.slice(0, 4) : null,
    snapshot.subtype ? (FORMAT_LABELS[snapshot.subtype] || snapshot.subtype) : null,
    snapshot.totalEpisodes ? `${snapshot.totalEpisodes} ep.` : null,
  ].filter(Boolean);
  if (metaParts.length) {
    const meta = document.createElement("span");
    meta.className = "detail__season-meta";
    meta.textContent = metaParts.join(" · ");
    text.appendChild(meta);
  }
  // Anterior: capa à esquerda. Próxima: capa à direita, texto
  // alinhado à direita — a seta aponta para onde a pessoa vai.
  if (direction === "previous") button.append(thumb, text);
  else button.append(text, thumb);
  button.addEventListener("click", () => openDetail(snapshot, MEDIA_TYPES.anime));
  return button;
}

function relatedCard(entry) {
  const { snapshot } = entry;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "detail__related-card";
  button.setAttribute(
    "aria-label",
    `Ver detalhes de ${snapshot.title} (${RELATION_ROLE_PT[entry.role] || "Relacionado"})`
  );
  const thumb = document.createElement("span");
  thumb.className = "detail__related-thumb";
  thumb.appendChild(createPosterWrap({
    title: snapshot.title,
    candidates: snapshot.posterCandidates,
  }));
  const role = document.createElement("span");
  role.className = "detail__related-role";
  role.textContent = RELATION_ROLE_PT[entry.role] || "Relacionado";
  const title = document.createElement("span");
  title.className = "detail__related-title";
  title.textContent = snapshot.title;
  button.append(thumb, role, title);
  button.addEventListener("click", () => openDetail(snapshot, MEDIA_TYPES.anime));
  return button;
}

/* Desenha (ou redesenha) só a área de temporadas/relacionados,
   sem mexer no resto da página — comentários, lista e rolagem
   ficam intactos quando a resposta chega. */
function renderDetailRelations() {
  const area = document.getElementById("detalhes-relacionados");
  if (!area || !detailState) return;
  area.replaceChildren();
  const relations = detailState.relations;
  if (relations === undefined) {
    const loading = document.createElement("p");
    loading.className = "detail__relations-note";
    loading.textContent = "Procurando as temporadas vizinhas…";
    area.appendChild(loading);
    return;
  }
  if (relations === null) {
    const note = document.createElement("p");
    note.className = "detail__relations-note";
    note.textContent = "Não consegui buscar as temporadas vizinhas agora.";
    area.appendChild(note);
    return;
  }
  const { previous, next, related } = relations;
  if (previous || next) {
    const nav = document.createElement("nav");
    nav.className = "detail__season-nav";
    nav.setAttribute("aria-label", "Temporada anterior e próxima");
    if (previous) nav.appendChild(seasonNavButton(previous, "previous"));
    else {
      const spacer = document.createElement("span");
      spacer.setAttribute("aria-hidden", "true");
      nav.appendChild(spacer);
    }
    if (next) nav.appendChild(seasonNavButton(next, "next"));
    area.appendChild(nav);
  }
  if (related.length) {
    const heading = document.createElement("h3");
    heading.className = "detail__subtitle";
    heading.textContent = "Relacionados";
    const row = document.createElement("div");
    row.className = "detail__related-row";
    related.forEach((entry) => row.appendChild(relatedCard(entry)));
    area.append(heading, row);
  }
}

/* Snapshot rico (capa/título) guardado p/ a rota de detalhes
   desenhar na hora; num link direto, buscamos tudo da Kitsu. */
const detailSnapshots = new Map();

function openDetail(snapshot, mediaType = MEDIA_TYPES.anime) {
  detailSnapshots.set(String(snapshot.externalId), { snapshot, mediaType });
  navigateTo({ name: "detail", animeId: String(snapshot.externalId) });
}

function showDetailView(snapshot, mediaType = MEDIA_TYPES.anime, { scroll = true } = {}) {
  detailState = {
    snapshot,
    mediaType,
    // undefined = buscando · objeto = achou · null = falhou
    relations: relationsCache.get(String(snapshot.externalId)),
  };
  hideAllViews();
  currentView = "detail";
  document.getElementById("anime-detalhes").hidden = false;
  updateHelpButton();
  if (scroll) window.scrollTo({ top: 0, behavior: "smooth" });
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
  // Temporada anterior/próxima em paralelo: se falhar, a página
  // continua completa, só sem os botões de navegação.
  if (detailState.relations === undefined) {
    fetchAnimeRelations(snapshot.externalId)
      .then((relations) => {
        if (currentView === "detail" &&
            String(detailState?.snapshot.externalId) === String(snapshot.externalId)) {
          detailState.relations = relations;
          renderDetailRelations();
        }
      })
      .catch((error) => {
        console.error("ANIMSTAR: falha ao buscar temporadas vizinhas", error);
        if (currentView === "detail" &&
            String(detailState?.snapshot.externalId) === String(snapshot.externalId)) {
          detailState.relations = null;
          renderDetailRelations();
        }
      });
  }
}

function closeDetail() {
  goBackOrHome();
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

/* ---------- Sinopse em português (tradução automática) ----------
   A Kitsu publica a sinopse em inglês; o ANIMSTAR mostra em
   português por padrão, com botão para ver o original.
   Séries/filmes (TMDB, no futuro) já vêm em pt-BR e não passam
   por aqui — veja synopsisLanguage em MEDIA_TYPES.

   Serviço escolhido (investigado em 17/12/2026): MyMemory
   (api.mymemory.translated.net) — gratuito, sem chave, sem
   conta e com CORS liberado para qualquer site. Limites reais:
   até 500 bytes por chamada e cerca de 5.000 caracteres por dia
   por endereço de internet (IP) no uso anônimo. As alternativas
   testadas não serviram: LibreTranslate público hoje exige
   chave paga ou saiu do ar; Apertium não tem inglês→português;
   instâncias Lingva/SimplyTranslate/Mozhi falharam nos testes.

   Como o limite diário é por pessoa, o cache é a peça-chave:
   1) aparelho (localStorage) — reler não gasta tradução;
   2) compartilhado (tabela synopsis_translations, SQL v4) —
      quem traduz logado guarda para todo mundo, inclusive
      visitante deslogado, que só lê. Sem o SQL v4, tudo segue
      funcionando só com o cache do aparelho, sem erro na tela.
   A tradução é guardada junto de uma "impressão digital" do
   texto original: se a Kitsu mudar a sinopse, traduz de novo. */
const SYNOPSIS_TARGET_LANGUAGE = "pt-BR";
const SYNOPSIS_CHUNK_MAX_BYTES = 450; // folga abaixo dos 500 da MyMemory
const SYNOPSIS_LOCAL_CACHE_KEY = "animstar:sinopses-pt:v1";
const SYNOPSIS_LOCAL_CACHE_MAX = 150;
const synopsisMemoryCache = new Map(); // chave → tradução (nesta visita)
let synopsisToken = 0; // evita pintar tradução de anime já trocado

function synopsisHash(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  }
  return `${hash.toString(36)}-${text.length}`;
}

const synopsisCacheKey = (mediaType, externalId) =>
  itemKey(mediaType.id, mediaType.source, externalId);

/* Se um dia a fonte trouxer a sinopse já em português, não
   retraduzimos. Heurística simples: palavras típicas de cada
   idioma no texto; português precisa ganhar com folga. */
function looksPortuguese(text) {
  const lower = ` ${text.toLowerCase()} `;
  const count = (words) => words.reduce(
    (total, word) => total + (lower.split(` ${word} `).length - 1), 0);
  const pt = count(["de", "uma", "um", "que", "não", "com", "para", "sua", "seu",
    "história", "mundo", "vida", "jovem", "cidade", "quando", "também", "após"]);
  const en = count(["the", "and", "with", "his", "her", "who", "when", "their",
    "world", "life", "young", "city", "after", "from", "into", "this"]);
  return pt >= 4 && pt > en * 1.5;
}

const utf8ByteLength = (text) =>
  (typeof TextEncoder !== "undefined"
    ? new TextEncoder().encode(text).length
    : text.length);

/* Divide a sinopse em pedaços dentro do limite da API, sem
   cortar frases no meio quando possível: primeiro parágrafos,
   depois frases; frase gigante demais quebra em vírgulas e,
   em último caso, em palavras. Cada pedaço sabe como se junta
   ao anterior (" ", "\n\n" ou nada no primeiro). */
function splitSynopsisChunks(text, maxBytes = SYNOPSIS_CHUNK_MAX_BYTES) {
  const splitLong = (sentence) => {
    const parts = [];
    let rest = sentence.trim();
    while (utf8ByteLength(rest) > maxBytes) {
      const limit = Math.floor(maxBytes * 0.9);
      let cut = -1;
      for (const mark of ["; ", ", ", " — ", " - ", " "]) {
        const idx = rest.lastIndexOf(mark, limit);
        if (idx > limit * 0.4) { cut = idx + mark.trimEnd().length; break; }
      }
      if (cut <= 0) cut = limit;
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) parts.push(rest);
    return parts;
  };
  // Unidades = frases (ou pedaços de frase gigante), cada uma
  // sabendo o separador que vem antes dela.
  const units = [];
  text.split(/\n\s*\n/).forEach((paragraph, paragraphIndex) => {
    const protectedText = paragraph
      .replace(/\b(Dr|Mr|Mrs|Ms|St|Prof|Sr|Sra)\./g, "$1\u0001")
      .replace(/(\d)\.(\d)/g, "$1\u0001$2");
    const sentences = (protectedText.match(/[^.!?…]+[.!?…]+["”’)\]]*\s*|[^.!?…]+$/g) || [])
      .map((s) => s.replace(/\u0001/g, ".").trim())
      .filter(Boolean);
    sentences.forEach((sentence, sentenceIndex) => {
      splitLong(sentence).forEach((piece, pieceIndex) => {
        units.push({
          text: piece,
          sepBefore: sentenceIndex === 0 && pieceIndex === 0 && paragraphIndex > 0
            ? "\n\n" : " ",
        });
      });
    });
  });
  // Empacota as unidades até o limite, atravessando parágrafos
  // (a quebra de parágrafo viaja dentro do pedaço ou no joinWith).
  const chunks = [];
  let current = "";
  let currentJoinWith = "";
  units.forEach((unit) => {
    if (!current) {
      current = unit.text;
      currentJoinWith = chunks.length ? unit.sepBefore : "";
      return;
    }
    const candidate = current + unit.sepBefore + unit.text;
    if (utf8ByteLength(candidate) <= maxBytes) {
      current = candidate;
    } else {
      chunks.push({ text: current, joinWith: currentJoinWith });
      current = unit.text;
      currentJoinWith = unit.sepBefore;
    }
  });
  if (current) chunks.push({ text: current, joinWith: currentJoinWith });
  return chunks;
}

function decodeHtmlEntities(text) {
  return text
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}

/* Uma chamada à MyMemory. Ela às vezes responde HTTP 200 com o
   aviso de limite dentro do texto — isso NUNCA pode virar
   "tradução" guardada, então validamos antes de aceitar. */
async function translateChunkMyMemory(text) {
  const params = new URLSearchParams({ q: text, langpair: `en|${SYNOPSIS_TARGET_LANGUAGE}` });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(`https://api.mymemory.translated.net/get?${params}`, {
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    const translated = decodeHtmlEntities(
      String(data?.responseData?.translatedText || "")).trim();
    const warning = /MYMEMORY WARNING|YOU USED ALL|QUERY LENGTH LIMIT|INVALID (EMAIL|SOURCE|TARGET)|NO QUERY SPECIFIED/i;
    if (!response.ok || !translated || warning.test(translated)
        || data?.quotaFinished || String(data?.responseStatus) !== "200") {
      const error = new Error("MyMemory não traduziu agora");
      error.code = (response.status === 429 || data?.quotaFinished
        || /YOU USED ALL/i.test(translated)) ? "quota" : "translate";
      throw error;
    }
    return translated;
  } catch (error) {
    if (error.name === "AbortError") {
      const timeoutError = new Error("A tradução demorou demais");
      timeoutError.code = "timeout";
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/* Traduz a sinopse inteira, pedaço a pedaço em sequência
   (respeita o serviço gratuito e mostra o progresso). */
async function translateSynopsisText(original, onProgress) {
  const chunks = splitSynopsisChunks(original);
  let result = "";
  for (let i = 0; i < chunks.length; i += 1) {
    if (onProgress) onProgress(i + 1, chunks.length);
    const translated = await translateChunkMyMemory(chunks[i].text);
    result += chunks[i].joinWith + translated;
  }
  return result.trim();
}

/* ----- Cache no aparelho ----- */
function readLocalSynopsisCache() {
  try {
    return JSON.parse(localStorage.getItem(SYNOPSIS_LOCAL_CACHE_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function getLocalSynopsis(key, hash) {
  const entry = readLocalSynopsisCache()[key];
  return entry && entry.hash === hash && entry.text ? entry.text : null;
}

function saveLocalSynopsis(key, hash, text) {
  try {
    const cache = readLocalSynopsisCache();
    cache[key] = { hash, text, at: Date.now() };
    const keys = Object.keys(cache);
    if (keys.length > SYNOPSIS_LOCAL_CACHE_MAX) {
      keys.sort((a, b) => (cache[a].at || 0) - (cache[b].at || 0))
        .slice(0, keys.length - SYNOPSIS_LOCAL_CACHE_MAX)
        .forEach((old) => delete cache[old]);
    }
    localStorage.setItem(SYNOPSIS_LOCAL_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* sem localStorage ou cheio: segue sem cache do aparelho */
  }
}

/* ----- Cache compartilhado (SQL v4; antes dele, silêncio) ----- */
async function fetchSharedSynopsis(mediaType, externalId, hash) {
  try {
    const rows = await publicRestFetch(
      "/rest/v1/synopsis_translations?select=translated_text"
      + `&media_type=eq.${encodeURIComponent(mediaType.id)}`
      + `&source=eq.${encodeURIComponent(mediaType.source)}`
      + `&external_id=eq.${encodeURIComponent(externalId)}`
      + `&language=eq.${encodeURIComponent(SYNOPSIS_TARGET_LANGUAGE)}`
      + `&original_hash=eq.${encodeURIComponent(hash)}&limit=1`
    );
    return rows?.[0]?.translated_text || null;
  } catch {
    return null; // tabela ainda não existe (SQL v4) ou sem rede
  }
}

async function saveSharedSynopsis(mediaType, externalId, hash, text) {
  if (!currentUser()) return; // visitante só lê; quem guarda é logado
  try {
    await restFetch(
      "/rest/v1/synopsis_translations"
      + "?on_conflict=media_type,source,external_id,language,original_hash",
      {
        method: "POST",
        prefer: "resolution=ignore-duplicates,return=minimal",
        body: {
          media_type: mediaType.id,
          source: mediaType.source,
          external_id: String(externalId),
          language: SYNOPSIS_TARGET_LANGUAGE,
          original_hash: hash,
          translated_text: text,
          created_by: currentUser().id,
        },
      }
    );
  } catch {
    /* SQL v4 ainda não rodado ou corrida com outra pessoa:
       a tradução já está no aparelho, nada quebra */
  }
}

/* Ordem: memória da visita → aparelho → compartilhado → API.
   Tradução nova é guardada no aparelho sempre e, se logado,
   também no compartilhado para todo mundo. */
async function resolveSynopsisTranslation(mediaType, externalId, original, onProgress) {
  const key = synopsisCacheKey(mediaType, externalId);
  const hash = synopsisHash(original);
  const memory = synopsisMemoryCache.get(key);
  if (memory && memory.hash === hash) return memory.text;
  const local = getLocalSynopsis(key, hash);
  if (local) {
    synopsisMemoryCache.set(key, { hash, text: local });
    return local;
  }
  const shared = await fetchSharedSynopsis(mediaType, externalId, hash);
  if (shared) {
    saveLocalSynopsis(key, hash, shared);
    synopsisMemoryCache.set(key, { hash, text: shared });
    return shared;
  }
  const translated = await translateSynopsisText(original, onProgress);
  saveLocalSynopsis(key, hash, translated);
  synopsisMemoryCache.set(key, { hash, text: translated });
  saveSharedSynopsis(mediaType, externalId, hash, translated);
  return translated;
}

/* Monta a seção "Sinopse" da página de detalhes: português por
   padrão, botão para o original em inglês (e voltar), estado de
   carregamento e, se a tradução falhar, original com aviso e
   botão de tentar de novo. Título nunca é traduzido. */
function buildSynopsisSection(info, attrs, snapshot, mediaType) {
  const original = attrs.synopsis?.trim() || "";
  const head = document.createElement("div");
  head.className = "detail__synopsis-head";
  const title = document.createElement("h3");
  title.className = "detail__subtitle detail__subtitle--synopsis";
  title.textContent = "Sinopse";
  head.appendChild(title);

  const body = document.createElement("p");
  body.className = "detail__synopsis";
  body.setAttribute("aria-live", "polite");
  const note = document.createElement("p");
  note.className = "detail__source-note";

  if (!original) {
    body.textContent = "Sinopse não informada pela fonte.";
    info.append(head, body);
    return;
  }
  if (mediaType.synopsisLanguage === SYNOPSIS_TARGET_LANGUAGE
      || looksPortuguese(original)) {
    body.textContent = original;
    note.textContent = "Sinopse em português, como publicada na fonte.";
    info.append(head, body, note);
    return;
  }

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "btn btn--ghost detail__synopsis-toggle";
  toggle.textContent = "Ver original (inglês)";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "btn btn--ghost detail__synopsis-toggle";
  retry.textContent = "Tentar traduzir de novo";
  retry.hidden = true;
  head.append(toggle, retry);
  info.append(head, body, note);

  const token = ++synopsisToken;
  const stillHere = () => token === synopsisToken
    && currentView === "detail"
    && String(detailState?.snapshot.externalId) === String(snapshot.externalId);
  let mode = "loading"; // loading | pt | en | error
  let translated = null;

  const paint = () => {
    retry.hidden = mode !== "error";
    if (mode === "pt") {
      body.classList.remove("detail__synopsis--loading");
      body.textContent = translated;
      toggle.textContent = "Ver original (inglês)";
      toggle.hidden = false;
      note.textContent = "Tradução automática (MyMemory) da sinopse em inglês "
        + "da Kitsu. Nomes e termos podem variar um pouco.";
    } else if (mode === "en") {
      body.classList.remove("detail__synopsis--loading");
      body.textContent = original;
      toggle.textContent = "Ver tradução (português)";
      toggle.hidden = !translated;
      note.textContent = "Sinopse original em inglês, como publicada na Kitsu.";
    } else if (mode === "error") {
      body.classList.remove("detail__synopsis--loading");
      body.textContent = original;
      toggle.hidden = true;
      note.textContent = note.dataset.message
        || "Não consegui traduzir agora. Sinopse original em inglês, da Kitsu.";
    }
  };

  const load = async () => {
    mode = "loading";
    retry.hidden = true;
    toggle.hidden = false;
    toggle.textContent = "Ver original (inglês)";
    body.classList.add("detail__synopsis--loading");
    body.textContent = "Traduzindo sinopse…";
    note.textContent = "";
    try {
      translated = await resolveSynopsisTranslation(
        mediaType, snapshot.externalId, original,
        (done, total) => {
          if (stillHere() && mode === "loading" && total > 1) {
            body.textContent = `Traduzindo sinopse… (parte ${done} de ${total})`;
          }
        }
      );
      if (!stillHere()) return;
      if (mode === "loading") mode = "pt";
      paint();
    } catch (error) {
      if (!stillHere()) return;
      mode = "error";
      note.dataset.message = error.code === "quota"
        ? "O limite gratuito de traduções de hoje acabou por aqui. "
          + "Sinopse original em inglês — tente de novo amanhã."
        : "Não consegui traduzir agora (conexão ou serviço de tradução). "
          + "Sinopse original em inglês, da Kitsu.";
      paint();
    }
  };

  toggle.addEventListener("click", () => {
    if (mode === "pt") mode = "en";
    else if (mode === "en" && translated) mode = "pt";
    else if (mode === "loading") mode = "en"; // lê o original enquanto traduz
    paint();
  });
  retry.addEventListener("click", load);
  load();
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
    if (attrs.canonicalTitle) snapshot.title = attrs.canonicalTitle;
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

    buildSynopsisSection(info, attrs, snapshot, detailState.mediaType);
  }

  const relationsArea = document.createElement("div");
  relationsArea.className = "detail__relations";
  relationsArea.id = "detalhes-relacionados";
  info.appendChild(relationsArea);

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

  renderDetailRelations();
  renderDetailListArea();
  renderComments();
  if (detail) applyPendingScroll();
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
    applyPendingScroll();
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
    applyPendingScroll();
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

function openSeasonArchive(season, { keepFilters = false, replace = false } = {}) {
  navigateTo({
    name: "season",
    seasonKey: season.key,
    seasonYear: season.year,
    format: keepFilters ? (seasonArchive?.format || "all") : "all",
    sort: keepFilters ? (seasonArchive?.sort || "popularidade") : "popularidade",
  }, { replace });
}

function showSeasonView(season, { format = "all", sort = "popularidade", scroll = true } = {}) {
  const grid = document.getElementById("temporada-completa-grid");
  const sameArchive = seasonArchive &&
    seasonArchive.season.key === season.key &&
    seasonArchive.season.year === season.year &&
    seasonArchive.format === format &&
    seasonArchive.sort === sort &&
    seasonArchive.shown > 0 && grid.children.length > 0;
  if (sameArchive && !scroll) {
    // Voltando pelo histórico: mantém as páginas já carregadas.
    hideAllViews();
    currentView = "season";
    detailState = null;
    document.getElementById("temporada-completa").hidden = false;
    updateHelpButton();
    updateSeasonArchiveHead();
    return;
  }
  seasonArchive = {
    season,
    format,
    sort,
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
  updateHelpButton();
  document.getElementById("temporada-completa-grid").replaceChildren();
  document.getElementById("temporada-completa-state").replaceChildren();
  updateSeasonArchiveHead();
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
  loadSeasonArchivePage();
}

function setupSeasonArchive() {
  document.getElementById("temporada-completa-voltar")
    .addEventListener("click", () => goBackOrHome());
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
    // Filtro não é uma tela nova: troca o passo atual.
    openSeasonArchive(seasonArchive.season, { keepFilters: true, replace: true });
  });
  document.getElementById("temporada-ordem").addEventListener("change", (event) => {
    if (!seasonArchive) return;
    seasonArchive.sort = event.target.value;
    openSeasonArchive(seasonArchive.season, { keepFilters: true, replace: true });
  });
}

/* ---------- Busca ---------- */
/* Desenha a tela de resultados de um termo (link direto,
   voltar do navegador ou busca nova passam por aqui). */
let lastSearchQuery = null;
function showSearchResults(query, { scroll = true } = {}) {
  const input = document.getElementById("search-input");
  const term = document.getElementById("resultados-termo");
  const back = document.getElementById("resultados-voltar");
  const mediaType = activeMedia();
  input.value = query;
  term.textContent = `“${query}”`;
  showSearchView();
  if (scroll) back.scrollIntoView({ behavior: "smooth", block: "center" });
  // Voltando pelo histórico para a mesma busca, reaproveita os
  // resultados já na tela (preserva contexto e rolagem).
  const grid = document.getElementById("resultados-grid");
  if (!scroll && lastSearchQuery === query && grid.children.length) return;
  lastSearchQuery = query;
  loadSection({
    gridId: "resultados-grid",
    stateId: "resultados-state",
    params: mediaType.buildSearchParams(query),
    emptyMessage: `${mediaType.none} ${mediaType.singular} ${mediaType.found} para “${query}”. Tente outro nome.`,
    mediaType,
  });
}

function setupSearch() {
  const form = document.getElementById("search-form");
  const input = document.getElementById("search-input");
  const back = document.getElementById("resultados-voltar");

  // Voltar interno = voltar do navegador (mesmo passo).
  back.addEventListener("click", () => goBackOrHome());

  // Logo e "Início" sempre vão para a página inicial (passo
  // novo no histórico), limpando a busca.
  function goHome(event) {
    event.preventDefault();
    input.value = "";
    if (currentView === "home") {
      document.getElementById("inicio").scrollIntoView({ behavior: "smooth" });
      return;
    }
    navigateTo({ name: "home" });
  }
  document.getElementById("logo-home").addEventListener("click", goHome);
  document.getElementById("nav-home").addEventListener("click", goHome);
  document.getElementById("nav-season").addEventListener("click", (event) => {
    event.preventDefault();
    openSeasonArchive(currentSeason());
  });
  document.getElementById("nav-stats").addEventListener("click", (event) => {
    event.preventDefault();
    openStats();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = input.value.trim();
    const mediaType = activeMedia();
    if (!query) {
      showToast(`Digite o nome de ${mediaType.article} ${mediaType.singular} para buscar. ✦`);
      input.focus();
      return;
    }
    navigateTo({ name: "search", query });
  });
}

/* ============================================================
   v8 — Histórico (voltar do celular), modais e ajuda
   ============================================================
   Cada tela é um passo no histórico do navegador, com endereço
   legível no hash (#/anime/123, #/minha-lista...). Assim o
   botão voltar do Android volta para a tela anterior dentro do
   ANIMSTAR, dá para recarregar/compartilhar o link de uma tela
   e funciona igual no site publicado e na prévia de arquivo
   único. Na home, voltar sai do site normalmente.
   Modal aberto também é um passo: voltar fecha o modal primeiro. */

/* --- Funções puras de rota (testáveis fora do navegador) --- */
// ROUTER_PURE_START
const SEASON_SLUGS = {
  inverno: "winter", winter: "winter",
  primavera: "spring", spring: "spring",
  verao: "summer", "verão": "summer", summer: "summer",
  outono: "fall", fall: "fall",
};
const SEASON_SLUG_BY_KEY = {
  winter: "inverno", spring: "primavera", summer: "verao", fall: "outono",
};

function parseRoute(hash) {
  const raw = String(hash || "").replace(/^#/, "");
  if (!raw || raw === "/" || raw === "inicio" || raw === "conteudo") {
    return { name: "home" };
  }
  const [path, queryString = ""] = raw.split("?");
  const query = new URLSearchParams(queryString);
  const parts = path.replace(/^\//, "").split("/").filter(Boolean)
    .map((part) => decodeURIComponent(part));
  if (!parts.length) return { name: "home" };
  const [head, arg] = parts;
  if (head === "busca") return { name: "search", query: query.get("q") || "" };
  if (head === "minha-lista") return { name: "list" };
  if (head === "perfil") return { name: "profile" };
  if (head === "estatisticas") return { name: "stats" };
  if (head === "anime" && arg) return { name: "detail", animeId: arg };
  if (head === "temporada") {
    if (!arg) {
      const current = currentSeason();
      return { name: "season", seasonKey: current.key, seasonYear: current.year, format: "all", sort: "popularidade" };
    }
    const match = arg.match(/^(.+)-(\d{4})$/);
    const seasonKey = match ? SEASON_SLUGS[match[1].toLowerCase()] : null;
    if (seasonKey) {
      return {
        name: "season",
        seasonKey,
        seasonYear: Number(match[2]),
        format: query.get("formato") || "all",
        sort: query.get("ordem") || "popularidade",
      };
    }
  }
  return { name: "home" };
}

function routeHash(route) {
  switch (route.name) {
    case "search":
      return `#/busca?q=${encodeURIComponent(route.query || "")}`;
    case "list":
      return "#/minha-lista";
    case "profile":
      return "#/perfil";
    case "stats":
      return "#/estatisticas";
    case "detail":
      return `#/anime/${encodeURIComponent(route.animeId)}`;
    case "season": {
      const slug = `${SEASON_SLUG_BY_KEY[route.seasonKey] || "inverno"}-${route.seasonYear}`;
      const params = new URLSearchParams();
      if (route.format && route.format !== "all") params.set("formato", route.format);
      if (route.sort && route.sort !== "popularidade") params.set("ordem", route.sort);
      const qs = params.toString();
      return `#/temporada/${slug}${qs ? `?${qs}` : ""}`;
    }
    default:
      return "#/";
  }
}
// ROUTER_PURE_END

let lastRouteHash = "#/";
let pendingScrollRestore = null;
let pendingScrollTimer = null;

function applyPendingScroll() {
  if (pendingScrollRestore === null) return;
  const y = pendingScrollRestore;
  requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "instant" }));
  // Conteúdo assíncrono (busca/temporada/detalhes) pode chamar
  // de novo quando terminar de carregar; depois disso, limpa
  // para não brigar com a rolagem da pessoa.
  clearTimeout(pendingScrollTimer);
  pendingScrollTimer = setTimeout(() => { pendingScrollRestore = null; }, 1500);
}

function saveScrollToState() {
  const state = history.state;
  if (state?.animstar && !state.modal) {
    history.replaceState({ ...state, scrollY: window.scrollY }, "", window.location.hash || "#/");
  }
}

function setNavActive(viewName) {
  const map = { home: "nav-home", season: "nav-season", stats: "nav-stats" };
  ["nav-home", "nav-season", "nav-stats"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("is-active", map[viewName] === id);
  });
}

const AUTH_VIEWS = ["list", "profile", "stats"];

/* Desenha a tela de uma rota (sem mexer no histórico). */
function renderRoute(route, { scroll = true, restoreScrollY = null } = {}) {
  lastRouteHash = routeHash(route);
  pendingScrollRestore = restoreScrollY;
  setNavActive(route.name);

  if (AUTH_VIEWS.includes(route.name) && !currentUser()) {
    if (session?.access_token) {
      // Link direto com sessão ainda restaurando: mostra a tela
      // com aviso de carregando; restoreSession redesenha depois.
      hideAllViews();
      currentView = route.name;
      detailState = null;
      const sectionId = { list: "minha-lista", profile: "perfil", stats: "estatisticas" }[route.name];
      document.getElementById(sectionId).hidden = false;
      const stateId = { list: "minha-lista-state", stats: "estatisticas-state" }[route.name];
      if (stateId) setLoading(document.getElementById(stateId), MEDIA_TYPES.anime);
      updateHelpButton();
      return;
    }
    // Sem login: volta para a home (trocando este passo) e
    // convida a entrar; depois do login, continua para a tela.
    history.replaceState(
      { animstar: true, depth: history.state?.depth || 0, scrollY: 0 },
      "", "#/"
    );
    lastRouteHash = "#/";
    setNavActive("home");
    showHomeView(false);
    if (route.name === "list") pendingOpenList = true;
    if (route.name === "profile") pendingOpenProfile = true;
    if (route.name === "stats") pendingOpenStats = true;
    openAuthModal("login", "Entre ou crie sua conta grátis para ver esta tela.");
    return;
  }

  switch (route.name) {
    case "search":
      if (route.query) showSearchResults(route.query, { scroll });
      else showHomeView(scroll);
      break;
    case "list":
      showMyListView({ scroll });
      break;
    case "profile":
      showProfileView({ scroll });
      break;
    case "stats":
      showStatsView({ scroll });
      break;
    case "detail": {
      const known = detailSnapshots.get(String(route.animeId));
      const saved = [...myItems.values()].find(
        (item) => String(item.external_id) === String(route.animeId)
      );
      const snapshot = known?.snapshot || (saved
        ? snapshotFromListItem(saved)
        : {
            externalId: String(route.animeId),
            title: "Carregando anime…",
            poster: null,
            posterCandidates: [],
            totalEpisodes: null,
            episodeDurationMinutes: null,
          });
      showDetailView(snapshot, known?.mediaType || MEDIA_TYPES.anime, { scroll });
      break;
    }
    case "season":
      showSeasonView(seasonFromKeyYear(route.seasonKey, route.seasonYear), {
        format: route.format || "all",
        sort: route.sort || "popularidade",
        scroll,
      });
      break;
    default:
      showHomeView(scroll);
  }
  updateHelpButton();
  if (restoreScrollY !== null) applyPendingScroll();
}

/* Navega para uma rota criando um passo novo no histórico
   (ou trocando o passo atual, com replace). */
function navigateTo(route, { replace = false } = {}) {
  const hash = routeHash(route);
  const state = history.state || {};
  if (activeModal) {
    // Um modal aberto ocupa o passo atual: a tela nova herda
    // esse passo (ex.: login → Minha lista), sem duplicar.
    const name = activeModal;
    activeModal = null;
    document.getElementById(MODAL_IDS[name]).hidden = true;
    history.replaceState(
      { animstar: true, depth: state.depth || 1, scrollY: 0 }, "", hash
    );
    renderRoute(route, { scroll: true });
    return;
  }
  if (hash === lastRouteHash && !replace) {
    renderRoute(route, { scroll: true }); // mesma tela: só redesenha
    return;
  }
  saveScrollToState();
  if (replace) {
    history.replaceState(
      { animstar: true, depth: state.depth || 0, scrollY: 0 }, "", hash
    );
  } else {
    history.pushState(
      { animstar: true, depth: (state.depth || 0) + 1, scrollY: 0 }, "", hash
    );
  }
  renderRoute(route, { scroll: true });
}

/* Botões "Voltar" internos: mesmo comportamento do voltar
   do aparelho. Sem passo anterior, vai para a home. */
function goBackOrHome() {
  if ((history.state?.depth || 0) > 0) {
    history.back();
  } else {
    navigateTo({ name: "home" }, { replace: true });
  }
}

/* Sessão não restaurou e a tela atual pede login. */
function handleAuthRouteWithoutUser() {
  if (AUTH_VIEWS.includes(currentView) && !currentUser()) {
    const route = { name: currentView };
    history.replaceState(
      { animstar: true, depth: history.state?.depth || 0, scrollY: 0 },
      "", "#/"
    );
    lastRouteHash = "#/";
    setNavActive("home");
    showHomeView(false);
    if (route.name === "list") pendingOpenList = true;
    if (route.name === "profile") pendingOpenProfile = true;
    if (route.name === "stats") pendingOpenStats = true;
    openAuthModal("login", "Entre ou crie sua conta grátis para ver esta tela.");
  }
}

function initRoute() {
  const route = parseRoute(window.location.hash);
  if (route.name === "home") {
    history.replaceState({ animstar: true, depth: 0, scrollY: 0 }, "", "#/");
    renderRoute(route, { scroll: false });
    window.scrollTo({ top: 0, behavior: "instant" });
  } else {
    // Link direto para uma tela: coloca a home embaixo dela,
    // para o voltar cair na home (e só depois sair do site).
    history.replaceState({ animstar: true, depth: 0, scrollY: 0 }, "", "#/");
    history.pushState({ animstar: true, depth: 1, scrollY: 0 }, "", routeHash(route));
    renderRoute(route, { scroll: true });
  }
}

function setupRouter() {
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";

  window.addEventListener("popstate", () => {
    if (suppressNextPop) {
      suppressNextPop = false;
      return;
    }
    const state = history.state || {};
    if (activeModal && !state.modal) {
      // Voltar com modal aberto: fecha só o modal.
      const name = activeModal;
      activeModal = null;
      document.getElementById(MODAL_IDS[name]).hidden = true;
      if (name === "status") pickerTarget = null;
      if (name === "help") returnHelpFocus();
      return;
    }
    if (state.modal) {
      // Avançar de volta para o passo de um modal.
      activeModal = state.modal;
      showModalUI(state.modal);
      return;
    }
    renderRoute(parseRoute(window.location.hash), {
      scroll: false,
      restoreScrollY: state.scrollY || 0,
    });
  });

  window.addEventListener("hashchange", () => {
    if (window.location.hash.includes("access_token")) {
      // Retorno do link de e-mail na mesma aba.
      captureSessionFromHash();
      lastRouteHash = "#/";
      setNavActive("home");
      showHomeView(false);
      restoreSession().catch(() => {});
      return;
    }
    if (window.location.hash === lastRouteHash) return; // popstate já cuidou
    if (activeModal) return;
    // Endereço editado na mão ou link de âncora: vira uma tela.
    const route = parseRoute(window.location.hash);
    history.replaceState(
      { animstar: true, depth: (history.state?.depth || 0) + 1, scrollY: 0 },
      "", routeHash(route)
    );
    renderRoute(route, { scroll: true });
  });

  let scrollTimer = null;
  window.addEventListener("scroll", () => {
    if (activeModal) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(saveScrollToState, 200);
  }, { passive: true });
}

/* ---------- Modais como passo do histórico ---------- */
const MODAL_IDS = { auth: "auth-modal", status: "status-modal", help: "help-modal" };
let activeModal = null;
let suppressNextPop = false;

function showModalUI(name) {
  Object.entries(MODAL_IDS).forEach(([key, id]) => {
    document.getElementById(id).hidden = key !== name;
  });
}

function openModal(name) {
  if (activeModal === name) {
    showModalUI(name);
    return;
  }
  const state = history.state || {};
  if (activeModal) {
    // Troca de modal (login → status): mesmo passo, novo modal.
    history.replaceState(
      { ...state, animstar: true, modal: name },
      "", window.location.hash || "#/"
    );
  } else {
    saveScrollToState();
    history.pushState(
      {
        animstar: true,
        depth: (state.depth || 0) + 1,
        scrollY: window.scrollY,
        modal: name,
      },
      "", window.location.hash || "#/"
    );
  }
  activeModal = name;
  showModalUI(name);
}

function closeModal(name) {
  if (activeModal !== name) return;
  activeModal = null;
  document.getElementById(MODAL_IDS[name]).hidden = true;
  if (history.state?.modal === name) {
    // Consome o passo do modal sem redesenhar a tela.
    suppressNextPop = true;
    setTimeout(() => { suppressNextPop = false; }, 800);
    history.back();
  }
}

/* ---------- Ajuda contextual "?" ---------- */
const HELP_CONTENT = {
  stats: {
    title: "Como funcionam as Estatísticas",
    items: [
      ["O que conta em cada período",
        "Quando você avança de 1 a 3 episódios de uma vez, esse tempo conta no dia em que você marcou. É assim que Hoje, Semana (segunda a domingo), Mês e Ano são calculados."],
      ["Marquei a temporada inteira e não contou no Hoje. Por quê?",
        "Porque o sistema registra quando você marca. Se você marcar 12 episódios de uma vez, não dá para saber em quais dias assistiu — então esse tempo entra como registro “em bloco” e, sem datas, aparece só no Total geral, como “sem data”."],
      ["Como fazer o bloco cair nos dias certos",
        "Na Minha lista (em “+ mais informações”) ou na página do anime, informe “Comecei em” e “Terminei em”. O tempo do bloco é dividido igualmente entre esses dias e passa a contar nos períodos certos."],
      ["Animes antigos, de antes desta função",
        "Eles entram no Total geral pelo progresso atual, como tempo “sem data registrada”. O ANIMSTAR nunca inventa datas para eles — mas você pode informar o início e o fim para distribuir."],
      ["O tempo é uma estimativa",
        "Episódios vistos × duração média de cada episódio, como no MyAnimeList. Anime sem duração informada pela fonte fica fora da soma, com aviso na tela."],
    ],
  },
  list: {
    title: "Como funciona a Minha lista",
    items: [
      ["Card limpo, edição escondida",
        "Toque em “+ mais informações” para mudar de pasta, episódio, nota, datas e remover. Toque de novo para recolher."],
      ["Episódio digitável",
        "Você pode escrever o número do episódio direto (ótimo para animes longos, tipo One Piece) e confirmar com Enter. Os botões − e + são atalhos de um em um. Ao lado aparece o total, quando a fonte informa."],
      ["Pastas e filtros",
        "Assistindo, Quero ver, Já assisti e Dropado. Os botões no topo filtram a lista por pasta. Marcar como “Já assisti” completa os episódios automaticamente."],
      ["Datas de início e fim",
        "Em “+ mais informações” dá para informar quando você começou e terminou cada anime. Isso ajuda as Estatísticas a colocarem o tempo nos períodos certos, principalmente quando você marca muitos episódios de uma vez."],
      ["Voltar do celular",
        "O botão voltar do aparelho volta para a tela anterior dentro do ANIMSTAR. Na página inicial, ele sai do site normalmente."],
    ],
  },
  detail: {
    title: "Como funciona a página do anime",
    items: [
      ["Informações do anime",
        "Lançamento, episódios, nota, criador, estúdio, gêneros e sinopse vêm da Kitsu. Dado que a fonte não tem aparece como “Não informado”."],
      ["Sinopse em português",
        "A Kitsu publica a sinopse em inglês, então o ANIMSTAR traduz automaticamente para português (serviço gratuito MyMemory) e guarda a tradução para as próximas pessoas não precisarem traduzir de novo. Toque em “Ver original (inglês)” para comparar. É tradução automática: nomes e termos podem variar um pouco. Se o limite gratuito do dia acabar, a sinopse aparece em inglês com um botão para tentar de novo depois."],
      ["Na minha lista",
        "Aqui você adiciona o anime e muda pasta, episódio (dá para digitar o número), nota e datas de início/fim — tudo sincronizado com a Minha lista."],
      ["Temporada anterior e próxima",
        "Se o anime tiver outras temporadas, os botões “Temporada anterior” e “Próxima temporada” levam direto para a página delas, sem precisar pesquisar. Cada temporada é um item próprio na sua lista. Filmes, OVAs e histórias paralelas aparecem em “Relacionados”."],
      ["Comentários e spoiler",
        "Quem está logado pode comentar. Se o comentário tiver spoiler, marque a caixinha: ele aparece borrado e só revela quando a pessoa toca nele."],
      ["Voltar",
        "O botão Voltar e o voltar do celular retornam para onde você estava, mantendo sua posição na tela anterior."],
    ],
  },
  profile: {
    title: "Como funciona o perfil",
    items: [
      ["Foto, nome e @",
        "Escolha uma foto (ela é recortada e comprimida no seu aparelho), um nome de exibição e um nome de usuário único. Depois toque em “Salvar alterações”."],
      ["Estatísticas",
        "O tempo assistido saiu do perfil e mora agora na tela de Estatísticas: Hoje, Semana, Mês, Ano e Total geral. Toque no botão azul para abrir."],
      ["Pessoas online",
        "O número de pessoas online conta todo mundo com o site aberto agora — logado ou visitante. Abas do mesmo navegador contam como uma pessoa só."],
    ],
  },
  season: {
    title: "Como funciona a temporada completa",
    items: [
      ["Todos os animes da temporada",
        "Esta tela mostra todos os formatos cadastrados na Kitsu para a temporada: TV, filme, OVA, ONA, especial e música. Use “Carregar mais animes” até o fim da lista."],
      ["Viajar entre temporadas",
        "Use as setas Anterior/Próxima ou escolha a estação e o ano (ex.: inverno 2025, primavera 2022) e toque em Ir."],
      ["Filtrar e ordenar",
        "Dá para filtrar por formato e ordenar por popularidade, nota, nome ou estreia. O endereço da tela guarda a temporada, então dá para compartilhar o link."],
    ],
  },
};

function updateHelpButton() {
  const fab = document.getElementById("help-fab");
  if (!fab) return;
  fab.hidden = !HELP_CONTENT[currentView];
}

function returnHelpFocus() {
  const fab = document.getElementById("help-fab");
  if (fab && !fab.hidden) fab.focus();
}

function openHelp() {
  const content = HELP_CONTENT[currentView];
  if (!content) return;
  document.getElementById("help-title").textContent = content.title;
  const box = document.getElementById("help-content");
  box.replaceChildren();
  content.items.forEach(([heading, text]) => {
    const block = document.createElement("div");
    const h = document.createElement("h3");
    h.textContent = heading;
    const p = document.createElement("p");
    p.textContent = text;
    block.append(h, p);
    box.appendChild(block);
  });
  openModal("help");
  setTimeout(() => document.getElementById("help-close").focus(), 50);
}

function closeHelp() {
  closeModal("help");
  returnHelpFocus();
}

function setupHelp() {
  document.getElementById("help-fab").addEventListener("click", openHelp);
  document.getElementById("help-close").addEventListener("click", closeHelp);
  document.getElementById("help-ok").addEventListener("click", closeHelp);
  document.getElementById("help-modal").addEventListener("click", (event) => {
    if (event.target.id === "help-modal") closeHelp();
  });
}


/* ============================================================
   v8 — Pessoas online (Supabase Realtime Presence)
   ============================================================
   WebSocket direto no protocolo Phoenix (sem biblioteca e sem
   tabela nova), conferido na documentação oficial do Supabase
   (Realtime Protocol) e testado ao vivo com a chave publishable
   em 17/12/2026: join em "realtime:animstar-online" com
   config.presence.key, track via evento "presence", respostas
   presence_state / presence_diff e heartbeat a cada 25s no
   tópico "phoenix".
   Conta todo mundo com o site aberto: logado pelo id da conta,
   visitante por um id temporário guardado no aparelho — abas
   do mesmo navegador usam a mesma chave e contam 1.
   Presença é efêmera: nada é gravado no banco. Se o tempo real
   falhar, o contador some sem quebrar nada. */

// PRESENCE_PURE_START
/* Aplica um presence_diff (joins/leaves) no estado, no nível
   das "metas": se uma aba fecha mas outra do mesmo navegador
   continua aberta, a chave continua contando. */
function applyPresenceDiff(state, diff) {
  const next = { ...state };
  Object.entries(diff?.joins || {}).forEach(([key, value]) => {
    const metas = [...(next[key]?.metas || [])];
    (value?.metas || []).forEach((meta) => {
      if (!metas.some((m) => m.phx_ref === meta.phx_ref)) metas.push(meta);
    });
    next[key] = { metas };
  });
  Object.entries(diff?.leaves || {}).forEach(([key, value]) => {
    if (!next[key]) return;
    const leftRefs = new Set((value?.metas || []).map((m) => m.phx_ref));
    const metas = (next[key].metas || []).filter((m) => !leftRefs.has(m.phx_ref));
    if (metas.length) next[key] = { metas };
    else delete next[key];
  });
  return next;
}
// PRESENCE_PURE_END

const PRESENCE_TOPIC = "realtime:animstar-online";
const VISITOR_KEY = "animstar.visitor.v1";
let presenceSocket = null;
let presenceState = {};
let presenceCount = null; // null = desconhecido (contador escondido)
let presenceRef = 0;
let presenceHeartbeat = null;
let presenceReconnectTimer = null;
let presenceBackoffMs = 1000;
let presenceWanted = false;
let presenceIdentity = null;
let presenceGeneration = 0;

function visitorId() {
  try {
    let id = localStorage.getItem(VISITOR_KEY);
    if (!id) {
      id = window.crypto?.randomUUID
        ? window.crypto.randomUUID()
        : `v-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(VISITOR_KEY, id);
    }
    return id;
  } catch {
    return "visitante-sem-storage";
  }
}

function presenceKey() {
  const user = currentUser();
  return user ? `user:${user.id}` : `visitor:${visitorId()}`;
}

function updateOnlineUI() {
  const text = presenceCount === null
    ? ""
    : presenceCount === 1
      ? "✦ 1 pessoa online agora"
      : `✦ ${presenceCount.toLocaleString("pt-BR")} pessoas online agora`;
  ["online-count", "perfil-online"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.hidden = presenceCount === null;
  });
}

function presenceSend(socket, message) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function schedulePresenceReconnect() {
  if (!presenceWanted) return;
  clearTimeout(presenceReconnectTimer);
  const delay = presenceBackoffMs + Math.random() * 500;
  presenceBackoffMs = Math.min(presenceBackoffMs * 2, 30000);
  presenceReconnectTimer = setTimeout(connectPresence, delay);
}

function closePresenceSocket() {
  presenceGeneration += 1;
  clearInterval(presenceHeartbeat);
  presenceHeartbeat = null;
  if (presenceSocket) {
    const socket = presenceSocket;
    presenceSocket = null;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    try { socket.close(); } catch { /* já fechado */ }
  }
}

async function connectPresence() {
  if (!presenceWanted) return;
  if (presenceSocket &&
      (presenceSocket.readyState === WebSocket.OPEN ||
       presenceSocket.readyState === WebSocket.CONNECTING) &&
      presenceIdentity === presenceKey()) {
    return;
  }
  closePresenceSocket();
  const generation = presenceGeneration;
  presenceIdentity = presenceKey();
  // Token vencido derruba o join: renova antes, se der.
  if (currentUser()) await ensureFreshSession().catch(() => false);
  if (generation !== presenceGeneration || !presenceWanted) return;

  const wsUrl =
    `${SUPABASE_CONFIG.url.replace(/^http/, "ws")}/realtime/v1/websocket` +
    `?apikey=${encodeURIComponent(SUPABASE_CONFIG.publishableKey)}&vsn=1.0.0`;
  let socket;
  try {
    socket = new WebSocket(wsUrl);
  } catch {
    schedulePresenceReconnect();
    return;
  }
  presenceSocket = socket;
  const joinRef = String(++presenceRef);

  socket.onopen = () => {
    if (generation !== presenceGeneration) return;
    presenceBackoffMs = 1000;
    presenceSend(socket, {
      topic: PRESENCE_TOPIC,
      event: "phx_join",
      payload: {
        config: {
          broadcast: { ack: false, self: false },
          presence: { key: presenceIdentity, enabled: true },
          postgres_changes: [],
        },
        access_token: session?.access_token || SUPABASE_CONFIG.publishableKey,
      },
      ref: joinRef,
      join_ref: joinRef,
    });
    clearInterval(presenceHeartbeat);
    presenceHeartbeat = setInterval(() => {
      presenceSend(socket, {
        topic: "phoenix",
        event: "heartbeat",
        payload: {},
        ref: String(++presenceRef),
      });
    }, 25000);
  };

  socket.onmessage = (event) => {
    if (generation !== presenceGeneration) return;
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.event === "phx_reply" && message.ref === joinRef) {
      if (message.payload?.status === "ok") {
        presenceSend(socket, {
          topic: PRESENCE_TOPIC,
          event: "presence",
          payload: {
            type: "presence",
            event: "track",
            payload: {
              online_at: new Date().toISOString(),
              logged: Boolean(currentUser()),
            },
          },
          ref: String(++presenceRef),
          join_ref: joinRef,
        });
      } else {
        // Join recusado (token, limite etc.): fecha e tenta
        // de novo com espera crescente, sem travar a página.
        try { socket.close(); } catch { /* idem */ }
      }
      return;
    }
    if (message.topic !== PRESENCE_TOPIC) return;
    if (message.event === "presence_state") {
      presenceState = message.payload || {};
      presenceCount = Object.keys(presenceState).length;
      updateOnlineUI();
    } else if (message.event === "presence_diff") {
      presenceState = applyPresenceDiff(presenceState, message.payload);
      presenceCount = Object.keys(presenceState).length;
      updateOnlineUI();
    } else if (message.event === "phx_error" || message.event === "phx_close") {
      try { socket.close(); } catch { /* idem */ }
    }
  };

  socket.onerror = () => {
    try { socket.close(); } catch { /* idem */ }
  };
  socket.onclose = () => {
    if (generation !== presenceGeneration) return;
    clearInterval(presenceHeartbeat);
    presenceHeartbeat = null;
    if (presenceSocket === socket) presenceSocket = null;
    presenceCount = null;
    updateOnlineUI();
    schedulePresenceReconnect();
  };
}

function startPresence() {
  presenceWanted = true;
  connectPresence();
}

/* Entrou/saiu da conta: reentra no canal com a nova identidade. */
function restartPresence() {
  presenceWanted = true;
  closePresenceSocket();
  presenceState = {};
  presenceCount = null;
  updateOnlineUI();
  clearTimeout(presenceReconnectTimer);
  // Uma respirada para o servidor derrubar a presença antiga
  // antes de a nova entrar (não contar a pessoa duas vezes).
  presenceReconnectTimer = setTimeout(connectPresence, 350);
}

function setupPresence() {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !presenceWanted) return;
    if (!presenceSocket || presenceSocket.readyState === WebSocket.CLOSED) {
      clearTimeout(presenceReconnectTimer);
      presenceBackoffMs = 1000;
      connectPresence();
    } else if (presenceSocket.readyState === WebSocket.OPEN) {
      presenceSend(presenceSocket, {
        topic: "phoenix",
        event: "heartbeat",
        payload: {},
        ref: String(++presenceRef),
      });
    }
  });
  window.addEventListener("beforeunload", () => {
    presenceWanted = false;
    closePresenceSocket();
  });
}


/* ============================================================
   v8 — Estatísticas e registro de atividade
   ============================================================
   Regras (também na ajuda "?" e no README):
   - Avanço de 1 a 3 episódios numa ação conta no dia em que
     foi marcado (registro "progress").
   - Salto de 4+ episódios de uma vez (inclui adicionar já como
     "Já assisti" ou completar) NÃO conta como hoje: vira
     registro "em bloco" (bulk). Com datas de início/fim da obra
     informadas, o tempo do bloco se distribui igualmente pelos
     dias entre início e fim (inclusive); sem datas, conta só
     no Total geral, como "sem data".
   - Corrigir episódio para baixo reduz primeiro os registros
     mais recentes daquele item.
   - Item antigo, sem registro de atividade: entra no Total
     geral pelo progresso atual × duração; a diferença aparece
     como tempo "sem data registrada". Nunca inventamos datas.
   - Semana = segunda a domingo.
   Os registros vivem na tabela watch_activity (SQL v3). Antes
   de rodar o SQL, tudo continua salvando e as Estatísticas
   mostram um aviso amigável com o Total geral da lista. */

// STATS_PURE_START
function localDateKey(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseDateKey(key) {
  const match = String(key || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (
    date.getFullYear() !== Number(match[1]) ||
    date.getMonth() !== Number(match[2]) - 1 ||
    date.getDate() !== Number(match[3])
  ) return null;
  return date;
}

function addDaysToKey(key, days) {
  const date = parseDateKey(key);
  if (!date) return null;
  date.setDate(date.getDate() + days);
  return localDateKey(date);
}

function diffDateKeys(startKey, endKey) {
  const start = parseDateKey(startKey);
  const end = parseDateKey(endKey);
  if (!start || !end) return null;
  return Math.round((end - start) / 86400000);
}

/* Períodos de hoje/semana/mês/ano como intervalos de datas
   locais inclusivos. Semana começa na segunda-feira. */
function periodRanges(now = new Date()) {
  const today = localDateKey(now);
  const mondayOffset = (now.getDay() + 6) % 7; // seg=0 ... dom=6
  const weekStart = addDaysToKey(today, -mondayOffset);
  const monthStart = localDateKey(new Date(now.getFullYear(), now.getMonth(), 1));
  const monthEnd = localDateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  return {
    today: { start: today, end: today },
    week: { start: weekStart, end: addDaysToKey(weekStart, 6) },
    month: { start: monthStart, end: monthEnd },
    year: { start: `${now.getFullYear()}-01-01`, end: `${now.getFullYear()}-12-31` },
  };
}

function classifyEpisodeDelta(delta) {
  if (!delta) return null;
  if (delta < 0) return "down";
  return delta <= 3 ? "progress" : "bulk";
}

/* Distribui os minutos de um bloco igualmente pelos dias
   entre início e fim (inclusive). Sem datas válidas, tudo
   vira "sem data" (undated). */
function distributeBulkMinutes(minutes, startKey, endKey) {
  const total = Number(minutes) || 0;
  const days = diffDateKeys(startKey, endKey);
  if (days === null || days < 0) return { byDate: {}, undated: total };
  const perDay = total / (days + 1);
  const byDate = {};
  for (let i = 0; i <= days; i += 1) {
    byDate[addDaysToKey(startKey, i)] = perDay;
  }
  return { byDate, undated: 0 };
}

/* Calcula as estatísticas a partir de itens normalizados
   { key, watched, durationMinutes, status, rating } e
   registros { key, episodes_delta, minutes, kind,
   activity_date, period_start, period_end }. */
function computeWatchStats(items, activities, now = new Date()) {
  const ranges = periodRanges(now);
  const byDate = {};
  let undated = 0;
  let total = 0;
  let unknownDurationItems = 0;
  let totalEpisodes = 0;
  let ratedCount = 0;
  let ratingSum = 0;
  const byStatus = {};

  const activitiesByKey = new Map();
  (activities || []).forEach((row) => {
    if (!activitiesByKey.has(row.key)) activitiesByKey.set(row.key, []);
    activitiesByKey.get(row.key).push(row);
  });

  (items || []).forEach((item) => {
    byStatus[item.status] = (byStatus[item.status] || 0) + 1;
    totalEpisodes += item.watched || 0;
    if (item.rating !== null && item.rating !== undefined) {
      ratedCount += 1;
      ratingSum += Number(item.rating);
    }
    const rows = activitiesByKey.get(item.key) || [];
    const rowMinutes = (row) => {
      if (row.minutes !== null && row.minutes !== undefined) return Number(row.minutes) || 0;
      return item.durationMinutes ? (row.episodes_delta || 0) * item.durationMinutes : 0;
    };
    const activityMinutes = rows.reduce((sum, row) => sum + rowMinutes(row), 0);
    const itemTotal = item.durationMinutes
      ? (item.watched || 0) * item.durationMinutes
      : null;
    if (itemTotal === null && (item.watched || 0) > 0) unknownDurationItems += 1;

    // Total geral: progresso atual × duração. Se a duração é
    // desconhecida mas há registros com minutos, eles contam.
    const contribution = itemTotal === null ? activityMinutes : itemTotal;
    total += contribution;

    // Se os registros somam mais que o progresso atual (ex.:
    // duração média mudou), escala proporcionalmente para os
    // períodos nunca passarem do total.
    const scale = activityMinutes > 0 && contribution < activityMinutes
      ? contribution / activityMinutes
      : 1;
    let datedOrUndatedFromRows = 0;
    rows.forEach((row) => {
      const minutes = rowMinutes(row) * scale;
      datedOrUndatedFromRows += minutes;
      if (row.kind === "bulk") {
        const spread = distributeBulkMinutes(minutes, row.period_start, row.period_end);
        Object.entries(spread.byDate).forEach(([date, value]) => {
          byDate[date] = (byDate[date] || 0) + value;
        });
        undated += spread.undated;
      } else if (row.activity_date) {
        byDate[row.activity_date] = (byDate[row.activity_date] || 0) + minutes;
      } else {
        undated += minutes;
      }
    });
    // Diferença sem registro (item antigo): só Total, sem data.
    undated += Math.max(0, contribution - datedOrUndatedFromRows);
  });

  const sumRange = ({ start, end }) => Object.entries(byDate)
    .filter(([date]) => date >= start && date <= end)
    .reduce((sum, [, value]) => sum + value, 0);

  return {
    today: Math.max(0, sumRange(ranges.today)),
    week: Math.max(0, sumRange(ranges.week)),
    month: Math.max(0, sumRange(ranges.month)),
    year: Math.max(0, sumRange(ranges.year)),
    total,
    undated,
    unknownDurationItems,
    totalEpisodes,
    ratedCount,
    averageRating: ratedCount ? ratingSum / ratedCount : null,
    byStatus,
    ranges,
  };
}
// STATS_PURE_END

/* ---------- Registro de atividade (watch_activity) ---------- */
async function fetchActivities(force = false) {
  if (myActivities && !force) return myActivities;
  if (activityTableAvailable === false) return null;
  try {
    const rows = await restFetch(
      "/rest/v1/watch_activity?select=*&order=created_at.desc&limit=10000"
    );
    myActivities = Array.isArray(rows) ? rows : [];
    activityTableAvailable = true;
    return myActivities;
  } catch (error) {
    if (isMissingTableError(error)) {
      activityTableAvailable = false;
      return null;
    }
    if (myActivities) return myActivities;
    throw error;
  }
}

async function fetchItemActivities(item) {
  if (myActivities) {
    return myActivities.filter((row) => row.list_item_id === item.id);
  }
  if (activityTableAvailable === false) return null;
  try {
    const rows = await restFetch(
      `/rest/v1/watch_activity?select=*&list_item_id=eq.${item.id}&order=created_at.desc`
    );
    activityTableAvailable = true;
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    if (isMissingTableError(error)) activityTableAvailable = false;
    return null;
  }
}

function activityPayload(item, episodes, kind) {
  const duration = itemDurationMinutes(item);
  const hasDates = Boolean(item.started_at && item.finished_at);
  return {
    user_id: currentUser().id,
    list_item_id: item.id,
    media_type: item.media_type,
    source: item.source,
    external_id: String(item.external_id),
    title_snapshot: item.title_snapshot,
    episodes_delta: episodes,
    minutes: duration ? episodes * duration : null,
    kind,
    activity_date: localDateKey(new Date()),
    period_start: kind === "bulk" && hasDates ? item.started_at : null,
    period_end: kind === "bulk" && hasDates ? item.finished_at : null,
  };
}

/* Registra um avanço (ou correção) de episódios. Best-effort:
   nunca quebra o salvamento do item. */
async function recordEpisodeDelta(item, delta) {
  if (!currentUser() || !item?.id || !delta) return;
  if (activityTableAvailable === false) {
    maybeBulkToast(item, delta);
    return;
  }
  if (delta < 0) {
    await reduceActivity(item, -delta).catch(() => {});
    return;
  }
  await ensureItemDurations([item]).catch(() => {});
  const kind = classifyEpisodeDelta(delta);
  try {
    const rows = await restFetch("/rest/v1/watch_activity", {
      method: "POST",
      body: activityPayload(item, delta, kind),
      prefer: "return=representation",
    });
    activityTableAvailable = true;
    if (myActivities && Array.isArray(rows) && rows[0]) myActivities.unshift(rows[0]);
  } catch (error) {
    if (isMissingTableError(error)) activityTableAvailable = false;
    else console.warn("ANIMSTAR: não registrei a atividade", error);
  }
  maybeBulkToast(item, delta);
}

/* Salto grande: avisa e já deixa as datas à mão. */
function maybeBulkToast(item, delta) {
  if (classifyEpisodeDelta(delta) !== "bulk") return;
  const key = itemKey(item.media_type, item.source, item.external_id);
  expandedItems.add(key);
  if (currentView === "list") renderMyList();
  if (detailState) renderDetailListArea();
  if (item.started_at && item.finished_at) {
    showToast(
      `✦ ${delta} episódios registrados em bloco, distribuídos entre as datas que você informou. Veja em Estatísticas.`
    );
  } else {
    showToast(
      `✦ Você marcou ${delta} episódios de uma vez. Isso não conta como “hoje” nas Estatísticas — informe “Comecei em” e “Terminei em” em “+ mais informações” para distribuir o tempo.`
    );
  }
}

/* Correção para baixo: reduz os registros mais recentes. */
async function reduceActivity(item, episodesToReduce) {
  const rows = await fetchItemActivities(item);
  if (!rows) return;
  let remaining = episodesToReduce;
  for (const row of rows) {
    if (remaining <= 0) break;
    if (row.episodes_delta <= remaining) {
      remaining -= row.episodes_delta;
      await restFetch(`/rest/v1/watch_activity?id=eq.${row.id}`, { method: "DELETE" });
      if (myActivities) myActivities = myActivities.filter((r) => r.id !== row.id);
    } else {
      const nextEpisodes = row.episodes_delta - remaining;
      const patch = { episodes_delta: nextEpisodes };
      if (row.minutes !== null && row.minutes !== undefined) {
        patch.minutes = Number(row.minutes) * (nextEpisodes / row.episodes_delta);
      }
      remaining = 0;
      await restFetch(`/rest/v1/watch_activity?id=eq.${row.id}`, {
        method: "PATCH",
        body: patch,
      });
      Object.assign(row, patch);
    }
  }
}

/* Datas da obra mudaram: aplica aos registros em bloco.
   Item antigo sem bloco, mas com progresso e datas novas:
   cria o bloco do que faltava (datas informadas pela pessoa,
   nunca inventadas). */
async function syncBulkDates(item) {
  if (!currentUser() || !item?.id || activityTableAvailable === false) return;
  const rows = await fetchItemActivities(item);
  if (!rows) return;
  const hasDates = Boolean(item.started_at && item.finished_at);
  const bulkRows = rows.filter((row) => row.kind === "bulk");
  for (const row of bulkRows) {
    const periodStart = hasDates ? item.started_at : null;
    const periodEnd = hasDates ? item.finished_at : null;
    if (row.period_start === periodStart && row.period_end === periodEnd) continue;
    await restFetch(`/rest/v1/watch_activity?id=eq.${row.id}`, {
      method: "PATCH",
      body: { period_start: periodStart, period_end: periodEnd },
    });
    row.period_start = periodStart;
    row.period_end = periodEnd;
  }
  if (hasDates && !bulkRows.length) {
    const recorded = rows.reduce((sum, row) => sum + (row.episodes_delta || 0), 0);
    const remainder = episodesWatched(item) - recorded;
    if (remainder > 0) {
      await ensureItemDurations([item]).catch(() => {});
      const created = await restFetch("/rest/v1/watch_activity", {
        method: "POST",
        body: activityPayload(item, remainder, "bulk"),
        prefer: "return=representation",
      });
      if (myActivities && Array.isArray(created) && created[0]) {
        myActivities.unshift(created[0]);
      }
    }
  }
}

/* ---------- Tela de Estatísticas ---------- */
function openStats() {
  if (!currentUser()) {
    pendingOpenStats = true;
    openAuthModal("login", "Entre ou crie sua conta grátis para ver suas estatísticas.");
    return;
  }
  navigateTo({ name: "stats" });
}

function showStatsView({ scroll = true } = {}) {
  hideAllViews();
  currentView = "stats";
  detailState = null;
  const section = document.getElementById("estatisticas");
  section.hidden = false;
  updateHelpButton();
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
  renderStats();
}

function setupStats() {
  document.getElementById("estatisticas-voltar")
    .addEventListener("click", () => goBackOrHome());
}

function formatDateKeyShort(key) {
  const date = parseDateKey(key);
  if (!date) return key;
  return new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short" }).format(date);
}

let statsToken = 0;
async function renderStats() {
  const content = document.getElementById("estatisticas-conteudo");
  const state = document.getElementById("estatisticas-state");
  if (!content || !currentUser()) return;
  const token = ++statsToken;
  if (!myItemsLoaded) {
    content.replaceChildren();
    setLoading(state, MEDIA_TYPES.anime);
  }
  try {
    if (!myItemsLoaded) await loadMyItems();
  } catch {
    if (token !== statsToken || currentView !== "stats") return;
    state.replaceChildren();
    setError(state, () => renderStats(), MEDIA_TYPES.anime);
    return;
  }
  const all = [...myItems.values()];
  await ensureItemDurations(all).catch(() => {});
  let activities = [];
  let tableMissing = false;
  let activityError = false;
  try {
    const rows = await fetchActivities(true);
    if (rows === null) tableMissing = true;
    else activities = rows;
  } catch {
    activityError = true;
  }
  if (token !== statsToken || currentView !== "stats") return;
  state.replaceChildren();

  const stats = computeWatchStats(
    all.map((item) => ({
      key: item.id,
      watched: episodesWatched(item),
      durationMinutes: itemDurationMinutes(item),
      status: item.status,
      rating: item.rating,
    })),
    activities.map((row) => ({
      key: row.list_item_id,
      episodes_delta: row.episodes_delta,
      minutes: row.minutes,
      kind: row.kind,
      activity_date: row.activity_date,
      period_start: row.period_start,
      period_end: row.period_end,
    })),
    new Date()
  );

  content.replaceChildren();
  const now = new Date();
  const monthName = new Intl.DateTimeFormat("pt-BR", { month: "long" }).format(now);
  const periodValue = (minutes) => (tableMissing ? "—" : formatWatchTime(minutes));
  const cards = [
    ["Hoje", periodValue(stats.today), formatDateKeyShort(stats.ranges.today.start)],
    ["Semana", periodValue(stats.week),
      `segunda a domingo · ${formatDateKeyShort(stats.ranges.week.start)} a ${formatDateKeyShort(stats.ranges.week.end)}`],
    ["Mês", periodValue(stats.month), `${monthName} de ${now.getFullYear()}`],
    ["Ano", periodValue(stats.year), String(now.getFullYear())],
    ["Total geral", formatWatchTime(stats.total),
      `${stats.totalEpisodes.toLocaleString("pt-BR")} ${stats.totalEpisodes === 1 ? "episódio visto" : "episódios vistos"}`],
  ];
  const cardsBox = document.createElement("div");
  cardsBox.className = "stats-cards";
  cards.forEach(([label, value, hint], index) => {
    const card = document.createElement("div");
    card.className = `stats-card${index === cards.length - 1 ? " stats-card--total" : ""}`;
    const labelEl = document.createElement("p");
    labelEl.className = "stats-card__label";
    labelEl.textContent = label;
    const valueEl = document.createElement("p");
    valueEl.className = "stats-card__value";
    valueEl.textContent = value;
    const hintEl = document.createElement("p");
    hintEl.className = "stats-card__hint";
    hintEl.textContent = hint;
    card.append(labelEl, valueEl, hintEl);
    cardsBox.appendChild(card);
  });
  content.appendChild(cardsBox);

  const notes = [];
  if (tableMissing) {
    notes.push(
      "✦ Quase lá! As estatísticas por período estão prontas no site, mas falta rodar a atualização do banco (arquivo supabase-schema-v3.sql) no Supabase. Enquanto isso, o Total geral já aparece calculado da sua lista."
    );
  } else if (activityError) {
    notes.push(
      "Não consegui carregar o registro de atividade agora (internet?). O Total geral abaixo veio da sua lista; tente abrir as Estatísticas de novo em instantes."
    );
  } else if (stats.undated >= 0.5) {
    notes.push(
      `Sem data registrada: ${formatWatchTime(stats.undated)} — esse tempo entra só no Total geral. ` +
      "Para distribuir, informe “Comecei em” e “Terminei em” no anime (em “+ mais informações”). Toque no “?” para entender."
    );
  }
  if (stats.unknownDurationItems > 0) {
    notes.push(
      `${stats.unknownDurationItems} ${stats.unknownDurationItems === 1 ? "anime ficou" : "animes ficaram"} fora da soma de tempo porque a fonte não informa a duração do episódio.`
    );
  }
  if (!all.length) {
    notes.push("Sua lista ainda está vazia — adicione um anime e marque episódios para as estatísticas ganharem vida. ✦");
  }
  notes.forEach((text) => {
    const note = document.createElement("p");
    note.className = "stats-note";
    note.textContent = text;
    content.appendChild(note);
  });

  // Extras: animes por pasta, episódios e nota média.
  const extras = document.createElement("div");
  extras.className = "stats-extras";
  const byStatusBox = document.createElement("div");
  byStatusBox.className = "stats-box";
  const byStatusTitle = document.createElement("h3");
  byStatusTitle.className = "stats-box__title";
  byStatusTitle.textContent = "Animes por pasta";
  byStatusBox.appendChild(byStatusTitle);
  Object.entries(STATUS_LABELS).forEach(([status, label]) => {
    const line = document.createElement("p");
    line.className = "stats-box__line";
    const strong = document.createElement("strong");
    strong.textContent = String(stats.byStatus[status] || 0);
    line.append(`${label}: `, strong);
    byStatusBox.appendChild(line);
  });
  const summaryBox = document.createElement("div");
  summaryBox.className = "stats-box";
  const summaryTitle = document.createElement("h3");
  summaryTitle.className = "stats-box__title";
  summaryTitle.textContent = "Resumo da constelação";
  summaryBox.appendChild(summaryTitle);
  const summaryLines = [
    ["Animes na lista", String(all.length)],
    ["Episódios vistos", stats.totalEpisodes.toLocaleString("pt-BR")],
    ["Nota média", stats.averageRating === null
      ? "sem notas ainda"
      : `★ ${stats.averageRating.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} (${stats.ratedCount} ${stats.ratedCount === 1 ? "anime avaliado" : "animes avaliados"})`],
  ];
  summaryLines.forEach(([label, value]) => {
    const line = document.createElement("p");
    line.className = "stats-box__line";
    const strong = document.createElement("strong");
    strong.textContent = value;
    line.append(`${label}: `, strong);
    summaryBox.appendChild(line);
  });
  extras.append(byStatusBox, summaryBox);
  content.appendChild(extras);

  // Tempo por anime (o bloco que morava no perfil).
  const watchBox = document.createElement("div");
  watchBox.className = "watch-time stats-watch";
  content.appendChild(watchBox);
  renderWatchTime(watchBox);
  applyPendingScroll();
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
  setupStats();
  setupHelp();
  setupPresence();
  setupRouter();

  // Pular para o conteúdo sem mexer no endereço (rota).
  document.getElementById("skip-link").addEventListener("click", (event) => {
    event.preventDefault();
    document.getElementById("conteudo").focus();
  });

  // Sessão: captura o retorno do e-mail ANTES de ler a rota
  // (#access_token não é uma tela), depois a sessão salva.
  captureSessionFromHash();
  if (!session) session = loadStoredSession();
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

  // Primeira tela conforme o endereço (link direto funciona:
  // detalhes, temporada, busca, lista, perfil, estatísticas).
  initRoute();

  // Se a restauração da sessão demorar, o contador online
  // começa como visitante e troca de identidade depois.
  setTimeout(() => startPresence(), 4000);

  // Restaura a sessão salva (se houver) e carrega a lista do usuário.
  restoreSession().catch((error) =>
    console.error("ANIMSTAR: falha ao restaurar sessão", error)
  );
}

document.addEventListener("DOMContentLoaded", init);
