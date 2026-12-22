"use strict";

/* ANIMSTAR — site estático, sem build.
   Animes: dados reais da API pública da Kitsu (sem chave).
   Séries e filmes: TMDB (The Movie Database), em pt-BR, com a
   chave do plano Free Developer do Sizau (uso pessoal e
   não-comercial; atribuição no rodapé, como os termos pedem).
   Contas e listas pessoais: Supabase (Auth + banco com RLS),
   chamado direto por fetch (REST/Auth), sem biblioteca externa —
   assim funciona igual no site publicado e na prévia de arquivo
   único, sem depender de CDN. Veja MEDIA_TYPES abaixo. */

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

/* TMDB (séries e filmes). A chave é do plano Free Developer
   (grátis para uso pessoal/não-comercial) e fica no código do
   site, como a chave publishable do Supabase: ela só lê o
   catálogo público. Se um dia o ANIMSTAR gerar receita, o uso
   vira comercial e exige licença da TMDB. */
const TMDB_CONFIG = {
  apiKey: "5857d7d5d91116cd8aa24042e06351ee",
  api: "https://api.themoviedb.org/3",
  image: "https://image.tmdb.org/t/p",
  language: "pt-BR",
};

/* MyAnimeList (v27, itens 96/97/102): nota dos animes e
   dia/horário de exibição vêm da API OFICIAL do MAL, com o
   Client ID público do Sizau (chave pública de cliente,
   feita para ficar no código, como a publishable do
   Supabase — NUNCA o Client Secret).
   ATENÇÃO (conferido ao vivo em 19/12/2026): a API do MAL
   responde 200 com o Client ID, mas NÃO manda cabeçalho
   CORS e o preflight responde 405 — ou seja, o navegador
   bloqueia a chamada direta. Por isso a chamada passa pela
   ponte gratuita no Supabase (Edge Function "mal-anime",
   arquivo supabase-edge-mal-anime.ts): ela busca no MAL
   fora do navegador e devolve só nota/horário, com CORS.
   Sem a ponte publicada, degrada honestamente: nota da
   Kitsu indicada como Kitsu e calendário sem dia/horário
   de anime. Nada de Jikan (raspagem) nem AniList (termos
   proíbem tracker concorrente). */
const MAL_CONFIG = {
  clientId: "81fbac33ed5b8080e30fa2bd2b7d8362",
  api: "https://api.myanimelist.net/v2",
  proxy: `${SUPABASE_CONFIG.url}/functions/v1/mal-anime`,
};

/* Status da lista pessoal (iguais aos do banco de dados). */
/* Versão do site: fonte única p/ o rodapé discreto.
   Ao subir versão nova, trocar aqui + ?v= no index.html +
   CACHE_NAME no sw.js (tudo com o nome que o Sizau der). */
const ANIMSTAR_VERSION = "3.8";
function renderFooterVersion() {
  const el = document.getElementById("footer-version");
  if (el) el.textContent = `ANIMSTAR ${ANIMSTAR_VERSION}`;
}

const STATUS_LABELS = {
  watching: "Assistindo",
  want: "Quero ver",
  completed: "Já assisti",
  dropped: "Dropado",
};


/* ============================================================
   3.4 item 151 — Título original ou traduzido (Configurações).
   Preferência guardada no aparelho. Padrão = traduzido, que é
   o comportamento de sempre (anime: título em inglês da Kitsu
   ou o canônico; série/filme: nome em pt-BR da TMDB). No modo
   original: anime usa o romaji (en_jp, ex.: Shingeki no
   Kyojin) e série/filme o título original da TMDB. As duas
   variantes ficam num cache do aparelho para a Minha lista
   (que guarda só um título no banco) também respeitar.
   ============================================================ */
const TITLE_MODE_KEY = "animstar.titleMode.v1";
const TITLE_VARIANTS_KEY = "animstar.titleVariants.v1";
function titleMode() {
  try {
    return localStorage.getItem(TITLE_MODE_KEY) === "original"
      ? "original" : "translated";
  } catch { return "translated"; }
}
function setTitleMode(mode) {
  try {
    localStorage.setItem(TITLE_MODE_KEY,
      mode === "original" ? "original" : "translated");
  } catch { /* preferência só nesta visita */ }
}
// TITLE_PURE_START
function pickDisplayTitle(variants, mode) {
  if (!variants) return null;
  const original = variants.original || null;
  const translated = variants.translated || null;
  return mode === "original"
    ? (original || translated)
    : (translated || original);
}
// TITLE_PURE_END
function loadTitleVariants() {
  try {
    return JSON.parse(localStorage.getItem(TITLE_VARIANTS_KEY) || "{}") || {};
  } catch { return {}; }
}
function rememberTitleVariants(source, externalId, variants) {
  if (!variants?.original && !variants?.translated) return;
  try {
    const all = loadTitleVariants();
    const key = `${source}:${externalId}`;
    const before = all[key];
    if (before?.original === variants.original
        && before?.translated === variants.translated) return;
    all[key] = {
      original: variants.original || before?.original || null,
      translated: variants.translated || before?.translated || null,
      year: variants.year || before?.year || null,
      at: Date.now(),
    };
    const entries = Object.entries(all)
      .sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, 600);
    localStorage.setItem(TITLE_VARIANTS_KEY,
      JSON.stringify(Object.fromEntries(entries)));
  } catch { /* cache de títulos é enfeite */ }
}
function titleVariantsFor(source, externalId) {
  return loadTitleVariants()[`${source}:${externalId}`] || null;
}
function displayTitleForItem(item) {
  const variants = titleVariantsFor(item.source, item.external_id);
  return pickDisplayTitle(variants, titleMode()) || item.title_snapshot;
}

/* ============================================================
   Ordem alfabética da lista (3.6, item 163): A–Z pelo título
   exibido (respeita original/traduzido), sem acento/caixa
   atrapalhando e com números naturais. Temporadas da mesma
   obra ficam lado a lado, em ordem: a chave principal é a
   franquia (título sem sufixo de temporada/parte e sem o
   subtítulo depois de ":" ou " - "), e o desempate é o
   número da temporada (do título ou da etiqueta já conhecida
   da cadeia), depois a parte, depois o título inteiro.
   ============================================================ */
// LIST_SORT_PURE_START
const LIST_SORT_COLLATOR = typeof Intl !== "undefined"
  ? new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" })
  : null;
function normalizeSortTitle(title) {
  return String(title || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/\s+/g, " ").trim();
}
const ROMAN_SEASONS = { ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
function listSortInfo(title, seasonHint = null) {
  let text = normalizeSortTitle(title);
  let season = null;
  let part = null;
  const partMatch = /\b(?:part|parte|cour)\s+(\d{1,2})\b/.exec(text)
    || /\b(\d{1,2})(?:st|nd|rd|th)\s+cour\b/.exec(text)
    || /\bfinal chapters?\s+(\d{1,2})\b/.exec(text);
  if (partMatch) {
    part = Number(partMatch[1]);
    text = text.replace(partMatch[0], " ");
  }
  const seasonMatch = /\b(\d{1,2})(?:st|nd|rd|th)\s+(?:season|attack)\b/.exec(text)
    || /\bseason\s+(\d{1,2})\b/.exec(text)
    || /\b(\d{1,2})[ªa]\s+temporada\b/.exec(text)
    || /\btemporada\s+(\d{1,2})\b/.exec(text);
  if (seasonMatch) {
    season = Number(seasonMatch[1]);
    text = text.replace(seasonMatch[0], " ");
  }
  if (season === null) {
    const jp = /\b(ni|san|yon|go|roku)\s+no\s+shou\b/.exec(text);
    if (jp) season = { ni: 2, san: 3, yon: 4, go: 5, roku: 6 }[jp[1]];
  }
  const isFinal = /\bfinal\s+(?:season|chapters?)\b/.test(text)
    || /\btemporada\s+final\b/.test(text);
  if (season === null && isFinal) season = 90;
  text = text.replace(/[\s:–—-]+$/g, "").replace(/\s+/g, " ").trim();
  if (season === null) {
    const roman = /\s(ii|iii|iv|v|vi|vii|viii|ix|x)$/.exec(text);
    if (roman && /[a-z]/.test(text.slice(0, roman.index))) {
      season = ROMAN_SEASONS[roman[1]];
      text = text.slice(0, roman.index).trim();
    }
  }
  if (season === null) {
    const trailing = /\s(\d{1,2})$/.exec(text);
    if (trailing && Number(trailing[1]) >= 1
        && /[a-z]/.test(text.slice(0, trailing.index))) {
      season = Number(trailing[1]);
      text = text.slice(0, trailing.index).trim();
    }
  }
  let franchise = text.replace(/[\s:–—-]+$/g, "").trim();
  const cut = franchise.search(/:|\s[-–—]\s/);
  let hasSubtitle = false;
  if (cut > 0) {
    const head = franchise.slice(0, cut).trim();
    if (head.includes(" ") || head.length >= 5) {
      franchise = head;
      hasSubtitle = true;
    }
  }
  const hintSeason = Number(seasonHint?.season) || null;
  const hintPart = Number(seasonHint?.part) || null;
  const rawDate = String(seasonHint?.date || "");
  const date = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10)
    : Number(seasonHint?.year) > 0 ? `${Number(seasonHint.year)}-01-01` : null;
  return {
    franchise: franchise || text,
    season: hintSeason || season || 1,
    seasonKnown: Boolean(hintSeason || season),
    part: hintPart || part || 1,
    date,
    hasSubtitle,
    full: normalizeSortTitle(title),
  };
}
function compareListSortInfo(a, b) {
  const cmp = (x, y) => LIST_SORT_COLLATOR
    ? LIST_SORT_COLLATOR.compare(x, y)
    : String(x).localeCompare(String(y), "pt-BR", { numeric: true });
  const franchise = cmp(a.franchise, b.franchise);
  if (franchise) return franchise;
  // Item 166: número de temporada conhecido manda; sem ele,
  // a data de lançamento põe subtítulos/arcos em ordem real.
  if (a.seasonKnown && b.seasonKnown && a.season !== b.season) {
    return a.season - b.season;
  }
  if (a.date && b.date && a.date !== b.date) {
    return a.date.localeCompare(b.date);
  }
  return a.season - b.season
    || a.part - b.part
    || cmp(a.full, b.full);
}
function sortListItemsAlphabetical(items, titleOf, hintOf = null) {
  return [...items]
    .map((item, index) => ({
      item, index,
      info: listSortInfo(titleOf(item), hintOf ? hintOf(item) : null),
    }))
    .sort((a, b) => compareListSortInfo(a.info, b.info) || a.index - b.index)
    .map(({ item }) => item);
}
// LIST_SORT_PURE_END
/* Temporada já conhecida da etiqueta do card (cadeia da
   Kitsu), sem buscar rede: só o que já está na memória/cache. */
function knownSeasonHintForItem(item, labelCache) {
  if (item.media_type !== "anime") return null;
  const id = String(item.external_id);
  const label = seasonLabelMemory.get(id) || labelCache?.[id]?.label || null;
  const match = label && /(\d{1,2})ª temporada(?: · parte (\d{1,2}))?/.exec(label);
  return match
    ? { season: Number(match[1]), part: match[2] ? Number(match[2]) : null }
    : null;
}

const RELEASE_DATE_CACHE_KEY = "animstar.releaseDates.v1";
let releaseDateCacheMemory = null;
function loadReleaseDateCache() {
  if (releaseDateCacheMemory) return releaseDateCacheMemory;
  try {
    releaseDateCacheMemory =
      JSON.parse(localStorage.getItem(RELEASE_DATE_CACHE_KEY) || "{}") || {};
  } catch { releaseDateCacheMemory = {}; }
  return releaseDateCacheMemory;
}
function saveReleaseDateCache(cache) {
  releaseDateCacheMemory = cache;
  try {
    const entries = Object.entries(cache)
      .sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, 800);
    localStorage.setItem(RELEASE_DATE_CACHE_KEY,
      JSON.stringify(Object.fromEntries(entries)));
  } catch { /* cache só nesta visita */ }
}
function knownSortHintForItem(item, labelCache = null) {
  const seasonHint = knownSeasonHintForItem(item, labelCache);
  const cached = loadReleaseDateCache()[`${item.source}:${item.external_id}`];
  const variantYear = titleVariantsFor(item.source, item.external_id)?.year;
  return {
    ...(seasonHint || {}),
    date: cached?.date || null,
    year: cached?.date ? Number(cached.date.slice(0, 4)) : variantYear || null,
  };
}
let releaseDateEnrichToken = 0;
async function enrichListReleaseDates(items) {
  const groups = new Map();
  items.forEach((item) => {
    const info = listSortInfo(displayTitleForItem(item),
      knownSortHintForItem(item));
    const key = `${item.media_type}:${info.franchise}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ item, info });
  });
  const cache = loadReleaseDateCache();
  let wanted = [];
  groups.forEach((group) => {
    if (group.length < 2) return;
    group.forEach(({ item, info }) => {
      const key = `${item.source}:${item.external_id}`;
      const fresh = cache[key]
        && Date.now() - (cache[key].at || 0) < 30 * 24 * 60 * 60 * 1000;
      if (!fresh && (!info.date || !info.seasonKnown)) wanted.push(item);
    });
  });
  // 173: teto por abertura — o resto entra nas próximas
  // visitas (cache guarda o que já resolveu), sem tempestade
  // de requisições ao abrir a lista.
  wanted = wanted.slice(0, 24);
  if (!wanted.length) return false;
  const token = ++releaseDateEnrichToken;
  let changed = false;
  const animeIds = wanted.filter((i) => i.media_type === "anime")
    .map((i) => String(i.external_id));
  for (let i = 0; i < animeIds.length; i += 20) {
    const ids = animeIds.slice(i, i + 20);
    try {
      const response = await fetch(
        `${KITSU_API}?filter[id]=${ids.join(",")}&page[limit]=20`
        + "&fields[anime]=startDate,canonicalTitle,titles,subtype,episodeCount",
        { headers: { Accept: "application/vnd.api+json" } });
      if (!response.ok) continue;
      const json = await response.json();
      (json.data || []).forEach((row) => {
        const date = row.attributes?.startDate || null;
        cache[`kitsu:${row.id}`] = { at: Date.now(), date };
        if (date) changed = true;
      });
    } catch { /* ordem atual fica; tenta de novo outro dia */ }
  }
  const tmdbItems = wanted.filter((i) => i.media_type !== "anime");
  let cursor = 0;
  async function worker() {
    while (cursor < tmdbItems.length) {
      const item = tmdbItems[cursor++];
      try {
        const path = item.media_type === "movie" ? "movie" : "tv";
        const data = await tmdbFetch(`${path}/${encodeURIComponent(item.external_id)}`);
        const date = data.release_date || data.first_air_date || null;
        cache[`${item.source}:${item.external_id}`] = { at: Date.now(), date };
        if (date) changed = true;
      } catch { /* idem */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, tmdbItems.length) }, worker));
  // Cadeia de temporadas (Kitsu) para animes com subtítulo:
  // resolve em segundo plano, sem travar a lista.
  const labelCache = loadSeasonLabelCache();
  const labelJobs = wanted.filter((i) => i.media_type === "anime"
      && !knownSeasonHintForItem(i, labelCache)).slice(0, 8);
  if (labelJobs.length) {
    // 173: acumula todas as etiquetas e re-renderiza UMA vez.
    let pending = labelJobs.length;
    let anyLabel = false;
    labelJobs.forEach((item) => {
      seasonLabelQueue.push(async () => {
        const before = seasonLabelMemory.get(String(item.external_id));
        const label = await resolveAnimeSeasonLabel(snapshotFromListItem(item));
        if (label && label !== before) anyLabel = true;
        pending -= 1;
        if (!pending && anyLabel) {
          listSortVersion += 1;
          if (currentView === "list") renderMyList();
        }
      });
    });
    pumpSeasonLabelQueue();
  }
  saveReleaseDateCache(cache);
  return changed && token === releaseDateEnrichToken;
}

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
    statuses: ["watching", "want", "completed", "dropped"],
    eyebrow: "Sua constelação de animes",
    subtitle: "Descubra as novidades de cada temporada, acompanhe os próximos lançamentos e monte sua lista entre as estrelas.",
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
          gridId: "populares-grid",
          stateId: "populares-state",
          params: { sort: "-userCount", "page[limit]": String(PAGE_LIMIT) },
          emptyMessage: "Nenhum anime popular por enquanto.",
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
    source: "tmdb",
    synopsisLanguage: "pt-BR", // TMDB já entrega sinopse em português: sem tradução
    available: true,
    progress: { kind: "season-episode", label: "Temporada e episódio atuais" },
    searchPlaceholder: "Buscar série ou ator… ex.: Dark, Denzel Washington",
    eyebrow: "Sua constelação de séries",
    subtitle: "As séries em alta da semana, as populares do momento e a sua lista — temporada por temporada, episódio por episódio.",
    tmdbPath: "tv",
    statuses: ["watching", "want", "completed", "dropped"],
    buildSearchParams: (query) => ({ endpoint: "search/tv", query }),
    fetchItems: (params) => fetchTmdbItems(params),
    homeSections: () => [
      {
        gridId: "series-alta-grid", stateId: "series-alta-state",
        params: { endpoint: "trending/tv/week" },
        emptyMessage: "Nenhuma série em alta por enquanto.",
      },
      {
        gridId: "series-populares-grid", stateId: "series-populares-state",
        params: { endpoint: "tv/popular" },
        emptyMessage: "Nenhuma série popular por enquanto.",
      },
    ],
  },
  movie: {
    id: "movie",
    label: "Filmes",
    singular: "filme",
    article: "um",
    none: "Nenhum",
    found: "encontrado",
    source: "tmdb",
    synopsisLanguage: "pt-BR", // TMDB já entrega sinopse em português: sem tradução
    available: true,
    progress: { kind: "status-rating", label: "Quero ver / já vi + nota" },
    searchPlaceholder: "Buscar filme ou ator… ex.: Duna, Denzel Washington",
    eyebrow: "Sua constelação de filmes",
    subtitle: "Os filmes em alta da semana, o que está nos cinemas e a sua lista — com nota e tempo assistido.",
    tmdbPath: "movie",
    statuses: ["want", "completed"], // filme não tem "assistindo episódio" nem "dropado"
    buildSearchParams: (query) => ({ endpoint: "search/movie", query }),
    fetchItems: (params) => fetchTmdbItems(params),
    homeSections: () => [
      {
        gridId: "filmes-alta-grid", stateId: "filmes-alta-state",
        params: { endpoint: "trending/movie/week" },
        emptyMessage: "Nenhum filme em alta por enquanto.",
      },
      {
        gridId: "filmes-cinema-grid", stateId: "filmes-cinema-state",
        params: { endpoint: "movie/now_playing", region: "BR" },
        emptyMessage: "Nenhum filme em cartaz por enquanto.",
      },
    ],
  },
};

let activeMediaType = "anime";
const activeMedia = () => MEDIA_TYPES[activeMediaType];

/* ---------- Céu estrelado decorativo ---------- */
function makeStars() {
  const wrap = document.getElementById("stars");
  if (!wrap) return;
  const total = 80;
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

/* Abas Animes / Séries / Filmes: cada uma é uma página inicial
   própria (rota no histórico), com busca dentro do tipo. */
function setupMediaTabs() {
  // ATENÇÃO (bug v17→v18): o seletor precisa ser ".media-tab[...]".
  // O <body> também tem data-media-type (é ele que escolhe o fundo
  // animado da aba); com "[data-media-type]" puro, o body entrava na
  // lista e ganhava o clique das abas — aí TODO clique na página
  // borbulhava até o body e navegava para a home (ou rolava a tela,
  // se já estivesse nela), impedindo abrir perfil/lista/etc.
  document.querySelectorAll(".media-tab[data-media-type]").forEach((tab) => {
    tab.addEventListener("click", () => {
      const type = MEDIA_TYPES[tab.dataset.mediaType];
      if (!type || !type.available) return;
      if (currentView === "home" && activeMediaType === type.id) {
        document.getElementById("inicio").scrollIntoView({ behavior: "smooth" });
        return;
      }
      navigateTo({ name: "home", mediaType: type.id });
    });
  });
}

/* Deixa a aba, o hero e a busca combinando com o tipo ativo. */
function syncMediaTypeUI() {
  const type = activeMedia();
  document.querySelectorAll(".media-tab[data-media-type]").forEach((tab) => {
    const isActive = tab.dataset.mediaType === type.id;
    tab.classList.toggle("is-active", isActive);
    tab.setAttribute("aria-pressed", String(isActive));
  });
  // Busca global (item 170): placeholder não muda com a aba.
  const input = document.getElementById("search-input");
  if (input) input.placeholder = "Buscar em tudo… ex.: Monster, Dark, Duna";
  const label = document.getElementById("search-label");
  if (label) label.textContent = "Buscar anime, série, filme ou pessoa";
  const eyebrow = document.getElementById("hero-eyebrow");
  if (eyebrow) eyebrow.textContent = type.eyebrow;
  const subtitle = document.getElementById("hero-subtitle");
  if (subtitle) subtitle.textContent = type.subtitle;
  // Fundo animado acompanha a aba aberta (v17, item 43; imagens
  // do Sizau na v19). Só as imagens da aba aberta são carregadas.
  document.body.dataset.mediaType = type.id;
  document
    .querySelectorAll(`.sky-scene--${type.id} img[data-src]`)
    .forEach((img) => {
      img.src = img.dataset.src;
      img.removeAttribute("data-src");
    });
  const surpriseHint = document.getElementById("surprise-hint");
  if (surpriseHint) {
    surpriseHint.textContent =
      `Um ${type.singular} aleatório, com maior chance do que você costuma assistir.`;
  }
}

/* Seções da página inicial de cada tipo, carregadas uma vez
   (a de anime carrega na abertura; séries/filmes, na 1ª visita
   à aba — depois ficam na tela, como as temporadas). */
const homeSectionsLoaded = new Set();
function loadHomeSections(mediaType, { force = false } = {}) {
  if (!force && homeSectionsLoaded.has(mediaType.id)) return;
  homeSectionsLoaded.add(mediaType.id);
  mediaType.homeSections().forEach((section, sectionIndex) => {
    if (section.seasonLabelId) {
      const label = document.getElementById(section.seasonLabelId);
      label.textContent = section.seasonLabel;
      if (section.season) {
        label.setAttribute("aria-label",
          `Ver todos os animes de ${section.seasonLabel}`);
        if (!label.dataset.seasonBound) {
          label.dataset.seasonBound = "1";
          label.addEventListener("click", () => {
            const season = label._seasonArchive;
            if (season) openSeasonArchive(season);
          });
        }
        label._seasonArchive = section.season;
      }
    }
    if (sectionIndex === 0) loadSection({ ...section, mediaType });
    else if (typeof requestIdleCallback !== "undefined") {
      requestIdleCallback(() => loadSection({ ...section, mediaType }),
        { timeout: 1200 });
    } else {
      setTimeout(() => loadSection({ ...section, mediaType }), 250);
    }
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
    return {
      items,
      included: Array.isArray(json.included) ? json.included : [],
      total: Number.isFinite(total) ? total : items.length,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchAnime(params) {
  const { items } = await fetchAnimePage(params);
  return items;
}

/* ---------- Chamadas à TMDB (séries e filmes) ----------
   Conferido em 17/12/2026 com a chave do Sizau: CORS liberado
   (Access-Control-Allow-Origin: *), busca e detalhes em pt-BR
   com sinopse em português, temporadas com nº de episódios e
   duração por episódio. Capas em image.tmdb.org (w342 nos
   cards, w500 nos detalhes). */
async function tmdbFetch(path, params = {}) {
  const search = new URLSearchParams({
    api_key: TMDB_CONFIG.apiKey,
    language: TMDB_CONFIG.language,
    ...params,
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${TMDB_CONFIG.api}/${path}?${search}`, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`TMDB respondeu ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

/* ---------- v14 (item 38): vitrine sem títulos turcos/árabes ----------
   Regra simples, escrita aqui de propósito:
   - Vale SÓ para as vitrines da página inicial de Séries/Filmes
     (em alta, populares, nos cinemas agora).
   - Esconde quem tiver original_language "tr" (turco) ou "ar"
     (árabe) — a TMDB informa esse campo em cada título da lista.
     Usamos o idioma original (e não o país de origem) para não
     esconder coproduções só por causa de um país parceiro.
   - Busca e catálogo completo NÃO passam por esta regra:
     título turco/árabe continua achável digitando o nome na
     busca ou navegando pelo catálogo/gêneros.
   - Como esconder pode deixar a vitrine curta, buscamos as
     páginas seguintes até completar o limite (máx. 5 páginas). */
// TMDB_VITRINE_PURE_START
const TMDB_VITRINE_HIDDEN_LANGUAGES = new Set(["tr", "ar"]);
const TMDB_VITRINE_MAX_PAGES = 5;
function isHiddenFromTmdbVitrine(entry) {
  const lang = String(entry?.original_language || "").trim().toLowerCase();
  return TMDB_VITRINE_HIDDEN_LANGUAGES.has(lang);
}
function filterTmdbVitrine(entries) {
  return (entries || []).filter((entry) => !isHiddenFromTmdbVitrine(entry));
}
/* v27 item 100: anime é anime. Animação japonesa (gênero 16
   + idioma original japonês na TMDB) não aparece nas listas
   de Séries/Filmes — ela mora na aba Animes, sem duplicar a
   mesma obra em duas categorias. Animação estilo anime de
   outro idioma (ex.: Cyberpunk: Edgerunners) continua em
   Animes pela Kitsu; ao tentar adicionar animação pela TMDB,
   o site avisa e oferece buscar em Animes. Itens já salvos
   como série/filme não são apagados nem mexidos. */
function isJapaneseAnimation(entry) {
  return Boolean(entry)
    && (entry.genre_ids || []).includes(16)
    && String(entry.original_language || "").toLowerCase() === "ja";
}
function filterJapaneseAnimation(entries) {
  return (entries || []).filter((entry) => !isJapaneseAnimation(entry));
}
// TMDB_VITRINE_PURE_END

/* Lista da TMDB (em alta, populares, busca): só os primeiros
   resultados, como nas seções de anime. Nas vitrines (sem
   busca), aplica a regra do item 38 e completa com páginas
   seguintes; busca/catálogo seguem sem filtro, como antes. */
async function fetchTmdbItems({ endpoint, query = null, region = null, limit = 18, page = null, extra = null }) {
  const baseParams = { ...(extra || {}) };
  if (query) baseParams.query = query;
  if (region) baseParams.region = region;
  if (query || endpoint.startsWith("discover/")) baseParams.include_adult = "false";

  const isVitrine = !query && !page && !endpoint.startsWith("discover/");
  if (!isVitrine) {
    const params = { ...baseParams };
    if (page) params.page = String(page);
    const json = await tmdbFetch(endpoint, params);
    const results = Array.isArray(json.results) ? json.results : [];
    return filterJapaneseAnimation(results).slice(0, limit);
  }

  const collected = [];
  const seen = new Set();
  for (let pageNum = 1;
       pageNum <= TMDB_VITRINE_MAX_PAGES && collected.length < limit;
       pageNum += 1) {
    const json = await tmdbFetch(endpoint, { ...baseParams, page: String(pageNum) });
    const results = Array.isArray(json.results) ? json.results : [];
    if (!results.length) break;
    for (const entry of filterJapaneseAnimation(filterTmdbVitrine(results))) {
      const key = String(entry.id);
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push(entry);
      if (collected.length >= limit) break;
    }
    const totalPages = Number(json.total_pages);
    if (Number.isFinite(totalPages) && pageNum >= totalPages) break;
  }
  return collected;
}

const tmdbPosterUrl = (posterPath, size = "w342") =>
  posterPath ? `${TMDB_CONFIG.image}/${size}${posterPath}` : null;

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


/* ============================================================
   Temporada no card do anime (1ª, 2ª…) — v28 item 122,
   corrigido na 3.2 (itens 133/134).
   Só quando a fonte sabe: título/abreviatura explícita
   ("2nd Season", "Season 3", "2ª temporada") ou cadeia de
   prequel da Kitsu contando SÓ temporadas principais até uma
   temporada explícita / até a raiz. Especial, filme, OVA,
   música e mini-temporada (TV/ONA curtinha, ex.: Seisen no
   Shirushi, 4 ep.) não são temporada principal: ficam fora
   da cadeia e não ganham etiqueta de temporada.
   ============================================================ */
// SEASON_LABEL_PURE_START
function explicitSeasonFromTitles(titles) {
  const list = (titles || []).filter(Boolean).map(String);
  let part = null;
  for (const title of list) {
    const partMatch = /\b(?:part|parte|cour)\s+(\d{1,2})\b/i.exec(title);
    if (partMatch) { part = Number(partMatch[1]); break; }
  }
  for (const title of list) {
    const match =
      /\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/i.exec(title)
      || /\bseason\s+(\d{1,2})\b/i.exec(title)
      || /\b(\d{1,2})[ªa]\s+temporada\b/i.exec(title)
      || /\btemporada\s+(\d{1,2})\b/i.exec(title);
    if (match) return { season: Number(match[1]), part };
  }
  return null;
}
function seasonLabelText(season, part = null) {
  if (!Number.isInteger(season) || season < 1) return null;
  return part && part > 1
    ? `${season}ª temporada · parte ${part}`
    : `${season}ª temporada`;
}
function snapshotTitleList(snapshot) {
  const titles = snapshot?.titles || {};
  return [
    snapshot?.title,
    titles.en, titles.en_jp, titles.ja_jp,
    ...(snapshot?.abbreviatedTitles || []),
  ].filter(Boolean);
}
/* Temporada principal de verdade (3.2, item 134): TV/ONA com
   temporada completa. Especial/filme/OVA/música nunca são;
   mini-temporada de poucos episódios também não — a não ser
   que o próprio título diga a temporada ("2nd Season" com
   poucos episódios continua sendo a 2ª). Episódios ainda não
   informados (temporada em exibição/anunciada) não condenam:
   sem prova de que é mini, conta como principal. */
const MINI_SEASON_MAX_EPISODES = 5;
const NON_MAIN_SUBTYPES = new Set(["special", "movie", "OVA", "music"]);
function isMainSeasonSnapshot(snapshot) {
  if (!snapshot) return false;
  const subtype = snapshot.subtype || null;
  if (NON_MAIN_SUBTYPES.has(subtype)) return false;
  if (subtype && subtype !== "TV" && subtype !== "ONA") return false;
  const episodes = Number(snapshot.totalEpisodes);
  if (Number.isFinite(episodes) && episodes > 0
      && episodes <= MINI_SEASON_MAX_EPISODES
      && !explicitSeasonFromTitles(snapshotTitleList(snapshot))) {
    return false;
  }
  return true;
}
function isMiniSeasonSnapshot(snapshot) {
  if (!snapshot || NON_MAIN_SUBTYPES.has(snapshot.subtype)) return false;
  const episodes = Number(snapshot.totalEpisodes);
  return Number.isFinite(episodes) && episodes > 0
    && episodes <= MINI_SEASON_MAX_EPISODES
    && !explicitSeasonFromTitles(snapshotTitleList(snapshot));
}
// SEASON_LABEL_PURE_END

const SEASON_LABEL_CACHE_KEY = "animstar.seasonLabels.v2";
const seasonLabelMemory = new Map();
function loadSeasonLabelCache() {
  try { return JSON.parse(localStorage.getItem(SEASON_LABEL_CACHE_KEY) || "{}") || {}; }
  catch { return {}; }
}
function saveSeasonLabelCache(cache) {
  try {
    const entries = Object.entries(cache)
      .sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, 400);
    localStorage.setItem(SEASON_LABEL_CACHE_KEY,
      JSON.stringify(Object.fromEntries(entries)));
  } catch { /* cache só nesta visita */ }
}
async function fetchAnimeTitleAttrs(externalId) {
  const response = await fetch(
    `${KITSU_API}/${encodeURIComponent(externalId)}`
    + "?fields[anime]=canonicalTitle,titles,abbreviatedTitles,subtype,episodeCount,startDate,status",
    { headers: { Accept: "application/vnd.api+json" } });
  if (!response.ok) return null;
  const json = await response.json();
  return json.data?.attributes || null;
}
async function resolveAnimeSeasonLabel(snapshot) {
  const id = String(snapshot?.externalId || "");
  if (!id) return null;
  if (seasonLabelMemory.has(id)) return seasonLabelMemory.get(id);
  const cache = loadSeasonLabelCache();
  const cached = cache[id];
  // Etiqueta achada vale 30 dias; "sem etiqueta" só 1 dia, para
  // uma falha antiga não esconder a temporada por uma semana
  // (era parte do bug do item 133).
  const maxAge = cached?.label ? 30 : 1;
  if (cached && Date.now() - (cached.at || 0) < maxAge * 24 * 60 * 60 * 1000) {
    seasonLabelMemory.set(id, cached.label || null);
    return cached.label || null;
  }
  let label = null;
  let determined = true;
  try {
    const mine = { ...snapshot };
    let explicit = explicitSeasonFromTitles(snapshotTitleList(mine));
    if (!explicit && (!mine.subtype || !mine.totalEpisodes
        || snapshotTitleList(mine).length < 2)) {
      const attrs = await fetchAnimeTitleAttrs(id).catch(() => null);
      if (attrs) {
        mine.subtype = attrs.subtype || mine.subtype;
        mine.totalEpisodes = attrs.episodeCount || mine.totalEpisodes;
        mine.titles = attrs.titles || mine.titles;
        mine.abbreviatedTitles = attrs.abbreviatedTitles || mine.abbreviatedTitles;
        if (attrs.canonicalTitle) mine.title = attrs.canonicalTitle;
        explicit = explicitSeasonFromTitles(snapshotTitleList(mine));
      }
    }
    if (!isMainSeasonSnapshot(mine)) {
      label = null; // especial/mini/filme/OVA: sem etiqueta
    } else if (explicit) {
      label = seasonLabelText(explicit.season, explicit.part);
    } else {
      // Sem número no título: sobe a cadeia de prequel contando
      // SÓ temporadas principais (especial/mini no meio é
      // atravessado, não conta). Raiz principal sem prequel =
      // 1ª; ancestral explícito + principais acima dele =
      // número. Falha de rede não vira "sem etiqueta" guardado.
      let currentId = id;
      let mainSteps = 0;
      const visited = new Set([id]);
      let hops = 0;
      while (hops < 24) {
        hops += 1;
        const entries = await fetchAnimeRelationEntries(currentId)
          .catch(() => null);
        if (!entries) { determined = false; label = null; break; }
        const prequels = entries.filter((e) => e.role === "prequel")
          .sort((a, b) => String(b.startDate || "")
            .localeCompare(String(a.startDate || "")));
        if (!prequels.length) {
          label = seasonLabelText(mainSteps + 1);
          break;
        }
        const prequel = prequels[0];
        const prequelId = String(prequel.snapshot.externalId);
        if (visited.has(prequelId)) { label = null; break; }
        visited.add(prequelId);
        if (isMainSeasonSnapshot(prequel.snapshot)) {
          mainSteps += 1;
          const ancestor = explicitSeasonFromTitles(
            snapshotTitleList(prequel.snapshot));
          if (ancestor) {
            label = seasonLabelText(ancestor.season + mainSteps);
            break;
          }
        }
        currentId = prequelId;
      }
    }
  } catch { label = null; determined = false; }
  if (determined) {
    seasonLabelMemory.set(id, label);
    cache[id] = { at: Date.now(), label };
    saveSeasonLabelCache(cache);
  }
  return label;
}
const seasonLabelQueue = [];
let seasonLabelActive = 0;
function pumpSeasonLabelQueue() {
  while (seasonLabelActive < 3 && seasonLabelQueue.length) {
    const job = seasonLabelQueue.shift();
    seasonLabelActive += 1;
    job().catch(() => {}).finally(() => {
      seasonLabelActive -= 1;
      pumpSeasonLabelQueue();
    });
  }
}
const seasonLabelObserver = typeof IntersectionObserver !== "undefined"
  ? new IntersectionObserver((records) => {
      records.forEach((record) => {
        if (!record.isIntersecting) return;
        seasonLabelObserver.unobserve(record.target);
        const job = record.target._seasonLabelJob;
        if (job) { seasonLabelQueue.push(job); pumpSeasonLabelQueue(); }
      });
    }, { rootMargin: "200px" })
  : null;
function lazySeasonLabel(el, snapshot) {
  if (!el || !snapshot?.externalId) return;
  if (!isMainSeasonSnapshot(snapshot)) return;
  const explicit = explicitSeasonFromTitles(snapshotTitleList(snapshot));
  if (explicit) {
    el.textContent = seasonLabelText(explicit.season, explicit.part);
    el.hidden = false;
    return;
  }
  const job = async () => {
    if (!el.isConnected) {
      await new Promise((resolve) => setTimeout(resolve, 80));
      if (!el.isConnected) return;
    }
    const label = await resolveAnimeSeasonLabel(snapshot);
    if (label && el.isConnected) {
      el.textContent = label;
      el.hidden = false;
    }
  };
  if (seasonLabelObserver) {
    // 3.2 (item 133): observar o PAI visível, nunca a própria
    // etiqueta escondida — elemento com hidden/display:none
    // jamais intersecta, e a etiqueta nunca era buscada (era
    // por isso que Kamigami no Gekirin ficava sem "3ª").
    const target = el.parentElement || el;
    target._seasonLabelJob = job;
    seasonLabelObserver.observe(target);
  } else {
    seasonLabelQueue.push(job);
    pumpSeasonLabelQueue();
  }
}

/* ============================================================
   v27 — MyAnimeList oficial (itens 96/97/102)
   Correspondência Kitsu ↔ MAL pelo mapeamento oficial da
   própria Kitsu (anime/{id}/mappings, externalSite
   "myanimelist/anime") — nada de adivinhar pelo nome.
   Sem Client ID: tudo devolve null e a tela indica a fonte
   reserva (Kitsu) honestamente. Cache no aparelho: 1 dia.
   ============================================================ */
// MAL_PURE_START
const MAL_WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday",
  "friday", "saturday", "sunday"];
const MAL_WEEKDAYS_PT = ["segunda-feira", "terça-feira", "quarta-feira",
  "quinta-feira", "sexta-feira", "sábado", "domingo"];
/* Broadcast do MAL vem em horário do Japão (JST, UTC+9).
   Brasília é UTC-3 (sem horário de verão desde 2019):
   diferença de 12 horas. Ex.: segunda 23:00 JST = segunda
   11:00 em Brasília; terça 01:30 JST = segunda 13:30. */
function malBroadcastToBrasilia(broadcast) {
  const dayIndex = MAL_WEEKDAYS.indexOf(
    String(broadcast?.day_of_the_week || "").toLowerCase());
  const match = /^(\d{1,2}):(\d{2})/.exec(String(broadcast?.start_time || ""));
  if (dayIndex < 0 || !match) return null;
  let minutes = Number(match[1]) * 60 + Number(match[2]) - 12 * 60;
  let day = dayIndex;
  while (minutes < 0) { minutes += 24 * 60; day = (day + 6) % 7; }
  while (minutes >= 24 * 60) { minutes -= 24 * 60; day = (day + 1) % 7; }
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  return { weekday: day, time: `${hh}:${mm}`,
    label: `${MAL_WEEKDAYS_PT[day]} às ${hh}:${mm}` };
}
function malMeanLabel(mean) {
  const value = Number(mean);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value.toLocaleString("pt-BR",
    { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
// MAL_PURE_END

const MAL_CACHE_KEY = "animstar.mal.v2"; // v28: inclui a capa do MAL
let malCache = null;
function loadMalCache() {
  if (malCache) return malCache;
  try {
    malCache = JSON.parse(localStorage.getItem(MAL_CACHE_KEY) || "{}") || {};
  } catch { malCache = {}; }
  return malCache;
}
function saveMalCache() {
  try {
    const entries = Object.entries(loadMalCache())
      .sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, 300);
    malCache = Object.fromEntries(entries);
    localStorage.setItem(MAL_CACHE_KEY, JSON.stringify(malCache));
  } catch { /* sem localStorage: cache só nesta visita */ }
}
const malInFlight = new Map();
async function fetchMalAnime(kitsuId) {
  if (!MAL_CONFIG.clientId) return null;
  const key = String(kitsuId);
  const cached = loadMalCache()[key];
  if (cached && Date.now() - (cached.at || 0) < 24 * 60 * 60 * 1000) {
    return cached.data || null;
  }
  if (malInFlight.has(key)) return malInFlight.get(key);
  const job = (async () => {
    try {
      const mapResponse = await fetch(
        `https://kitsu.io/api/edge/anime/${encodeURIComponent(key)}/mappings`,
        { headers: { Accept: "application/vnd.api+json" } });
      if (!mapResponse.ok) throw new Error(`Kitsu mappings ${mapResponse.status}`);
      const mapJson = await mapResponse.json();
      const mapping = (mapJson.data || []).find((row) =>
        row?.attributes?.externalSite === "myanimelist/anime");
      const malId = mapping?.attributes?.externalId;
      if (!malId) {
        loadMalCache()[key] = { at: Date.now(), data: null };
        saveMalCache();
        return null;
      }
      /* Ponte no Supabase primeiro (a API do MAL não libera
         CORS para o navegador); direta como reserva. */
      let response = null;
      try {
        response = await fetch(
          `${MAL_CONFIG.proxy}?id=${encodeURIComponent(malId)}`);
        if (!response.ok) response = null;
      } catch { response = null; }
      if (!response) {
        response = await fetch(
          `${MAL_CONFIG.api}/anime/${encodeURIComponent(malId)}`
          + "?fields=mean,broadcast,status,start_date,num_episodes,title,main_picture",
          { headers: { "X-MAL-CLIENT-ID": MAL_CONFIG.clientId } });
      }
      if (!response.ok) throw new Error(`MAL respondeu ${response.status}`);
      const data = await response.json();
      const result = {
        malId: String(malId),
        mean: Number(data.mean) > 0 ? Number(data.mean) : null,
        broadcast: malBroadcastToBrasilia(data.broadcast),
        status: data.status || null,
        startDate: data.start_date || null,
        numEpisodes: data.num_episodes || null,
        // v28 item 115: capa oficial do MAL como reserva quando
        // a Kitsu não tem capa utilizável. Só para exibir; a URL
        // assinada da Kitsu continua fora do banco.
        picture: data.main_picture?.large || data.main_picture?.medium || null,
      };
      loadMalCache()[key] = { at: Date.now(), data: result };
      saveMalCache();
      return result;
    } catch {
      return null; // sem nota inventada: a tela usa a reserva indicada
    } finally {
      malInFlight.delete(key);
    }
  })();
  malInFlight.set(key, job);
  return job;
}

/* Nota do MAL no card, sob demanda quando ele aparece na tela
   (mesma fila educada do selo de classificação). Sem Client ID
   ou sem correspondência, fica a nota da Kitsu, indicada. */
const malRatingQueue = [];
let malRatingActive = 0;
function pumpMalRatingQueue() {
  while (malRatingActive < 3 && malRatingQueue.length) {
    const job = malRatingQueue.shift();
    malRatingActive += 1;
    job().catch(() => {}).finally(() => {
      malRatingActive -= 1;
      pumpMalRatingQueue();
    });
  }
}
const malRatingObserver = typeof IntersectionObserver !== "undefined"
  ? new IntersectionObserver((records) => {
      records.forEach((record) => {
        if (!record.isIntersecting) return;
        malRatingObserver.unobserve(record.target);
        const job = record.target._malRatingJob;
        if (job) { malRatingQueue.push(job); pumpMalRatingQueue(); }
      });
    }, { rootMargin: "200px" })
  : null;
function lazyMalRating(ratingEl, sourceEl, kitsuId) {
  if (!MAL_CONFIG.clientId || !ratingEl) return;
  const job = async () => {
    if (!ratingEl.isConnected) {
      await new Promise((resolve) => setTimeout(resolve, 80));
      if (!ratingEl.isConnected) return;
    }
    const mal = await fetchMalAnime(kitsuId);
    const label = malMeanLabel(mal?.mean);
    if (!label || !ratingEl.isConnected) return;
    ratingEl.textContent = `★ ${label}`;
    ratingEl.setAttribute("aria-label", `Nota ${label} de 10 no MyAnimeList`);
    if (sourceEl) sourceEl.textContent = "MAL";
  };
  if (malRatingObserver) {
    ratingEl._malRatingJob = job;
    malRatingObserver.observe(ratingEl);
  } else {
    malRatingQueue.push(job);
    pumpMalRatingQueue();
  }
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

/* ============================================================
   v12 — Classificação indicativa, gêneros, avaliações,
   recentes e ordenação de catálogo (funções puras testáveis)
   ============================================================ */
// V12_PURE_START
/* Classificação de anime (Kitsu: ageRating + ageRatingGuide).
   Conferido na API real em 17/12/2026: ageRating vem G/PG/R
   (e R18 nos adultos) e o guide mistura idade e descritores —
   ex.: PG + "Teens 13 or older", R + "17+ (violence &
   profanity)", R + "Violence, Profanity", R + "Mild Nudity",
   PG + "Children", G + "All Ages", ou guide vazio.
   Tradução fiel, sem inventar idade que a fonte não dá:
   G = Livre · PG de adolescentes = 13+ · R = 17+ · R18 = 18+.
   PG infantil/sem guide continua "PG" (a Kitsu não informa
   idade mínima). Na tela a classificação é enxuta — ex.:
   "13+ (PG)", "17+ (R)" — e o significado das siglas mora na
   ajuda "?" dos detalhes (correções 31/33). Não é a
   classificação brasileira (ClassInd): a Kitsu não publica a
   do Brasil para animes. */
const AGE_DESCRIPTOR_PT = {
  "violence": "violência",
  "profanity": "linguagem forte",
  "mild nudity": "nudez leve",
  "nudity": "nudez",
  "sexual content": "conteúdo sexual",
  "blood": "sangue",
  "gore": "violência gráfica",
  "drug use": "uso de drogas",
  "alcohol": "álcool",
  "smoking": "tabagismo",
  "gambling": "jogos de azar",
};
function translateAgeDescriptors(guide) {
  if (!guide) return [];
  return String(guide)
    .replace(/\d+\s*\+/g, " ")
    .replace(/teens?\s*\d+\s*or older/gi, " ")
    .replace(/all ages/gi, " ")
    .replace(/children/gi, " ")
    .replace(/[()]/g, " ")
    .split(/[,;&]|\band\b/i)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .map((part) => AGE_DESCRIPTOR_PT[part] || part);
}
function classifyAnimeAge(ageRating, ageRatingGuide) {
  const rating = String(ageRating || "").trim().toUpperCase();
  if (!rating) return null;
  const guide = String(ageRatingGuide || "");
  const descriptors = translateAgeDescriptors(guide);
  const suffix = descriptors.length ? ` — ${descriptors.join(", ")}` : "";
  if (rating === "G") {
    return { label: "L", full: `Livre (G)${suffix}`, source: "Kitsu" };
  }
  if (rating === "PG") {
    if (/teens?\s*13/i.test(guide)) {
      return { label: "13+", full: `13+ (PG)${suffix}`, source: "Kitsu" };
    }
    return { label: "PG", full: `PG${suffix}`, source: "Kitsu" };
  }
  if (rating === "R") {
    return { label: "17+", full: `17+ (R)${suffix}`, source: "Kitsu" };
  }
  if (rating === "R18" || rating === "R+" || rating === "18+") {
    return { label: "18+", full: `18+ (${rating})${suffix}`, source: "Kitsu" };
  }
  return { label: rating, full: `${rating}${suffix}`, source: "Kitsu" };
}

/* Classificação brasileira da TMDB (filme: release_dates;
   série: content_ratings). Conferido em 17/12/2026:
   Interestelar BR=10, Clube da Luta BR=16, Stranger Things
   BR=16; Breaking Bad tem BR 16 e 18 ao mesmo tempo (fontes
   divergem) — nesse caso mostramos as duas e o selo usa a
   maior, por segurança. Sem BR, cai para a dos EUA avisando
   que é de lá; sem nenhuma, não inventa selo. */
function pickTmdbCertification(brList, usList) {
  const clean = (list) => [...new Set((list || [])
    .map((value) => String(value || "").trim()).filter(Boolean))];
  const br = clean(brList);
  const numeric = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : (value === "L" ? 0 : -1);
  };
  if (br.length) {
    const sorted = [...br].sort((a, b) => numeric(a) - numeric(b));
    const label = sorted[sorted.length - 1];
    const full = sorted.length > 1
      ? `${sorted.join(" / ")} (Brasil)`
      : label === "L"
        ? "Livre (Brasil)"
        : `${label} (Brasil)`;
    return { label, full, source: "TMDB (Brasil)" };
  }
  const us = clean(usList);
  if (us.length) {
    return {
      label: us[0],
      full: `${us[0]} (EUA)`,
      source: "TMDB (EUA)",
    };
  }
  return null;
}

/* Médias e distribuição de notas SEPARADAS por tipo
   (animes/séries/filmes), nunca uma média junta só. */
function ratingStatsByType(items) {
  const blank = () => ({
    count: 0, sum: 0, average: null,
    distribution: Array.from({ length: 10 }, () => 0),
    rated: [],
  });
  const byType = { anime: blank(), series: blank(), movie: blank() };
  (items || []).forEach((item) => {
    const bucket = byType[item.mediaType];
    if (!bucket) return;
    const rating = Number(item.rating);
    if (item.rating === null || item.rating === undefined
        || !Number.isFinite(rating) || rating < 1 || rating > 10) return;
    bucket.count += 1;
    bucket.sum += rating;
    bucket.distribution[Math.round(rating) - 1] += 1;
    bucket.rated.push(item);
  });
  Object.values(byType).forEach((bucket) => {
    bucket.average = bucket.count ? bucket.sum / bucket.count : null;
    bucket.rated.sort((a, b) =>
      Number(b.rating) - Number(a.rating)
      || String(a.title || "").localeCompare(String(b.title || ""), "pt-BR"));
  });
  return byType;
}

/* Gêneros mais assistidos. Regra simples (escrita na tela):
   conta cada título que a pessoa já começou ou terminou
   (episódio/filme visto ou pasta "Já assisti"); cada gênero
   do título soma 1. Título sem gênero conhecido fica de fora
   e é contado à parte — gênero nunca é inventado. */
function topGenres(items, limit = 8) {
  const counts = new Map();
  let watchedTitles = 0;
  let unknownTitles = 0;
  (items || []).forEach((item) => {
    const watched = (Number(item.watched) || 0) > 0 || item.status === "completed";
    if (!watched) return;
    watchedTitles += 1;
    const genres = [...new Set((item.genres || [])
      .map((genre) => String(genre || "").trim()).filter(Boolean))];
    if (!genres.length) { unknownTitles += 1; return; }
    genres.forEach((genre) => counts.set(genre, (counts.get(genre) || 0) + 1));
  });
  const ranked = [...counts.entries()]
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre, "pt-BR"));
  return { ranked: ranked.slice(0, limit), watchedTitles, unknownTitles };
}

/* Assistidos recentemente: últimos títulos com progresso,
   pela data da última atividade conhecida (registro de
   atividade, data de término ou última atualização). */
function recentWatched(items, limit = 5) {
  return (items || [])
    .filter((item) => ((Number(item.watched) || 0) > 0 || item.status === "completed")
      && item.lastAt)
    .sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt))
      || String(a.title || "").localeCompare(String(b.title || ""), "pt-BR"))
    .slice(0, limit);
}

/* Ordenação de catálogo no aparelho (nome A–Z e refinamento
   das demais). Entradas normalizadas: { title, popularity,
   vote, releaseDate }. Sem dado, vai para o fim. */
const CATALOG_SORTS = [
  ["popularidade", "Popularidade"],
  ["nota", "Nota"],
  ["nome", "Nome (A–Z)"],
  ["estreia-recente", "Data mais recente"],
  ["estreia-antiga", "Data mais antiga"],
];
function sortCatalogEntries(entries, sort) {
  const list = [...(entries || [])];
  const byTitle = (a, b) =>
    String(a.title || "").localeCompare(String(b.title || ""), "pt-BR");
  const num = (value) => (Number.isFinite(Number(value)) && value !== null
    ? Number(value) : -Infinity);
  switch (sort) {
    case "nome":
      return list.sort(byTitle);
    case "nota":
      return list.sort((a, b) => num(b.vote) - num(a.vote) || byTitle(a, b));
    case "estreia-recente":
      return list.sort((a, b) =>
        String(b.releaseDate || "").localeCompare(String(a.releaseDate || ""))
        || byTitle(a, b));
    case "estreia-antiga":
      return list.sort((a, b) => {
        if (!a.releaseDate && !b.releaseDate) return byTitle(a, b);
        if (!a.releaseDate) return 1;
        if (!b.releaseDate) return -1;
        return String(a.releaseDate).localeCompare(String(b.releaseDate))
          || byTitle(a, b);
      });
    default: // popularidade
      return list.sort((a, b) => num(b.popularity) - num(a.popularity) || byTitle(a, b));
  }
}

/* Sorteio "Me surpreenda" (v17, item 42): afinidade por
   gênero a partir do que a pessoa já assistiu, pesando mais
   o tipo da aba aberta e os títulos que ela avaliou bem.
   Visitante (ou lista vazia) sorteia por popularidade/nota. */
// SURPRISE_PURE_START
function genreAffinity(items, mediaTypeId) {
  const affinity = new Map();
  (items || []).forEach((item) => {
    const watched = (Number(item.watched) || 0) > 0 || item.status === "completed";
    if (!watched) return;
    let weight = item.mediaType === mediaTypeId ? 1 : 0.45;
    const rating = Number(item.rating);
    if (Number.isFinite(rating) && rating >= 1 && rating <= 10) {
      weight *= rating >= 8 ? 1.8 : rating >= 6 ? 1.15 : rating <= 4 ? 0.35 : 0.8;
    }
    if (item.status === "dropped") weight *= 0.3;
    [...new Set((item.genres || []).map((g) => String(g || "").trim()).filter(Boolean))]
      .forEach((genre) => affinity.set(genre, (affinity.get(genre) || 0) + weight));
  });
  return affinity;
}

function topAffinityGenres(affinity, limit = 3) {
  return [...(affinity || new Map()).entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pt-BR"))
    .slice(0, limit)
    .map(([genre]) => genre);
}

function surpriseCandidateWeight(candidate, affinity) {
  const popularity = Math.min(1, Math.max(0, Number(candidate?.popularityScore) || 0));
  const vote = Number(candidate?.vote);
  const voteScore = Number.isFinite(vote) && vote > 0
    ? Math.min(1, Math.max(0, (vote - 5) / 5)) : 0.25;
  let weight = 0.3 + popularity * 1.15 + voteScore * 1.25;
  const maxAffinity = Math.max(0, ...(affinity ? affinity.values() : []));
  if (maxAffinity > 0) {
    const matched = [...new Set(candidate?.genres || [])]
      .reduce((sum, genre) => sum + (affinity.get(genre) || 0), 0);
    // Gênero que a pessoa ama pode mais que triplicar a chance,
    // sem zerar a surpresa dos outros gêneros.
    weight *= 1 + 2.4 * Math.min(1, matched / maxAffinity);
  }
  return weight;
}

function pickWeightedSurprise(candidates, affinity, random = Math.random) {
  const list = (candidates || []).filter(Boolean);
  if (!list.length) return null;
  const weights = list.map((candidate) => surpriseCandidateWeight(candidate, affinity));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = random() * total;
  for (let i = 0; i < list.length; i += 1) {
    roll -= weights[i];
    if (roll <= 0) return list[i];
  }
  return list[list.length - 1];
}
// SURPRISE_PURE_END

/* "Pra você" (3.2, item 135): só temporada de fato já lançada.
   Mini-temporada/especial/filme/OVA de anime fica fora, e
   temporada que ainda nem lançou também (ex.: 3ª de
   Apotecária) — recomendação é para assistir agora. Data
   futura ou status de anúncio na fonte = fora; sem data nem
   status, não inventamos lançamento nem bloqueio. */
// FOR_YOU_PURE_START
function isReleasedForYou(snapshot, todayKey) {
  if (!snapshot) return false;
  const status = String(snapshot.status || "").toLowerCase();
  if (["upcoming", "tba", "unreleased", "announced", "planned",
    "in production", "post production"].includes(status)) return false;
  const date = String(snapshot.releaseDate || "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(date) && todayKey && date > todayKey) {
    return false;
  }
  return true;
}
function isForYouCandidate(candidate, mediaTypeId, todayKey) {
  const snapshot = candidate?.snapshot;
  if (!snapshot || !isReleasedForYou(snapshot, todayKey)) return false;
  if (mediaTypeId === "anime" && !isMainSeasonSnapshot(snapshot)) {
    return false;
  }
  return true;
}
// FOR_YOU_PURE_END

/* ============================================================
   3.3 itens 139/142 — ordem das temporadas no "Pra você" e
   no "Me surpreenda": nunca pular temporada. Um anime só é
   recomendável/sorteável se for o começo da cadeia (sem
   temporada principal anterior) ou se a temporada principal
   imediatamente anterior já estiver CONCLUÍDA na lista da
   pessoa. Ex.: Code Geass 2ª não aparece ao lado da 1ª para
   quem ainda não assistiu a 1ª; visitante sem lista só
   recebe começo de cadeia (1ª temporada). Título que diz
   "2nd Season" mas cuja anterior não dá para confirmar na
   fonte fica fora — sem prova, não pula.
   A temporada anterior de cada título é guardada no aparelho
   por 30 dias para não consultar a Kitsu toda vez. */
// SEASON_ORDER_PURE_START
function seasonOrderEligible({ explicitSeason, previousId, completedIds }) {
  if (previousId) {
    return Boolean(completedIds && completedIds.has(String(previousId)));
  }
  // Sem anterior na cadeia: só entra se não se declarar
  // temporada 2+ no próprio título.
  return !explicitSeason || explicitSeason <= 1;
}
// SEASON_ORDER_PURE_END
const SEASON_PREVIOUS_CACHE_KEY = "animstar.seasonPrevious.v1";
const seasonPreviousMemory = new Map();
function loadSeasonPreviousCache() {
  try {
    return JSON.parse(localStorage.getItem(SEASON_PREVIOUS_CACHE_KEY) || "{}") || {};
  } catch { return {}; }
}
function saveSeasonPreviousCache(cache) {
  try {
    const entries = Object.entries(cache)
      .sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, 600);
    localStorage.setItem(SEASON_PREVIOUS_CACHE_KEY,
      JSON.stringify(Object.fromEntries(entries)));
  } catch { /* cache só nesta visita */ }
}
/* Id da temporada principal imediatamente anterior (atravessa
   especial/mini/filme), ou null se é o começo da cadeia.
   undefined = não deu para confirmar (rede) — quem chama
   trata como "não mostrar", para nunca pular temporada. */
async function fetchPreviousMainSeasonId(snapshot) {
  const id = String(snapshot?.externalId || "");
  if (!id) return undefined;
  if (seasonPreviousMemory.has(id)) return seasonPreviousMemory.get(id);
  const cache = loadSeasonPreviousCache();
  const cached = cache[id];
  if (cached && Date.now() - (cached.at || 0) < 30 * 24 * 60 * 60 * 1000) {
    seasonPreviousMemory.set(id, cached.previousId || null);
    return cached.previousId || null;
  }
  let previousId;
  try {
    const entries = await fetchAnimeRelationEntries(id);
    const previous = await resolveMainSeasonNeighbor(id, "previous", entries);
    previousId = previous ? String(previous.snapshot.externalId) : null;
  } catch {
    return undefined; // sem confirmação: não guarda, não mostra
  }
  seasonPreviousMemory.set(id, previousId);
  cache[id] = { at: Date.now(), previousId };
  saveSeasonPreviousCache(cache);
  return previousId;
}
function completedAnimeIds() {
  const ids = new Set();
  myItems.forEach((item) => {
    if (item.media_type === "anime" && item.source === "kitsu"
        && item.status === "completed") {
      ids.add(String(item.external_id));
    }
  });
  return ids;
}
/* Filtra candidatos de anime pela ordem das temporadas, em
   lotes pequenos para não travar nem inundar a Kitsu. */
async function filterBySeasonOrder(candidates) {
  const completedIds = completedAnimeIds();
  const eligible = [];
  const queue = [...(candidates || [])];
  async function worker() {
    while (queue.length) {
      const candidate = queue.shift();
      const snapshot = candidate?.snapshot;
      if (!snapshot?.externalId) continue;
      const explicit = explicitSeasonFromTitles(snapshotTitleList(snapshot));
      if (explicit && explicit.season <= 1) {
        eligible.push(candidate);
        continue;
      }
      const previousId = await fetchPreviousMainSeasonId(snapshot);
      if (previousId === undefined) continue; // sem prova, fora
      if (seasonOrderEligible({
        explicitSeason: explicit?.season || null,
        previousId,
        completedIds,
      })) {
        eligible.push(candidate);
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
  // Mantém a ordem original (relevância/peso) dos candidatos.
  const order = new Map((candidates || []).map((c, i) => [c, i]));
  return eligible.sort((a, b) => order.get(a) - order.get(b));
}
// V12_PURE_END

/* Gêneros navegáveis. Anime: categorias da Kitsu (filter
   [categories]=slug, conferido ao vivo — combina com a
   temporada; filter[genres] não combina). Série/filme:
   gêneros oficiais da TMDB em pt-BR (listas de gêneros da TMDB); os de
   série que a TMDB não traduz ganham nome em português aqui. */
const ANIME_GENRES = [
  ["action", "Ação"], ["adventure", "Aventura"], ["comedy", "Comédia"],
  ["drama", "Drama"], ["fantasy", "Fantasia"], ["romance", "Romance"],
  ["science-fiction", "Ficção científica"], ["slice-of-life", "Cotidiano"],
  ["horror", "Terror"], ["mystery", "Mistério"], ["thriller", "Suspense"],
  ["psychological", "Psicológico"], ["sports", "Esportes"],
  ["supernatural", "Sobrenatural"], ["mecha", "Mecha"], ["music", "Música"],
  ["historical", "Histórico"], ["school-life", "Escolar"], ["magic", "Magia"],
  ["military", "Militar"], ["martial-arts", "Artes marciais"],
  ["super-power", "Superpoderes"], ["space", "Espaço"], ["crime", "Crime"],
  ["family", "Família"], ["isekai", "Isekai"], ["shounen", "Shounen"],
  ["shoujo", "Shoujo"], ["seinen", "Seinen"], ["josei", "Josei"],
  ["kids", "Infantil"], ["vampire", "Vampiros"], ["samurai", "Samurai"],
].map(([slug, name]) => ({ id: slug, name }));
const TMDB_MOVIE_GENRES = [
  [28, "Ação"], [12, "Aventura"], [16, "Animação"], [35, "Comédia"],
  [80, "Crime"], [99, "Documentário"], [18, "Drama"], [10751, "Família"],
  [14, "Fantasia"], [36, "História"], [27, "Terror"], [10402, "Música"],
  [9648, "Mistério"], [10749, "Romance"], [878, "Ficção científica"],
  [53, "Suspense"], [10752, "Guerra"], [37, "Faroeste"],
].map(([id, name]) => ({ id: String(id), name }));
const TMDB_SERIES_GENRES = [
  [10759, "Ação e aventura"], [16, "Animação"], [35, "Comédia"],
  [80, "Crime"], [99, "Documentário"], [18, "Drama"], [10751, "Família"],
  [10762, "Infantil"], [9648, "Mistério"], [10763, "Notícias"],
  [10764, "Reality show"], [10765, "Ficção científica e fantasia"],
  [10766, "Novela"], [10767, "Talk show"], [10768, "Guerra e política"],
  [37, "Faroeste"],
].map(([id, name]) => ({ id: String(id), name }));
/* Nomes em inglês que a TMDB devolve nos detalhes de série. */
const TMDB_GENRE_PT = {
  "Action & Adventure": "Ação e aventura",
  "Sci-Fi & Fantasy": "Ficção científica e fantasia",
  "Kids": "Infantil", "News": "Notícias", "Reality": "Reality show",
  "Soap": "Novela", "Talk": "Talk show", "War & Politics": "Guerra e política",
  "Thriller": "Suspense",
};
function genresForType(mediaTypeId) {
  if (mediaTypeId === "series") return TMDB_SERIES_GENRES;
  if (mediaTypeId === "movie") return TMDB_MOVIE_GENRES;
  return ANIME_GENRES;
}
function genreNameFor(mediaTypeId, genreId) {
  const found = genresForType(mediaTypeId)
    .find((genre) => String(genre.id) === String(genreId));
  return found ? found.name : null;
}
function tmdbGenreNames(mediaTypeId, genreIds) {
  return (genreIds || [])
    .map((id) => genreNameFor(mediaTypeId, id))
    .filter(Boolean);
}

/* ---------- Tempo assistido (estimativa) ----------
   Unidades vistas × duração de cada unidade:
   - anime: episódios × duração média (episodeLength da Kitsu);
   - série: episódios (somando as temporadas) × duração média
     do episódio (TMDB; estimativa — ver fetchTmdbDetail);
   - filme: 1 × duração do filme (runtime da TMDB).
   A duração fica guardada no item da lista na coluna
   episode_duration_minutes (SQL v2) e, para séries, os
   episódios de cada temporada em season_counts (SQL v5).
   Antes dos SQLs, buscamos na fonte e guardamos em cache no
   navegador, para tudo funcionar sem esperar. */
const DURATION_CACHE_KEY = "animstar.durations.v1";
const SEASON_COUNTS_CACHE_KEY = "animstar.seasonCounts.v1";
const META_CACHE_KEY = "animstar.meta.v2"; // gêneros + classificação (v2: texto enxuto da classificação, correções 31/33)
const metaCache = new Map(); // "fonte:id" → { genres, ageRating, ageFull }
let genresColumnAvailable = null; // null = ainda não sabemos (SQL v6)
const durationCache = new Map(); // "fonte:id" → minutos | null
const seasonCountsCache = new Map(); // "tmdb:id" → [eps T1, eps T2, ...]
let durationColumnAvailable = null; // null = ainda não sabemos
let seasonCountsColumnAvailable = null; // idem (SQL v5)
let watchedEpisodesColumnAvailable = null; // idem (SQL v10, item 60)

const durationCacheKey = (source, externalId) => `${source}:${externalId}`;

function loadDurationCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(DURATION_CACHE_KEY) || "{}");
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    Object.entries(raw).forEach(([id, entry]) => {
      if (!entry || entry.at <= cutoff) return;
      // Cache antigo era só de anime, com a chave = id da Kitsu.
      durationCache.set(id.includes(":") ? id : `kitsu:${id}`, entry.minutes ?? null);
    });
    const rawMeta = JSON.parse(localStorage.getItem(META_CACHE_KEY) || "{}");
    Object.entries(rawMeta).forEach(([id, entry]) => {
      if (entry && entry.at > cutoff) {
        metaCache.set(id, {
          genres: Array.isArray(entry.genres) ? entry.genres : null,
          ageRating: entry.ageRating || null,
          ageFull: entry.ageFull || null,
          ageChecked: Boolean(entry.ageChecked),
        });
      }
    });
    const rawCounts = JSON.parse(localStorage.getItem(SEASON_COUNTS_CACHE_KEY) || "{}");
    Object.entries(rawCounts).forEach(([id, entry]) => {
      if (entry && entry.at > cutoff && Array.isArray(entry.counts)) {
        seasonCountsCache.set(id, entry.counts);
      }
    });
  } catch { /* cache é só um atalho; sem ele, busca de novo */ }
}

function saveSeasonCountsCache() {
  try {
    const raw = {};
    seasonCountsCache.forEach((counts, id) => { raw[id] = { counts, at: Date.now() }; });
    localStorage.setItem(SEASON_COUNTS_CACHE_KEY, JSON.stringify(raw));
  } catch { /* idem */ }
}

function saveMetaCache() {
  try {
    const raw = {};
    metaCache.forEach((meta, id) => { raw[id] = { ...meta, at: Date.now() }; });
    localStorage.setItem(META_CACHE_KEY, JSON.stringify(raw));
  } catch { /* cache é só um atalho */ }
}

/* Gêneros/classificação de um item: banco (SQL v6) → cache. */
function itemGenres(item) {
  if (Array.isArray(item?.genres) && item.genres.length) return item.genres;
  return metaCache.get(durationCacheKey(item.source, item.external_id))?.genres || null;
}
function itemAgeRating(item) {
  if (item?.age_rating) return { label: item.age_rating, full: null };
  const cached = metaCache.get(durationCacheKey(item.source, item.external_id));
  return cached?.ageRating ? { label: cached.ageRating, full: cached.ageFull } : null;
}
function rememberItemMeta(source, externalId, { genres = null, age = null } = {}) {
  const key = durationCacheKey(source, externalId);
  const current = metaCache.get(key) || { genres: null, ageRating: null, ageFull: null };
  if (genres?.length) current.genres = genres;
  if (age?.label) { current.ageRating = age.label; current.ageFull = age.full || null; }
  metaCache.set(key, current);
  saveMetaCache();
  return current;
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

/* Episódios de cada temporada de uma série: [T1, T2, ...]
   (especiais/temporada 0 ficam fora do progresso). Vem da
   coluna season_counts (SQL v5) ou do cache do aparelho. */
function itemSeasonCounts(item) {
  const saved = item?.season_counts;
  if (Array.isArray(saved) && saved.length && saved.every((n) => Number(n) >= 0)) {
    return saved.map(Number);
  }
  return seasonCountsCache.get(durationCacheKey(item.source, item.external_id)) || null;
}

// PROGRESS_PURE_START
/* Quantos episódios a pessoa viu numa série, a partir de
   temporada + episódio dentro da temporada. Sem os tamanhos
   das temporadas, conta só o episódio da temporada atual
   (subconta até a TMDB responder — o site busca e corrige). */
function seriesWatchedEpisodes({ currentSeason, currentEpisode, seasonCounts, totalEpisodes, status }) {
  if (status === "completed" && totalEpisodes) return totalEpisodes;
  const season = Math.max(1, Number(currentSeason) || 1);
  const episode = Math.max(0, Number(currentEpisode) || 0);
  if (!Array.isArray(seasonCounts) || !seasonCounts.length) return episode;
  let watched = 0;
  for (let s = 1; s < season; s += 1) watched += Number(seasonCounts[s - 1]) || 0;
  const cap = Number(seasonCounts[season - 1]);
  watched += Number.isFinite(cap) && cap > 0 ? Math.min(episode, cap) : episode;
  return totalEpisodes ? Math.min(watched, totalEpisodes) : watched;
}

/* Mantém temporada/episódio dentro dos limites reais. */
function normalizeSeriesProgress(season, episode, seasonCounts, totalSeasons) {
  const maxSeason = Math.max(1, Number(totalSeasons) || (seasonCounts?.length || 1));
  const nextSeason = Math.min(Math.max(1, Math.trunc(Number(season) || 1)), maxSeason);
  let nextEpisode = Math.max(0, Math.trunc(Number(episode) || 0));
  const cap = Array.isArray(seasonCounts) ? Number(seasonCounts[nextSeason - 1]) : NaN;
  if (Number.isFinite(cap) && cap >= 0) nextEpisode = Math.min(nextEpisode, cap);
  return { season: nextSeason, episode: nextEpisode };
}

/* Um episódio a mais/menos, atravessando a fronteira da
   temporada (fim da T1 → T2 E1; T2 E0 − 1 → T1 penúltimo). */
function stepSeriesProgress(season, episode, delta, seasonCounts, totalSeasons) {
  const maxSeason = Math.max(1, Number(totalSeasons) || (seasonCounts?.length || 1));
  let s = Math.min(Math.max(1, Number(season) || 1), maxSeason);
  let e = Math.max(0, Number(episode) || 0);
  const capOf = (n) => {
    const cap = Array.isArray(seasonCounts) ? Number(seasonCounts[n - 1]) : NaN;
    return Number.isFinite(cap) && cap >= 0 ? cap : null;
  };
  if (delta > 0) {
    const cap = capOf(s);
    if (cap !== null && e >= cap && s < maxSeason) { s += 1; e = 1; }
    else e += 1;
  } else if (delta < 0) {
    if (e > 0) e -= 1;
    else if (s > 1) {
      s -= 1;
      const cap = capOf(s);
      e = cap !== null ? Math.max(0, cap - 1) : 0;
    }
  }
  return normalizeSeriesProgress(s, e, seasonCounts, totalSeasons);
}

/* ---------- Progresso por temporada/episódio (v22, item 60) ----------
   watched_episodes é um mapa { "6": [1, 2, 3], ... } com os
   episódios marcados de cada temporada — temporadas
   independentes: dá para ter a 6ª inteira sem a 1ª.
   null/ausente = modelo antigo (temporada + episódio atuais,
   linear); objeto (mesmo vazio) = modelo novo, e é ele quem
   manda na contagem. Sem dupla contagem: um modelo OU outro. */
function isWatchedMap(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/* Limpa o mapa: temporadas/episódios inteiros positivos, sem
   repetir, ordenados e dentro do tamanho da temporada quando
   ele é conhecido. */
function normalizeWatchedMap(map, seasonCounts = null) {
  const clean = {};
  if (!isWatchedMap(map)) return clean;
  Object.entries(map).forEach(([seasonKey, episodes]) => {
    const season = Math.trunc(Number(seasonKey));
    if (!Number.isInteger(season) || season < 1 || !Array.isArray(episodes)) return;
    const cap = Array.isArray(seasonCounts) ? Number(seasonCounts[season - 1]) : NaN;
    const set = new Set();
    episodes.forEach((episode) => {
      const n = Math.trunc(Number(episode));
      if (Number.isInteger(n) && n >= 1
          && (!Number.isFinite(cap) || cap <= 0 || n <= cap)) set.add(n);
    });
    if (set.size) clean[String(season)] = [...set].sort((a, b) => a - b);
  });
  return clean;
}

function countWatchedMap(map) {
  if (!isWatchedMap(map)) return 0;
  return Object.values(map).reduce(
    (sum, episodes) => sum + (Array.isArray(episodes) ? episodes.length : 0), 0);
}

/* Mapa equivalente ao progresso antigo (linear): temporadas
   anteriores inteiras + episódios 1..atual da temporada atual.
   É a ponte de migração — ninguém perde progresso ao marcar
   o primeiro episódio pelo modelo novo. Concluído pelo modelo
   antigo vira todas as temporadas inteiras. */
function legacyWatchedMap({ currentSeason, currentEpisode, seasonCounts, status }) {
  const map = {};
  const counts = Array.isArray(seasonCounts) ? seasonCounts : [];
  if (status === "completed" && counts.length) {
    counts.forEach((cap, index) => {
      const total = Math.max(0, Math.trunc(Number(cap) || 0));
      if (total) map[String(index + 1)] =
        Array.from({ length: total }, (_, i) => i + 1);
    });
    return map;
  }
  const season = Math.max(1, Math.trunc(Number(currentSeason) || 1));
  const episode = Math.max(0, Math.trunc(Number(currentEpisode) || 0));
  for (let n = 1; n < season; n += 1) {
    const cap = Math.max(0, Math.trunc(Number(counts[n - 1]) || 0));
    if (cap) map[String(n)] = Array.from({ length: cap }, (_, i) => i + 1);
  }
  if (episode > 0) {
    const cap = Number(counts[season - 1]);
    const upTo = Number.isFinite(cap) && cap > 0 ? Math.min(episode, cap) : episode;
    if (upTo > 0) map[String(season)] =
      Array.from({ length: upTo }, (_, i) => i + 1);
  }
  return map;
}

/* Mapa atual do item: o salvo, ou o equivalente ao progresso
   antigo quando ele ainda não usa o modelo novo. */
function itemWatchedMap(item) {
  if (isWatchedMap(item?.watched_episodes)) {
    return normalizeWatchedMap(item.watched_episodes, itemSeasonCounts(item));
  }
  return legacyWatchedMap({
    currentSeason: item?.current_season,
    currentEpisode: item?.current_episode,
    seasonCounts: itemSeasonCounts(item),
    status: item?.status,
  });
}

function toggleEpisodeInMap(map, season, episode) {
  const next = normalizeWatchedMap(map);
  const key = String(season);
  const set = new Set(next[key] || []);
  if (set.has(episode)) set.delete(episode);
  else set.add(episode);
  if (set.size) next[key] = [...set].sort((a, b) => a - b);
  else delete next[key];
  return next;
}

function setSeasonInMap(map, season, episodeCount, watched) {
  const next = normalizeWatchedMap(map);
  const key = String(season);
  const total = Math.max(0, Math.trunc(Number(episodeCount) || 0));
  if (watched && total) {
    next[key] = Array.from({ length: total }, (_, i) => i + 1);
  } else {
    delete next[key];
  }
  return next;
}

/* Progresso linear até (temporada, episódio) preservando as
   temporadas posteriores já marcadas — usado pelos controles
   antigos de temporada/episódio para não apagar marcações
   independentes de temporadas seguintes. */
function linearMapUpTo(map, season, episode, seasonCounts) {
  const counts = Array.isArray(seasonCounts) ? seasonCounts : [];
  let next = normalizeWatchedMap(map, counts);
  for (let n = 1; n < season; n += 1) {
    const cap = Math.max(0, Math.trunc(Number(counts[n - 1]) || 0));
    if (cap) next = setSeasonInMap(next, n, cap, true);
  }
  const cap = Number(counts[season - 1]);
  const upTo = Number.isFinite(cap) && cap > 0 ? Math.min(episode, cap) : episode;
  next = upTo > 0
    ? { ...next, [String(season)]: Array.from({ length: upTo }, (_, i) => i + 1) }
    : setSeasonInMap(next, season, 0, false);
  return normalizeWatchedMap(next, counts);
}

function fullWatchedMap(seasonCounts) {
  const map = {};
  (Array.isArray(seasonCounts) ? seasonCounts : []).forEach((cap, index) => {
    const total = Math.max(0, Math.trunc(Number(cap) || 0));
    if (total) map[String(index + 1)] =
      Array.from({ length: total }, (_, i) => i + 1);
  });
  return map;
}

/* Temporada/episódio "atuais" derivados do mapa: o episódio
   marcado mais avançado (para os controles antigos e o card
   continuarem fazendo sentido). Nada marcado = T1 Ep. 0. */
function furthestFromMap(map) {
  let season = 1;
  let episode = 0;
  Object.entries(normalizeWatchedMap(map)).forEach(([seasonKey, episodes]) => {
    const n = Number(seasonKey);
    const last = episodes[episodes.length - 1] || 0;
    if (n > season || (n === season && last > episode)) {
      season = n;
      episode = last;
    }
  });
  return { season, episode };
}
// PROGRESS_PURE_END

/* Unidades assistidas do item: episódios (anime/série) ou
   1 filme assistido. É a base do tempo e da atividade. */
function episodesWatched(item) {
  if (item.media_type === "movie") return item.status === "completed" ? 1 : 0;
  if (item.media_type === "series") {
    // Modelo novo (v22): episódios marcados por temporada.
    // Objeto presente (mesmo vazio) manda; null = modelo antigo.
    if (isWatchedMap(item.watched_episodes)) {
      return countWatchedMap(
        normalizeWatchedMap(item.watched_episodes, itemSeasonCounts(item)));
    }
    return seriesWatchedEpisodes({
      currentSeason: item.current_season,
      currentEpisode: item.current_episode,
      seasonCounts: itemSeasonCounts(item),
      totalEpisodes: item.total_episodes,
      status: item.status,
    });
  }
  const current = item.current_episode || 0;
  if (item.status === "completed" && item.total_episodes && current < item.total_episodes) {
    return item.total_episodes;
  }
  return current;
}

function itemDurationMinutes(item) {
  const saved = Number(item.episode_duration_minutes);
  if (Number.isFinite(saved) && saved > 0) return saved;
  const cached = durationCache.get(durationCacheKey(item.source, item.external_id));
  return cached && cached > 0 ? cached : null;
}

/* Minutos estimados neste item, ou null se a duração é desconhecida. */
function itemWatchMinutes(item) {
  const watched = episodesWatched(item);
  if (!watched) return 0;
  const duration = itemDurationMinutes(item);
  return duration ? watched * duration : null;
}

function isMissingColumnError(error) {
  const message = String(error?.message || "");
  return error?.code === "PGRST204" || error?.code === "42703" ||
    /episode_duration_minutes|season_counts|genres|age_rating|list_visibility|parent_id|watched_episodes|show_in_ranking|bio|featured_medal_ids|set_featured_medals/.test(message) && /column|schema cache/i.test(message);
}

function isMissingTableError(error) {
  const message = String(error?.message || "");
  return error?.code === "PGRST205" || error?.code === "42P01" ||
    error?.code === "PGRST202" ||
    (error?.status === 404 && /comments|comment_likes|watch_activity|friendships|profile_favorites|set_profile_favorite|move_profile_favorite|watch_time_ranking|follows|crossover_scores|crossover_daily_results|hall_of_fame|my_ranking_position|profile_social_counts|record_crossover_result|my_crossover_record|notifications|user_blocks|comment_reports|delete_my_account|search_people|notify_crossover_challenge|user_list_item_tags|set_list_item_tags|relation|table|schema cache/i.test(message));
}

/* Garante duração (e, p/ série, episódios por temporada) dos
   itens: banco → cache do aparelho → fonte (Kitsu em lote p/
   anime; detalhe da TMDB p/ série/filme). Se as colunas já
   existirem, grava de volta para não buscar de novo. */
const itemMetaTried = new Set();
async function ensureItemDurations(items) {
  const list = items || [];
  const needsMeta = (item) => {
    const watched = episodesWatched(item) > 0 || item.status === "completed";
    if (watched && (!itemGenres(item) || !itemAgeRating(item))) return true;
    if (item.media_type === "series") {
      return !itemSeasonCounts(item) || !itemDurationMinutes(item);
    }
    return episodesWatched(item) > 0 && !itemDurationMinutes(item);
  };
  const missing = list.filter((item) =>
    needsMeta(item) &&
    // Série sem os tamanhos das temporadas busca mesmo se a
    // duração já estiver em cache (ex.: SQL v5 ainda não rodou
    // e o cache do aparelho foi limpo).
    (!durationCache.has(durationCacheKey(item.source, item.external_id))
      || (item.media_type === "series" && !itemSeasonCounts(item))
      || ((episodesWatched(item) > 0 || item.status === "completed")
        && (!itemGenres(item) || !itemAgeRating(item)))) &&
    !itemMetaTried.has(itemKey(item.media_type, item.source, item.external_id))
  );
  missing.forEach((item) =>
    itemMetaTried.add(itemKey(item.media_type, item.source, item.external_id)));

  const missingAnime = missing.filter((item) => item.source === "kitsu");
  for (let start = 0; start < missingAnime.length; start += 20) {
    const chunk = missingAnime.slice(start, start + 20);
    const ids = chunk.map((item) => String(item.external_id)).join(",");
    try {
      const { items: entries, included } = await fetchAnimePage({
        "filter[id]": ids,
        include: "genres",
        "fields[anime]": "canonicalTitle,episodeLength,episodeCount,ageRating,ageRatingGuide",
        "fields[genres]": "name",
        "page[limit]": "20",
      });
      const genreNames = new Map((included || [])
        .filter((entry) => entry.type === "genres")
        .map((entry) => [String(entry.id), entry.attributes?.name]));
      const found = new Map(entries.map((entry) => [String(entry.id), entry]));
      chunk.forEach((item) => {
        const entry = found.get(String(item.external_id));
        const attrs = entry?.attributes || {};
        const minutes = Number(attrs?.episodeLength);
        durationCache.set(durationCacheKey(item.source, item.external_id),
          Number.isFinite(minutes) && minutes > 0 ? minutes : null);
        const genres = (entry?.relationships?.genres?.data || [])
          .map((rel) => genreNames.get(String(rel.id)))
          .filter(Boolean)
          .map((name) => GENRE_PT[name] || name);
        rememberItemMeta(item.source, item.external_id, {
          genres: genres.length ? genres : null,
          age: classifyAnimeAge(attrs.ageRating, attrs.ageRatingGuide),
        });
      });
    } catch {
      chunk.forEach((item) =>
        durationCache.set(durationCacheKey(item.source, item.external_id), null));
    }
  }

  const missingTmdb = missing.filter((item) => item.source === "tmdb");
  for (const item of missingTmdb) {
    try {
      const detail = await fetchTmdbDetail(MEDIA_TYPES[item.media_type], item.external_id);
      applyTmdbMetaToItem(item, detail);
    } catch {
      durationCache.set(durationCacheKey(item.source, item.external_id), null);
    }
  }
  if (missing.length) { saveDurationCache(); saveSeasonCountsCache(); }

  // Backfill silencioso no banco (só colunas que já existem).
  if (currentUser() && (durationColumnAvailable !== false
      || seasonCountsColumnAvailable !== false || genresColumnAvailable !== false)) {
    for (const item of list) {
      if (!item.id) continue;
      const patch = {};
      if (!item.episode_duration_minutes && itemDurationMinutes(item)
          && durationColumnAvailable !== false) {
        patch.episode_duration_minutes = itemDurationMinutes(item);
      }
      if (item.media_type === "series" && !item.season_counts && itemSeasonCounts(item)
          && seasonCountsColumnAvailable !== false) {
        patch.season_counts = itemSeasonCounts(item);
      }
      if (item.media_type !== "anime") {
        if (!item.total_episodes && item._metaTotalEpisodes) patch.total_episodes = item._metaTotalEpisodes;
        if (!item.total_seasons && item._metaTotalSeasons) patch.total_seasons = item._metaTotalSeasons;
      }
      if (genresColumnAvailable !== false) {
        if (!item.genres && itemGenres(item)) patch.genres = itemGenres(item);
        if (!item.age_rating && itemAgeRating(item)) patch.age_rating = itemAgeRating(item).label;
      }
      if (!Object.keys(patch).length) continue;
      try {
        await restFetch(`/rest/v1/user_list_items?id=eq.${item.id}`, {
          method: "PATCH",
          body: patch,
        });
        Object.assign(item, patch);
        if ("episode_duration_minutes" in patch) durationColumnAvailable = true;
        if ("season_counts" in patch) seasonCountsColumnAvailable = true;
        if ("genres" in patch || "age_rating" in patch) genresColumnAvailable = true;
      } catch (error) {
        if (isMissingColumnError(error)) {
          // SQL v2/v5 ainda não rodou: o cache segura tudo.
          if (/season_counts/.test(String(error?.message || ""))) seasonCountsColumnAvailable = false;
          else if (/genres|age_rating/.test(String(error?.message || ""))) genresColumnAvailable = false;
          else durationColumnAvailable = false;
          // Tenta de novo sem a coluna que falta, uma vez.
          const retry = { ...patch };
          delete retry.season_counts;
          delete retry.episode_duration_minutes;
          delete retry.genres;
          delete retry.age_rating;
          if (Object.keys(retry).length) {
            try {
              await restFetch(`/rest/v1/user_list_items?id=eq.${item.id}`, {
                method: "PATCH", body: retry,
              });
              Object.assign(item, retry);
            } catch { /* tenta numa próxima visita */ }
          }
          continue;
        }
        break; // rede etc.: tenta de novo numa próxima visita
      }
    }
  }
}

/* Copia os metadados da TMDB para um item/snapshot: duração
   (média do episódio ou do filme), totais e temporadas. */
function applyTmdbMetaToItem(item, detail) {
  if (!detail) return;
  if (detail.episodeDurationMinutes) {
    durationCache.set(durationCacheKey(item.source, item.external_id),
      detail.episodeDurationMinutes);
  } else if (!durationCache.has(durationCacheKey(item.source, item.external_id))) {
    durationCache.set(durationCacheKey(item.source, item.external_id), null);
  }
  if (detail.seasonCounts?.length) {
    seasonCountsCache.set(durationCacheKey(item.source, item.external_id), detail.seasonCounts);
    if (!item.season_counts) item.season_counts = detail.seasonCounts;
  }
  rememberItemMeta(item.source, item.external_id, {
    genres: detail.genres?.length ? detail.genres : null,
    age: detail.ageRating || null,
  });
  if (detail.totalEpisodes) item._metaTotalEpisodes = detail.totalEpisodes;
  if (detail.totalSeasons) item._metaTotalSeasons = detail.totalSeasons;
  saveDurationCache();
  saveSeasonCountsCache();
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

function posterCandidatesFromAttrs(attrs, { largeFirst = false } = {}) {
  const poster = attrs?.posterImage || {};
  const cover = attrs?.coverImage || {};
  // Capa grande (detalhes): pôster maior primeiro, capa larga
  // (coverImage) só como último recurso — ela é paisagem e
  // cortava/esticava na página do título (v27 item 98).
  const urls = largeFirst
    ? [poster.large, poster.original, poster.medium, poster.small,
       poster.tiny, cover.large, cover.small, cover.original]
    : [poster.medium, poster.small, poster.large, poster.tiny, poster.original,
       cover.large, cover.small, cover.tiny, cover.original];
  return [...new Set(urls.filter(Boolean))];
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
/* Selo de classificação indicativa ao lado do pôster
   (canto inferior esquerdo, discreto e legível). Sem
   classificação conhecida, nenhum selo é inventado. */
function createAgeBadge(age) {
  if (!age?.label) return null;
  const badge = document.createElement("span");
  badge.className = "age-badge";
  badge.textContent = age.label;
  badge.title = age.full
    ? `Classificação indicativa: ${age.full}`
    : `Classificação indicativa: ${age.label}`;
  badge.setAttribute("aria-label", badge.title);
  return badge;
}
function attachAgeBadge(wrap, age) {
  if (!wrap || !age?.label) return;
  wrap.querySelector(".age-badge")?.remove();
  const badge = createAgeBadge(age);
  if (badge) wrap.appendChild(badge);
}

/* Classificação de série/filme sob demanda: as listas da
   TMDB não trazem classificação, então buscamos só quando o
   card aparece na tela (1 chamada leve por título, com
   cache de 30 dias no aparelho — inclusive "sem selo"). */
const ageBadgeQueue = [];
let ageBadgeActive = 0;
const ageBadgeObserver = typeof IntersectionObserver !== "undefined"
  ? new IntersectionObserver((records) => {
      records.forEach((record) => {
        if (!record.isIntersecting) return;
        ageBadgeObserver.unobserve(record.target);
        const job = record.target._ageBadgeJob;
        if (job) { ageBadgeQueue.push(job); pumpAgeBadgeQueue(); }
      });
    }, { rootMargin: "200px" })
  : null;
function pumpAgeBadgeQueue() {
  while (ageBadgeActive < 4 && ageBadgeQueue.length) {
    const job = ageBadgeQueue.shift();
    ageBadgeActive += 1;
    job().catch(() => {}).finally(() => {
      ageBadgeActive -= 1;
      pumpAgeBadgeQueue();
    });
  }
}
async function fetchTmdbAgeRating(mediaType, externalId) {
  const cached = metaCache.get(durationCacheKey("tmdb", externalId));
  if (cached && (cached.ageRating || cached.ageChecked)) {
    return cached.ageRating
      ? { label: cached.ageRating, full: cached.ageFull }
      : null;
  }
  let age = null;
  if (mediaType.id === "movie") {
    const data = await tmdbFetch(`movie/${encodeURIComponent(externalId)}/release_dates`);
    const byCountry = (code) => (data.results || [])
      .filter((row) => row.iso_3166_1 === code)
      .flatMap((row) => (row.release_dates || []).map((entry) => entry.certification));
    age = pickTmdbCertification(byCountry("BR"), byCountry("US"));
  } else {
    const data = await tmdbFetch(`tv/${encodeURIComponent(externalId)}/content_ratings`);
    const byCountry = (code) => (data.results || [])
      .filter((row) => row.iso_3166_1 === code)
      .map((row) => row.rating);
    age = pickTmdbCertification(byCountry("BR"), byCountry("US"));
  }
  const key = durationCacheKey("tmdb", externalId);
  const current = metaCache.get(key) || { genres: null, ageRating: null, ageFull: null };
  current.ageRating = age?.label || null;
  current.ageFull = age?.full || null;
  current.ageChecked = true;
  metaCache.set(key, current);
  saveMetaCache();
  return age;
}
function lazyAgeBadge(wrap, snapshot, mediaType) {
  if (!wrap) return;
  if (snapshot.ageRating?.label) { attachAgeBadge(wrap, snapshot.ageRating); return; }
  const cached = metaCache.get(durationCacheKey(mediaType.source, snapshot.externalId));
  if (cached?.ageRating) {
    attachAgeBadge(wrap, { label: cached.ageRating, full: cached.ageFull });
    return;
  }
  if (cached?.ageChecked) return; // já sabemos: sem selo
  const job = async () => {
    // O card pode ainda estar entrando na grade quando o
    // observador dispara: espera um instante e confere de novo.
    if (!wrap.isConnected) {
      await new Promise((resolve) => setTimeout(resolve, 80));
      if (!wrap.isConnected) return;
    }
    try {
      let age = null;
      if (mediaType.source === "tmdb") {
        age = await fetchTmdbAgeRating(mediaType, snapshot.externalId);
      } else {
        const response = await fetch(
          `${KITSU_API}/${encodeURIComponent(snapshot.externalId)}?fields[anime]=ageRating,ageRatingGuide`,
          { headers: { Accept: "application/vnd.api+json" } }
        );
        if (response.ok) {
          const json = await response.json();
          const attrs = json.data?.attributes || {};
          age = classifyAnimeAge(attrs.ageRating, attrs.ageRatingGuide);
          const key = durationCacheKey("kitsu", snapshot.externalId);
          const current = metaCache.get(key) || { genres: null, ageRating: null, ageFull: null };
          current.ageRating = age?.label || null;
          current.ageFull = age?.full || null;
          current.ageChecked = true;
          metaCache.set(key, current);
          saveMetaCache();
        }
      }
      if (age && wrap.isConnected) {
        snapshot.ageRating = age;
        attachAgeBadge(wrap, age);
      }
    } catch { /* sem selo, sem quebrar o card */ }
  };
  if (ageBadgeObserver) {
    wrap._ageBadgeJob = job;
    ageBadgeObserver.observe(wrap);
  } else {
    ageBadgeQueue.push(job);
    pumpAgeBadgeQueue();
  }
}

function createPosterWrap({ title, candidates = [], onOpen = null, large = false, ageRating = null, refreshCandidates = null }) {
  const wrap = document.createElement("div");
  wrap.className = large ? "card__poster-wrap detail__poster-wrap" : "card__poster-wrap";
  let urls = [...new Set((candidates || []).filter(Boolean))];
  let index = 0;
  let refreshed = false;

  function showGenerated() {
    wrap.replaceChildren(generatedCover(title));
  }
  function tryNext() {
    if (index >= urls.length) {
      // v27 item 99: URL assinada da Kitsu expira (~15 min) —
      // antes de desistir, busca capas frescas uma vez.
      if (refreshCandidates && !refreshed) {
        refreshed = true;
        Promise.resolve(refreshCandidates()).then((fresh) => {
          const freshUrls = [...new Set((fresh || []).filter(Boolean))]
            .filter((url) => !urls.includes(url));
          if (freshUrls.length && wrap.isConnected !== false) {
            urls = freshUrls;
            index = 0;
            tryNext();
            if (ageRating?.label) attachAgeBadge(wrap, ageRating);
          } else {
            showGenerated();
            if (ageRating?.label) attachAgeBadge(wrap, ageRating);
          }
        }).catch(() => {
          showGenerated();
          if (ageRating?.label) attachAgeBadge(wrap, ageRating);
        });
        return;
      }
      showGenerated();
      return;
    }
    const img = document.createElement("img");
    img.className = "card__poster";
    img.alt = `Capa de ${title}`;
    img.loading = large ? "eager" : "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("load", () => {
      // Imagem "quebrada" de 1px conta como falha: tenta a próxima.
      if (img.naturalWidth <= 1) {
        index += 1;
        tryNext();
        if (ageRating?.label) attachAgeBadge(wrap, ageRating);
      }
    }, { once: true });
    img.addEventListener("error", () => {
      index += 1;
      tryNext();
      if (ageRating?.label) attachAgeBadge(wrap, ageRating);
    }, { once: true });
    img.src = urls[index];
    wrap.replaceChildren(img);
  }
  tryNext();
  if (ageRating?.label) attachAgeBadge(wrap, ageRating);

  if (!onOpen) return wrap;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "card__poster-btn";
  button.setAttribute("aria-label", `Ver detalhes de ${title}`);
  button.appendChild(wrap);
  button.addEventListener("click", onOpen);
  return button;
}

/* v28 item 115 — capa fresca/reserva para TODAS as telas.
   Quando as URLs do card falham (assinada expirada, capa
   removida da fonte), busca de novo na fonte e, no anime,
   acrescenta a capa oficial do MAL antes da capa gerada. */
async function freshPosterCandidates(snapshot, mediaType, { large = false } = {}) {
  if (!snapshot?.externalId || !mediaType) return [];
  if (mediaType.id === "anime") {
    let candidates = [];
    try {
      const response = await fetch(
        `${KITSU_API}/${encodeURIComponent(snapshot.externalId)}?fields[anime]=posterImage,coverImage`,
        { headers: { Accept: "application/vnd.api+json" } });
      if (response.ok) {
        const json = await response.json();
        candidates = posterCandidatesFromAttrs(
          json.data?.attributes || {}, { largeFirst: large });
      }
    } catch { /* tenta o MAL abaixo */ }
    const mal = await fetchMalAnime(snapshot.externalId).catch(() => null);
    if (mal?.picture) candidates.push(mal.picture);
    return [...new Set(candidates.filter(Boolean))];
  }
  const detail = await fetchTmdbDetail(mediaType, snapshot.externalId)
    .catch(() => null);
  return detail?.posterCandidates || [];
}
function posterRefreshFor(snapshot, mediaType, { large = false } = {}) {
  return () => freshPosterCandidates(snapshot, mediaType, { large })
    .catch(() => []);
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
let listTypeFilter = "all"; // all | anime | series | movie
let listRatingFilter = 0; // 0 qualquer, -1 sem nota, 7/8/9/10 mínima
let listGenreFilter = "all";
let listTagFilter = "all"; // 3.3 item 148: etiqueta escolhida ("all" = todas)
let listSearchQuery = "";
let listCompactMode = (() => { try { return localStorage.getItem("animstar.listCompact.v1") === "1"; } catch { return false; } })();
const LIST_BATCH_SIZE = 48;
let listShownCount = LIST_BATCH_SIZE;
let listMoreObserver = null;
let listEnrichSignature = "";
let listSortVersion = 0;
let listVisibleCache = { key: "", visible: null };
function resetListBatch() { listShownCount = LIST_BATCH_SIZE; }
let pendingAdd = null; // { snapshot, mediaType } aguardando login
let pendingOpenList = false;
let pendingOpenStats = false;
let pendingOpenProfile = false;
let pendingOpenSettings = false;
let pendingOpenFriends = false;
let authHashCaptured = false; // voltou do link de confirmação de e-mail
let sessionRestored = false; // restoreSession terminou (evita corrida com o resumo do nível)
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
    user: data.user
      ? { id: data.user.id, email: data.user.email, created_at: data.user.created_at || null }
      : null,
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

/* Renova o token se ele estiver vencido ou perto de vencer.
   Single-flight: várias chamadas ao mesmo tempo (restaurar a
   sessão, resumo do nível, lista...) compartilham UMA renovação.
   O refresh_token do Supabase é de uso único — renovar em
   paralelo com o mesmo token fazia uma das chamadas falhar e
   podia derrubar a sessão boa que a outra tinha acabado de salvar. */
let sessionRefreshPromise = null;
async function ensureFreshSession({ force = false } = {}) {
  if (!session) return false;
  const now = Math.floor(Date.now() / 1000);
  if (!force && session.expires_at && session.expires_at - now > 60) return true;
  if (!session.refresh_token) return false;
  if (sessionRefreshPromise) return sessionRefreshPromise;
  const refreshToken = session.refresh_token;
  const previousUser = session.user;
  sessionRefreshPromise = (async () => {
    try {
      const data = await supabaseFetch("/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        body: { refresh_token: refreshToken },
      });
      const renewed = sessionFromAuthResponse(data);
      if (!renewed) return false;
      if (!renewed.user) renewed.user = previousUser;
      // Só grava se ninguém trocou a sessão no meio do caminho
      // (ex.: a pessoa entrou com outra conta enquanto renovava).
      if (session && session.refresh_token === refreshToken) saveSession(renewed);
      return true;
    } catch {
      return false;
    } finally {
      sessionRefreshPromise = null;
    }
  })();
  return sessionRefreshPromise;
}

/* Chamada ao banco (PostgREST) já logado; tenta renovar 1x se der 401. */
async function restFetch(path, options = {}) {
  await ensureFreshSession();
  try {
    return await supabaseFetch(path, { ...options, useAuth: true });
  } catch (error) {
    if (error.status === 401 && session?.refresh_token) {
      // Token recusado mesmo "dentro do prazo" (revogado/expirado
      // no servidor): força uma renovação de verdade e tenta 1x.
      const renewed = await ensureFreshSession({ force: true }).catch(() => false);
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
  // Nunca usa o começo do e-mail como nome (rodada de
  // segurança v16): o perfil é público e isso expunha um
  // pedaço do e-mail de quem nunca personalizou a conta.
  return (
    myProfile?.display_name?.trim() ||
    myProfile?.username ||
    "Estrela ANIMSTAR"
  );
}

/* Dono do site (moderação): marca is_admin no perfil, ligada
   só pelo painel do Supabase (SQL v8). Antes do SQL v8, o
   campo não existe e isto é simplesmente false. */
function isAdmin() {
  return myProfile?.is_admin === true;
}

/* Conta nova nasce com @ neutro "estrela_xxxxxx" (SQL v8);
   o perfil convida a personalizar. */
function hasNeutralUsername() {
  return /^estrela_[0-9a-f]{8}$/.test(myProfile?.username || "");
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
  document.body.classList.toggle("is-logged-in", Boolean(user));
  if (typeof syncOwnerOnlineButton === "function") syncOwnerOnlineButton();
  const greeting = document.getElementById("home-greeting");
  const greetingSub = document.getElementById("home-greeting-sub");
  if (greeting) {
    const hour = new Date().getHours();
    const hello = hour < 5 ? "Boa madrugada" : hour < 12 ? "Bom dia"
      : hour < 18 ? "Boa tarde" : "Boa noite";
    const first = profileDisplayName().split(" ")[0];
    greeting.textContent = `${hello}, ${first} 🌙`;
    greeting.hidden = !user;
    if (greetingSub) greetingSub.hidden = !user;
  }
  const chip = document.getElementById("user-chip");
  const button = document.getElementById("auth-top");
  if (user) {
    const info = myLevelInfo();
    const texts = document.createElement("span");
    texts.className = "user-chip__texts";
    const name = document.createElement("span");
    name.className = "user-chip__name";
    name.textContent = profileDisplayName();
    if (info) name.appendChild(createLevelEmoji(user.id, info));
    texts.appendChild(name);
    if (info) {
      const bar = document.createElement("span");
      bar.className = "user-chip__level-bar";
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-label", info.nextName
        ? `Nível ${info.name}: progresso até ${info.nextName}`
        : `Nível ${info.name} (máximo)`);
      bar.setAttribute("aria-valuemin", "0");
      bar.setAttribute("aria-valuemax", "100");
      bar.setAttribute("aria-valuenow", String(Math.round(info.progress * 100)));
      const fill = document.createElement("span");
      fill.style.width = `${Math.max(3, Math.round(info.progress * 100))}%`;
      bar.appendChild(fill);
      texts.appendChild(bar);
    }
    chip.replaceChildren(createAvatar(), texts);
    chip.title = info
      ? `Meu perfil · nível ${info.number} — ${info.name}${info.nextName ? ` (faltam ~${Math.ceil(info.hoursToNext).toLocaleString("pt-BR")}h para ${info.nextName})` : ""}`
      : "Meu perfil";
    chip.setAttribute("aria-label",
      `Abrir meu perfil (${profileDisplayName()}${info ? `, nível ${info.name}` : ""})`);
    chip.hidden = false;
    if (sessionRestored && !info && !levelSummaryCache.has(user.id) && !levelSummaryPending.has(user.id)) {
      ensureLevelInfos([user.id]).then(() => updateAuthUI()).catch(() => {});
    }
    button.textContent = "Sair";
    button.className = "btn btn--ghost btn--small";
  } else {
    chip.hidden = true;
    chip.replaceChildren();
    button.textContent = "Entrar";
    button.className = "btn btn--amber btn--small";
  }
  const bell = document.getElementById("notificacoes-btn");
  if (bell) bell.hidden = !user;
  if (!user) updateNotificationBadges(0);
  const drawerLabel = document.getElementById("drawer-auth-label");
  if (drawerLabel) drawerLabel.textContent = user ? "Sair" : "Entrar";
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
let pendingBannerDataUrl = undefined;
let pendingBannerFile = null; // arquivo escolhido, p/ reajustar a posição (v27 item 95)
let pendingBannerPosition = 50; // 0 = topo da imagem, 100 = base
/* v27 (item 101): tema de cor do perfil removido a pedido do
   Sizau — tudo no padrão espacial para todo mundo. A coluna
   theme_color antiga é ignorada aqui e limpa pelo SQL v15. */
function paintProfileBanner(el, url) {
  if (!el) return;
  el.replaceChildren();
  el.classList.toggle("has-banner", Boolean(url));
  if (url) { const img = document.createElement("img"); img.src = url; img.alt = ""; img.addEventListener("error", () => { el.classList.remove("has-banner"); img.remove(); }, { once: true }); el.appendChild(img); }
}


/* ---------- Perfil v12: membro desde, recentes, notas, gêneros ---------- */
function memberSinceLabel() {
  const raw = myProfile?.created_at || currentUser()?.created_at;
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    day: "numeric", month: "long", year: "numeric",
  }).format(date);
  return `✦ Membro desde ${formatted}`;
}

/* Itens normalizados p/ recentes/notas/gêneros. lastAt:
   última atividade registrada; sem registro, término
   informado ou última atualização do item. */
function normalizedMyItems(activities = []) {
  const lastActivity = new Map();
  (activities || []).forEach((row) => {
    const when = row.created_at || row.activity_date;
    if (!when) return;
    const current = lastActivity.get(row.list_item_id);
    if (!current || String(when) > String(current)) {
      lastActivity.set(row.list_item_id, when);
    }
  });
  return [...myItems.values()].map((item) => ({
    item,
    mediaType: item.media_type,
    title: item.title_snapshot,
    status: item.status,
    rating: item.rating,
    watched: episodesWatched(item),
    genres: itemGenres(item),
    lastAt: lastActivity.get(item.id)
      || item.finished_at || item.updated_at || item.created_at || null,
  }));
}

function formatAverage(value) {
  return value === null || value === undefined
    ? "—"
    : `★ ${value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
}

/* Médias separadas por tipo, clicáveis: abrem o quadro. */
function buildRatingAveragesBox(normalized) {
  const stats = ratingStatsByType(normalized);
  const box = document.createElement("div");
  box.className = "profile-box";
  const title = document.createElement("h3");
  title.className = "profile-box__title";
  title.textContent = "★ Minhas avaliações";
  box.appendChild(title);
  const row = document.createElement("div");
  row.className = "rating-averages";
  Object.values(MEDIA_TYPES).forEach((type) => {
    const bucket = stats[type.id];
    const button = document.createElement("button");
    button.type = "button";
    button.className = "rating-average";
    button.setAttribute("aria-label",
      `Abrir quadro de avaliações de ${type.label.toLowerCase()}`);
    const label = document.createElement("span");
    label.className = "rating-average__label";
    label.textContent = type.label;
    const value = document.createElement("span");
    value.className = "rating-average__value";
    value.textContent = bucket.count ? formatAverage(bucket.average) : "sem notas";
    const hint = document.createElement("span");
    hint.className = "rating-average__hint";
    hint.textContent = bucket.count
      ? `${bucket.count} ${bucket.count === 1 ? "título avaliado" : "títulos avaliados"} · toque p/ ver`
      : "toque p/ ver o quadro";
    button.append(label, value, hint);
    button.addEventListener("click", () => openRatingsBoard(type.id));
    row.appendChild(button);
  });
  box.appendChild(row);
  const note = document.createElement("p");
  note.className = "profile-box__note";
  note.textContent = "Médias separadas por tipo — toque numa média para abrir o quadro com a distribuição das notas de 1 a 10.";
  box.appendChild(note);
  return box;
}

/* Gêneros mais assistidos (regra escrita na tela). */
function buildTopGenresBox(normalized, { limit = 3, expandable = false } = {}) {
  const all = topGenres(normalized, 999);
  const { watchedTitles, unknownTitles } = all;
  let ranked = all.ranked.slice(0, limit);
  const box = document.createElement("div");
  box.className = "profile-box";
  const title = document.createElement("h3");
  title.className = "profile-box__title";
  title.textContent = "🎭 Gêneros mais assistidos";
  box.appendChild(title);
  if (!ranked.length) {
    const note = document.createElement("p");
    note.className = "profile-box__note";
    note.textContent = watchedTitles
      ? "Ainda não consegui os gêneros dos títulos que você assistiu — abra a página deles ou tente de novo em instantes."
      : "Assista a algum anime, série ou filme e seus gêneros favoritos aparecem aqui.";
    box.appendChild(note);
    return box;
  }
  const max = ranked[0].count;
  const list = document.createElement("ul");
  list.className = "genre-rank";
  const paintRows = (rows) => {
    list.replaceChildren();
    rows.forEach(({ genre, count }) => {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.className = "genre-rank__name";
    name.textContent = genre;
    const bar = document.createElement("span");
    bar.className = "genre-rank__bar";
    const fill = document.createElement("span");
    fill.style.width = `${Math.max(8, Math.round((count / max) * 100))}%`;
    bar.appendChild(fill);
    const value = document.createElement("span");
    value.className = "genre-rank__count";
    value.textContent = `${count} ${count === 1 ? "título" : "títulos"}`;
    li.append(name, bar, value);
    list.appendChild(li);
    });
  };
  paintRows(ranked);
  box.appendChild(list);
  if (expandable && all.ranked.length > limit) {
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "btn btn--ghost btn--small";
    toggle.textContent = `Expandir e ver todos os ${all.ranked.length} gêneros ▾`;
    let expanded = false;
    toggle.addEventListener("click", () => {
      expanded = !expanded;
      paintRows(expanded ? all.ranked : all.ranked.slice(0, limit));
      toggle.textContent = expanded
        ? "Mostrar só o top 5 ▴"
        : `Expandir e ver todos os ${all.ranked.length} gêneros ▾`;
    });
    box.appendChild(toggle);
  }
  const note = document.createElement("p");
  note.className = "profile-box__note";
  note.textContent =
    "Como conta: cada título que você já começou ou terminou soma 1 para cada gênero dele (gêneros da Kitsu/TMDB)."
    + (unknownTitles
      ? ` ${unknownTitles} ${unknownTitles === 1 ? "título ficou" : "títulos ficaram"} de fora por a fonte não informar os gêneros.`
      : "");
  box.appendChild(note);
  return box;
}

/* 5 assistidos recentemente, misturados, com capas. */
function buildRecentBox(normalized) {
  const recent = recentWatched(normalized, 5);
  const box = document.createElement("div");
  box.className = "profile-box";
  const title = document.createElement("h3");
  title.className = "profile-box__title";
  title.textContent = "🕐 Assistidos recentemente";
  box.appendChild(title);
  if (!recent.length) {
    const note = document.createElement("p");
    note.className = "profile-box__note";
    note.textContent = "Marque episódios ou um filme como visto e os últimos aparecem aqui, com as capas.";
    box.appendChild(note);
    return box;
  }
  const row = document.createElement("div");
  row.className = "recent-row";
  recent.forEach(({ item }) => {
    const mediaType = MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime;
    const snapshot = snapshotFromListItem(item);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "recent-card";
    button.setAttribute("aria-label",
      `Ver detalhes de ${item.title_snapshot} (${mediaType.singular})`);
    const poster = createPosterWrap({
      title: item.title_snapshot,
      candidates: snapshot.posterCandidates,
      ageRating: snapshot.ageRating,
      refreshCandidates: posterRefreshFor(snapshot, mediaType),
    });
    lazyAgeBadge(poster, snapshot, mediaType);
    const name = document.createElement("span");
    name.className = "recent-card__title";
    name.textContent = item.title_snapshot;
    const type = document.createElement("span");
    type.className = "recent-card__type";
    type.textContent = mediaType.singular;
    button.append(poster, name, type);
    button.addEventListener("click", () => openDetail(snapshot, mediaType));
    row.appendChild(button);
  });
  box.appendChild(row);
  const note = document.createElement("p");
  note.className = "profile-box__note";
  note.textContent = "Pela última atividade registrada; título antigo sem registro usa a data de término ou a última atualização.";
  box.appendChild(note);
  return box;
}

let profileExtrasToken = 0;
async function renderProfileExtras() {
  const achievementsBox = document.getElementById("perfil-conquistas");
  const recentBox = document.getElementById("perfil-recentes");
  const ratingsBox = document.getElementById("perfil-avaliacoes");
  const genresBox = document.getElementById("perfil-generos");
  if (!recentBox || !currentUser()) return;
  const token = ++profileExtrasToken;
  const paint = (activities) => {
    if (token !== profileExtrasToken || currentView !== "profile") return;
    const normalized = normalizedMyItems(activities || []);
    if (achievementsBox) {
      achievementsBox.replaceChildren(buildAchievementsBox(
        achievementStatsFromItems([...myItems.values()], activities || null, myProfile?.created_at || currentUser()?.created_at),
        { own: true }));
    }
    recentBox.replaceChildren(buildRecentBox(normalized));
    ratingsBox.replaceChildren(buildRatingAveragesBox(normalized));
    genresBox.replaceChildren(buildTopGenresBox(normalized, { limit: 3 }));
  };
  paint(myActivities || []);
  try {
    if (!myItemsLoaded) await loadMyItems();
    await ensureItemDurations([...myItems.values()]).catch(() => {});
    const activities = await fetchActivities().catch(() => null);
    paint(activities || []);
  } catch { /* quadro já pintado com o que havia */ }
}

/* Quadro de avaliações: distribuição 1–10 por tipo + títulos. */
function openRatingsBoard(focusType = null) {
  const content = document.getElementById("ratings-content");
  const normalized = normalizedMyItems(myActivities || []);
  const stats = ratingStatsByType(normalized);
  content.replaceChildren();
  const types = Object.values(MEDIA_TYPES)
    .sort((a, b) => (b.id === focusType) - (a.id === focusType));
  types.forEach((type) => {
    const bucket = stats[type.id];
    const section = document.createElement("section");
    section.className = "ratings-type";
    const heading = document.createElement("h3");
    heading.className = "ratings-type__title";
    heading.textContent = bucket.count
      ? `${type.label} — média ${formatAverage(bucket.average)} (${bucket.count} ${bucket.count === 1 ? "título" : "títulos"})`
      : `${type.label} — sem notas ainda`;
    section.appendChild(heading);
    if (bucket.count) {
      const max = Math.max(...bucket.distribution, 1);
      const dist = document.createElement("ul");
      dist.className = "ratings-dist";
      for (let note = 10; note >= 1; note -= 1) {
        const count = bucket.distribution[note - 1];
        const li = document.createElement("li");
        const label = document.createElement("span");
        label.className = "ratings-dist__label";
        label.textContent = `★ ${note}`;
        const bar = document.createElement("span");
        bar.className = "genre-rank__bar";
        const fill = document.createElement("span");
        fill.style.width = count ? `${Math.max(6, Math.round((count / max) * 100))}%` : "0%";
        bar.appendChild(fill);
        const value = document.createElement("span");
        value.className = "genre-rank__count";
        value.textContent = String(count);
        li.append(label, bar, value);
        dist.appendChild(li);
      }
      section.appendChild(dist);
      const list = document.createElement("ul");
      list.className = "ratings-titles";
      bucket.rated.slice(0, 12).forEach(({ item, rating }) => {
        const li = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ratings-title-btn";
        const name = document.createElement("span");
        name.textContent = item.title_snapshot;
        const value = document.createElement("strong");
        value.textContent = `★ ${Number(rating).toLocaleString("pt-BR")}`;
        button.append(name, value);
        button.addEventListener("click", () =>
          openDetail(snapshotFromListItem(item), MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime));
        li.appendChild(button);
        list.appendChild(li);
      });
      section.appendChild(list);
      if (bucket.rated.length > 12) {
        const more = document.createElement("p");
        more.className = "profile-box__note";
        more.textContent = `…e mais ${bucket.rated.length - 12} títulos avaliados na sua lista.`;
        section.appendChild(more);
      }
    } else {
      const note = document.createElement("p");
      note.className = "profile-box__note";
      note.textContent = `Dê nota de 1 a 10 para ${type.label.toLowerCase()} na Minha lista e a distribuição aparece aqui.`;
      section.appendChild(note);
    }
    content.appendChild(section);
  });
  openModal("ratings");
  setTimeout(() => document.getElementById("ratings-close").focus(), 50);
}
function closeRatingsBoard() {
  closeModal("ratings");
}
function setupRatings() {
  document.getElementById("ratings-close").addEventListener("click", closeRatingsBoard);
  document.getElementById("ratings-ok").addEventListener("click", closeRatingsBoard);
  document.getElementById("ratings-modal").addEventListener("click", (event) => {
    if (event.target.id === "ratings-modal") closeRatingsBoard();
  });
}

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
  const profileNameEl = document.getElementById("perfil-nome-exibicao");
  profileNameEl.textContent = profileDisplayName();
  const ownLevel = myLevelInfo();
  if (ownLevel) profileNameEl.appendChild(createLevelEmoji(user.id, ownLevel));
  const ownSeal = accountAnniversarySeal(myProfile?.created_at || user.created_at);
  if (ownSeal) profileNameEl.appendChild(ownSeal);
  document.getElementById("perfil-username-exibicao").textContent =
    `@${myProfile?.username || "—"}`;
  // v28: e-mail só aparece em Configurações (campo somente
  // leitura), nunca no perfil limpo nem para outras pessoas.
  const member = memberSinceLabel();
  const memberEl = document.getElementById("perfil-membro-desde");
  memberEl.textContent = member || "";
  memberEl.hidden = !member;
  document.getElementById("perfil-email-input").value = user.email || "";
  document.getElementById("perfil-display-name").value = myProfile?.display_name || "";
  document.getElementById("perfil-username").value = myProfile?.username || "";
  document.getElementById("perfil-foto-remover").hidden = !previewUrl;
  const bannerUrl = pendingBannerDataUrl === undefined ? myProfile?.banner_url : pendingBannerDataUrl;
  paintProfileBanner(document.getElementById("perfil-banner"), bannerUrl);
  document.getElementById("perfil-capa-remover").hidden = !bannerUrl;
  const bannerPreview = document.getElementById("perfil-capa-preview");
  if (bannerPreview) {
    // v28 item 111: a prévia só aparece enquanto uma capa NOVA
    // está sendo escolhida/ajustada. Depois de salvar (ou ao
    // abrir Configurações), ela recolhe — nada de capa duplicada.
    const choosingBanner = Boolean(pendingBannerFile && pendingBannerDataUrl);
    bannerPreview.hidden = !choosingBanner;
    if (choosingBanner) {
      document.getElementById("perfil-capa-preview-img").src = pendingBannerDataUrl;
    }
    document.getElementById("perfil-capa-posicao-field").hidden = !choosingBanner;
    const posInput = document.getElementById("perfil-capa-posicao");
    if (document.activeElement !== posInput) posInput.value = String(pendingBannerPosition);
  }
  const bannerReady = Boolean(myProfile && "banner_url" in myProfile);
  document.getElementById("perfil-capa-hint").textContent = bannerReady
    ? "Imagem larga de fundo do seu perfil. Você vê a prévia e ajusta a posição antes de salvar; sem capa, fica o fundo espacial padrão."
    : "A capa liga depois da atualização do banco (SQL v14).";
  document.getElementById("perfil-visibilidade").value =
    normalizeListVisibility(myProfile?.list_visibility);
  document.getElementById("perfil-ranking").checked =
    myProfile?.show_in_ranking === true;
  // v29 itens 124/125: a bio mora só no perfil, em caixinha
  // de destaque entre os contadores e os Favoritos — ver e
  // editar aqui mesmo (saiu das Configurações).
  const bioReady = Boolean(myProfile && "bio" in myProfile);
  const bioText = bioReady ? String(myProfile.bio || "").trim() : "";
  const bioInput = document.getElementById("perfil-bio-input");
  const bioEditor = document.getElementById("perfil-bio-editor");
  const editingBio = bioEditor && !bioEditor.hidden;
  // Não apaga o que a pessoa está escrevendo agora.
  if (!editingBio && document.activeElement !== bioInput) bioInput.value = bioText;
  bioInput.disabled = !bioReady;
  document.getElementById("perfil-bio-salvar").disabled = !bioReady;
  document.getElementById("perfil-bio-editar").disabled = !bioReady;
  document.getElementById("perfil-bio-hint").textContent = bioReady
    ? "Até 160 caracteres. Aparece no seu perfil, para todo mundo."
    : "A bio liga depois da atualização do banco (SQL v11 ou v14).";
  const bioDisplay = document.getElementById("perfil-bio-display");
  if (bioDisplay) {
    bioDisplay.textContent = bioText
      || "Você ainda não escreveu sua bio. Toque em “Editar bio” e conte do seu jeito ✦";
    bioDisplay.classList.toggle("is-empty", !bioText);
  }
  updateBioCounter();
  const moderationBox = document.getElementById("perfil-moderacao");
  if (moderationBox) moderationBox.hidden = !isAdmin();
  if (myProfile?.is_suspended) {
    setProfileMessage("⏸️ Sua conta está suspensa pela moderação: comentar e seguir estão pausados. Sua lista continua sua.", false);
  }
  renderOwnSocialCounters();
  if (hasNeutralUsername()) {
    setProfileMessage(
      "✦ Sua conta nasceu com um nome temporário para proteger seu e-mail. "
      + "Escolha seu nome e seu @ em Configurações, do seu jeito!", true);
  }

  updateOnlineUI();
  renderAdminReports();
  renderAdminComments();
  renderOwnFavorites();
  renderProfileExtras();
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
    note.textContent = "Marque episódios ou filmes como vistos na sua lista e o tempo total aparece aqui.";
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
  const totalEpisodes = known
    .filter((row) => row.item.media_type !== "movie")
    .reduce((sum, row) => sum + episodesWatched(row.item), 0);
  const totalMovies = known.filter((row) => row.item.media_type === "movie").length;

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
    `${totalEpisodes === 1 ? "episódio visto" : "episódios vistos"} de animes e séries` +
    (totalMovies ? ` + ${totalMovies} ${totalMovies === 1 ? "filme assistido" : "filmes assistidos"}` : "") +
    `, pela duração média de cada título.` +
    (unknown ? ` ${unknown} ${unknown === 1 ? "título ficou" : "títulos ficaram"} de fora por a fonte não informar a duração.` : "");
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
    const typeLabel = (MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime).singular;
    detail.textContent = item.media_type === "movie"
      ? (duration ? `filme · ${formatWatchTime(duration)}` : "filme · duração não informada")
      : duration
        ? `${typeLabel} · ${episodesWatched(item).toLocaleString("pt-BR")} ep. × ~${duration} min`
        : `${typeLabel} · ${episodesWatched(item).toLocaleString("pt-BR")} ep. · duração não informada`;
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
  pendingBannerDataUrl = undefined;
  pendingBannerFile = null;
  pendingBannerPosition = 50;
  setProfileMessage(null);
  renderProfile();
  if (!myItemsLoaded) {
    loadMyItems().then(() => renderProfile()).catch(() => {});
  }
  if (!myProfile) {
    try {
      await loadMyProfile();
      renderProfile();
    } catch (error) {
      if (error?.status === 401) { expireSessionAndAskLogin(); return; }
      setProfileMessage("Não consegui carregar seu perfil agora. Verifique sua internet e tente de novo.");
    }
  }
}

function openSettings() {
  if (!currentUser()) {
    pendingOpenSettings = true;
    openAuthModal("login", "Entre ou crie sua conta grátis para abrir as Configurações.");
    return;
  }
  navigateTo({ name: "settings" });
}

/* v28 item 112: Configurações concentra a edição da conta.
   renderProfile() preenche os campos (mesmos ids de antes);
   o perfil em si fica limpo, como as outras pessoas veem. */
async function showSettingsView({ scroll = true } = {}) {
  hideAllViews();
  currentView = "settings";
  detailState = null;
  document.getElementById("configuracoes").hidden = false;
  updateHelpButton();
  updateDrawerActive();
  if (scroll) document.getElementById("configuracoes").scrollIntoView({ behavior: "smooth" });
  pendingAvatarDataUrl = undefined;
  pendingBannerDataUrl = undefined;
  pendingBannerFile = null;
  pendingBannerPosition = 50;
  setProfileMessage(null);
  renderProfile();
  if (!myProfile) {
    try {
      await loadMyProfile();
      renderProfile();
    } catch (error) {
      if (error?.status === 401) { expireSessionAndAskLogin(); return; }
      setProfileMessage("Não consegui carregar suas configurações agora. Verifique sua internet e tente de novo.");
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

async function compressBannerFile(file, position = 50) {
  if (!file.type.startsWith("image/")) throw new Error("Esse arquivo não é uma imagem. Escolha uma foto JPG ou PNG.");
  if (file.size > 12 * 1024 * 1024) throw new Error("Essa imagem é muito grande (mais de 12 MB). Escolha uma menor.");
  const bitmap = await createImageBitmap(file).catch(() => null);
  let source = bitmap;
  if (!source) {
    source = await new Promise((resolve, reject) => {
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Não consegui abrir essa imagem. Tente outra.")); };
      img.src = url;
    });
  }
  const ratio = 3; // capa larga 3:1
  let sw = source.width, sh = source.height;
  if (sw / sh > ratio) sw = Math.round(sh * ratio); else sh = Math.round(sw / ratio);
  const sx = (source.width - sw) / 2;
  const sy = Math.round((source.height - sh) * (Math.min(100, Math.max(0, position)) / 100));
  for (const [w, q] of [[1200, 0.8], [1000, 0.74], [800, 0.68], [640, 0.6]]) {
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = Math.round(w / ratio);
    canvas.getContext("2d").drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", q);
    if (dataUrl.length <= 260000) return dataUrl;
  }
  throw new Error("Não consegui comprimir essa capa o bastante. Tente outra imagem.");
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
  if (myProfile && "banner_url" in myProfile && pendingBannerDataUrl !== undefined) {
    patch.banner_url = pendingBannerDataUrl;
  }
  const visibility = document.getElementById("perfil-visibilidade").value;
  const visibilityColumnReady = Boolean(myProfile && "list_visibility" in myProfile);
  if (visibilityColumnReady) patch.list_visibility = normalizeListVisibility(visibility);
  const rankingColumnReady = Boolean(myProfile && "show_in_ranking" in myProfile);
  if (rankingColumnReady) {
    patch.show_in_ranking = document.getElementById("perfil-ranking").checked;
  }
  // v29: a bio NÃO entra aqui — ela só se edita no perfil.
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
    pendingBannerDataUrl = undefined;
    pendingBannerFile = null;
    updateAuthUI();
    renderProfile();
    rankingLoaded = false; // opt-in pode ter mudado: recarrega na home
    setProfileMessage(visibilityColumnReady && rankingColumnReady
      ? "Perfil salvo! ✦"
      : "Perfil salvo! ✦ Privacidade da lista e ranking ligam depois das atualizações do banco (SQL v7 e v10).", true);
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
  document.getElementById("configuracoes-voltar")?.addEventListener("click", () => goBackOrHome());
  document.getElementById("perfil-estatisticas").addEventListener("click", openStats);
  document.getElementById("perfil-bio-salvar").addEventListener("click", saveBio);
  document.getElementById("perfil-bio-editar").addEventListener("click", () => setBioEditorOpen(true));
  document.getElementById("perfil-bio-cancelar").addEventListener("click", () => setBioEditorOpen(false));
  document.getElementById("perfil-bio-input").addEventListener("input", updateBioCounter);
  document.getElementById("backup-json").addEventListener("click", () => exportBackup("json"));
  document.getElementById("backup-csv").addEventListener("click", () => exportBackup("csv"));
  document.getElementById("excluir-conta-btn").addEventListener("click", deleteMyAccount);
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
  document.getElementById("perfil-capa-input").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setProfileMessage(null);
    try {
      pendingBannerFile = file;
      pendingBannerPosition = 50;
      pendingBannerDataUrl = await compressBannerFile(file, pendingBannerPosition);
      renderProfile();
      setProfileMessage("Capa pronta! Confira a prévia, ajuste a posição se quiser e toque em “Salvar alterações”.", true);
    } catch (error) {
      setProfileMessage(error.message || "Não consegui usar essa capa. Tente outra imagem.");
    }
  });
  document.getElementById("perfil-capa-posicao").addEventListener("input", async (event) => {
    pendingBannerPosition = Number(event.target.value) || 0;
    if (!pendingBannerFile) return;
    try {
      pendingBannerDataUrl = await compressBannerFile(pendingBannerFile, pendingBannerPosition);
      paintProfileBanner(document.getElementById("perfil-banner"), pendingBannerDataUrl);
      const previewImg = document.getElementById("perfil-capa-preview-img");
      if (previewImg) previewImg.src = pendingBannerDataUrl;
    } catch { /* mantém a prévia anterior */ }
  });
  document.getElementById("perfil-capa-remover").addEventListener("click", () => {
    pendingBannerDataUrl = null;
    pendingBannerFile = null;
    renderProfile();
    setProfileMessage("Capa removida da prévia. Toque em “Salvar alterações” para confirmar.", true);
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
  setTimeout(() => document.getElementById("auth-email").focus({ preventScroll: true }), 50);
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
  sessionRestored = true;
  updateAuthUI();
  // Se vai abrir o modal de status, ele herda o passo do
  // histórico do modal de login (sem duplicar nem pular).
  closeAuthModal({ keepHistoryEntry: Boolean(pendingAdd) });
  showToast(welcomeMessage);
  restartPresence(); // agora conta como usuário logado
  await loadMyProfile().catch(() => {});
  await loadMyItems().catch(() => {});
  await loadFriendships(true).catch(() => {});
  refreshNotifications().catch(() => {});
  rankingLoaded = false; // colocação própria depende de quem logou
  mySocialCounts = null;
  refreshCardButtons();
  if (currentView === "home") loadRanking();
  if (detailState) {
    renderDetailListArea();
    renderDetailSeasons();
    renderComments();
  }
  if (pendingAdd) {
    const { snapshot, mediaType } = pendingAdd;
    pendingAdd = null;
    openStatusPicker(snapshot, mediaType);
  } else if (pendingOpenStats) {
    pendingOpenStats = false;
    openStats();
  } else if (pendingOpenSettings) {
    pendingOpenSettings = false;
    openSettings();
  } else if (pendingOpenProfile) {
    pendingOpenProfile = false;
    openProfile();
  } else if (pendingOpenList) {
    pendingOpenList = false;
    openMyList();
  } else if (pendingOpenFriends) {
    pendingOpenFriends = false;
    openFriends();
  } else if (currentView === "friends") {
    showFriendsView({ scroll: false });
  } else if (currentView === "publicProfile" && publicProfileData?.profile) {
    showPublicProfileView(publicProfileData.profile.username, { scroll: false });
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
      await onSignedIn("✦ Bem-vindo de volta ao ANIMSTAR!");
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
  myFavorites = null;
  expandedItems.clear();
  pendingAdd = null;
  pendingOpenList = false;
  pendingOpenStats = false;
  pendingOpenProfile = false;
  pendingOpenFriends = false;
  friendships = [];
  myFollows = []; myBlocks = []; blockedByMe = new Set();
  notificationsCache = []; updateNotificationBadges(0);
  friendshipsLoaded = false;
  friendsSearchResults = null;
  rankingLoaded = false;
  mySocialCounts = null;
  crossoverRecord = null;
  updateFriendsBadge();
  updateAuthUI();
  refreshCardButtons();
  restartPresence(); // volta a contar como visitante
  if (currentView === "friends") {
    showFriendsView({ scroll: false });
  } else if (currentView === "publicProfile" && publicProfileData?.profile) {
    showPublicProfileView(publicProfileData.profile.username, { scroll: false });
  } else if (["list", "profile", "stats"].includes(currentView)) {
    // Tela privada sem login não faz sentido: troca o passo
    // atual do histórico pela home (voltar não cai nela de novo).
    navigateTo({ name: "home" }, { replace: true });
  } else if (detailState) {
    renderDetailListArea();
    renderDetailSeasons();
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
    else if (activeModal === "ratings") closeRatingsBoard();
    else if (activeModal === "drawer") closeDrawer();
    else if (activeModal === "surprise") closeSurprise();
    else if (activeModal === "favorites") closeFavoritePicker();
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
  try {
    await restoreSessionInner();
  } finally {
    sessionRestored = true;
    updateAuthUI();
  }
}

async function restoreSessionInner() {
  const fromHash = authHashCaptured;
  if (!session) session = loadStoredSession();
  if (!session) {
    updateAuthUI();
    startPresence();
    return;
  }
  const tokenBefore = session.refresh_token;
  const fresh = await ensureFreshSession();
  if (!fresh && session?.refresh_token === tokenBefore
      && session.expires_at && session.expires_at < Math.floor(Date.now() / 1000)) {
    // Sessão vencida de verdade (e ninguém salvou uma nova no
    // meio do caminho): avisa com clareza em vez de o clique
    // simplesmente não responder.
    saveSession(null);
    updateAuthUI();
    startPresence();
    handleAuthRouteWithoutUser("Sua sessão expirou. Entre de novo para continuar de onde parou.");
    return;
  }
  if (!session.user) {
    try {
      const user = await supabaseFetch("/auth/v1/user", { useAuth: true });
      session.user = { id: user.id, email: user.email, created_at: user.created_at || null };
      saveSession(session);
    } catch {
      saveSession(null);
      updateAuthUI();
      startPresence();
      handleAuthRouteWithoutUser("Sua sessão expirou. Entre de novo para continuar de onde parou.");
      return;
    }
  }
  updateAuthUI();
  startPresence(); // identidade já conhecida: logado ou visitante
  if (fromHash) showToast("✦ E-mail confirmado! Você já está dentro do ANIMSTAR.");
  await loadMyProfile().catch(() => {});
  await loadMyItems().catch(() => {});
  await loadFriendships(true).catch(() => {});
  refreshCardButtons();
  // Se a pessoa abriu um link direto (detalhes/lista/perfil/
  // estatísticas), atualiza a tela agora que a conta carregou.
  if (currentView === "detail" && detailState) {
    renderDetailListArea();
    renderDetailSeasons();
    renderComments();
  } else if (currentView === "list") {
    renderMyList();
  } else if (currentView === "profile") {
    renderProfile();
  } else if (currentView === "stats") {
    showStatsView({ scroll: false });
  } else if (currentView === "friends") {
    showFriendsView({ scroll: false });
  } else if (currentView === "publicProfile" && publicProfileData?.profile) {
    showPublicProfileView(publicProfileData.profile.username, { scroll: false });
  }
}

/* ---------- Lista pessoal: carregar e desenhar ---------- */
async function loadMyItems() {
  if (!currentUser()) return;
  try {
    const rows = await restFetch(
      `/rest/v1/user_list_items?select=*&user_id=eq.${currentUser().id}&order=created_at.desc`
    );
    myItems = new Map(
      (rows || []).map((row) => [itemKey(row.media_type, row.source, row.external_id), row])
    );
    myItemsLoaded = true;
    // select=* traz a coluna nova quando o SQL v2 já rodou.
    if ((rows || []).some((row) => "episode_duration_minutes" in row)) {
      durationColumnAvailable = true;
    }
    if ((rows || []).some((row) => "season_counts" in row)) {
      seasonCountsColumnAvailable = true;
    }
    if ((rows || []).some((row) => "genres" in row || "age_rating" in row)) {
      genresColumnAvailable = true;
    }
    if ((rows || []).length) {
      watchedEpisodesColumnAvailable =
        rows.some((row) => "watched_episodes" in row);
    }
    updateAuthUI();
    loadMyTags().catch(() => {});
    ensureItemDurations([...myItems.values()])
      .then(() => {
        scheduleAchievementCheck();
        updateAuthUI();
        if (currentView === "list") renderMyList();
        if (currentView === "stats") showStatsView({ scroll: false });
        if (detailState) {
          renderDetailListArea();
          renderDetailSeasons();
        }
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
  if (currentUser()) updateAuthUI();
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

/* ---------- Adicionar à lista (modal de status) ----------
   Correção 29: "Já assisti" virou duas opções — "Assisti
   agora" (conta no Hoje) e "Já assisti faz tempo" (não conta
   hoje; abre datas opcionais Comecei em/Terminei em). O mesmo
   modal serve para adicionar um título novo e para concluir
   um item que já está na lista (existingItem + patch). */
let pickerTarget = null;
// { snapshot, mediaType, existingItem?, patch? }
let pickerRating = null; // nota escolhida na janelinha (v17, item 50)

/* Seletor de nota 1–10 reutilizável (janelinha de adicionar e
   página do título): tocar na nota marca; "sem nota" limpa. */
function createRatingPicker(initialRating, onChange) {
  let selected = initialRating === null || initialRating === undefined
    ? null : Number(initialRating);
  const wrap = document.createElement("div");
  wrap.className = "status-rating__buttons";
  wrap.setAttribute("role", "group");
  wrap.setAttribute("aria-label", "Escolher sua nota de 1 a 10");
  const buttons = [];
  const paint = () => buttons.forEach((button) => {
    const value = button.dataset.rating === "" ? null : Number(button.dataset.rating);
    const active = value === selected;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  const addButton = (label, value) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "status-rating__btn";
    button.dataset.rating = value === null ? "" : String(value);
    button.textContent = label;
    button.setAttribute("aria-label", value === null ? "Sem nota" : `Nota ${value} de 10`);
    button.addEventListener("click", () => {
      selected = value;
      paint();
      onChange(selected);
    });
    buttons.push(button);
    wrap.appendChild(button);
  };
  addButton("sem nota", null);
  for (let value = 1; value <= 10; value += 1) addButton(`★ ${value}`, value);
  paint();
  return wrap;
}

function renderStatusRating() {
  const box = document.getElementById("status-rating-buttons");
  if (!box) return;
  box.replaceChildren(
    ...createRatingPicker(pickerRating, (value) => { pickerRating = value; }).childNodes
  );
}

function completionDatePatch(completion) {
  if (completion?.when === "now") {
    return { finished_at: localDateKey(new Date()) };
  }
  if (completion?.when === "past") {
    return {
      started_at: completion.startedAt || null,
      finished_at: completion.finishedAt || null,
    };
  }
  return {};
}

function resetStatusPickerPanels() {
  // v28 item 114: opções e datas opcionais na mesma tela.
  document.getElementById("status-options").hidden = false;
  document.getElementById("completion-dates").hidden = false;
  const today = localDateKey(new Date());
  const started = document.getElementById("completion-started");
  const finished = document.getElementById("completion-finished");
  started.value = "";
  finished.value = "";
  started.max = today;
  finished.max = today;
  const message = document.getElementById("status-message");
  message.hidden = true;
  message.textContent = "";
}

function openStatusPicker(snapshot, mediaType,
  { existingItem = null, patch = null, initialRating = undefined } = {}) {
  pickerTarget = { snapshot, mediaType, existingItem, patch };
  pickerRating = initialRating !== undefined
    ? initialRating
    : (patch?.rating ?? existingItem?.rating ?? null);
  document.getElementById("status-title").textContent = existingItem
    ? "Quando você assistiu?"
    : `Onde ${mediaType.article === "uma" ? "essa" : "esse"} ${mediaType.singular} entra?`;
  document.getElementById("status-anime-name").textContent = snapshot.title;
  document.querySelectorAll("[data-add-status]").forEach((button) => {
    const choice = button.dataset.addStatus;
    const baseStatus = choice.startsWith("completed") ? "completed" : choice;
    button.hidden = existingItem
      ? !choice.startsWith("completed")
      : !mediaType.statuses.includes(baseStatus);
  });
  resetStatusPickerPanels();
  renderStatusRating();
  openModal("status");
}

function closeStatusPicker() {
  document.getElementById("status-modal").hidden = true;
  pickerTarget = null;
  pickerRating = null;
  resetStatusPickerPanels();
  closeModal("status");
}

/* v28 item 121: tudo que está no catálogo MAL/Kitsu é anime
   (inclusive estilo anime de outro país, ex.: Cyberpunk).
   Animação ocidental/norte-americana (ex.: Homem-Aranha no
   Aranhaverso) NUNCA é anime: entra como filme/série, sem
   aviso. O aviso só vale para animação JAPONESA vinda da
   TMDB, que duplicaria a obra da aba Animes. */
function needsAnimeWarning(snapshot, mediaType) {
  return mediaType.source === "tmdb"
    && (snapshot.genreIds || []).includes(16)
    && String(snapshot.originalLanguage || "").toLowerCase() === "ja"
    && !myItems.has(itemKey(mediaType.id, mediaType.source, snapshot.externalId));
}
function confirmJapaneseAnimation(snapshot, mediaType) {
  if (!needsAnimeWarning(snapshot, mediaType)) return true;
  const goAnime = window.confirm(
    `“${snapshot.title}” é um anime japonês. No ANIMSTAR, ele fica na aba Animes, para não duplicar a mesma obra.\n\n`
    + `OK = buscar em Animes · Cancelar = adicionar como ${mediaType.singular} mesmo assim`);
  if (goAnime) {
    showSearchResults(snapshot.title, { mediaTypeId: "anime" });
    return false;
  }
  return true;
}
async function requestAddToList(snapshot, mediaType) {
  if (!confirmJapaneseAnimation(snapshot, mediaType)) return;
  const saved = myItems.get(itemKey(mediaType.id, mediaType.source, snapshot.externalId));
  if (saved) {
    openMyList(saved);
    return;
  }
  if (!currentUser()) {
    pendingAdd = { snapshot, mediaType };
    openAuthModal("login", `Entre ou crie sua conta grátis para salvar “${snapshot.title}” na sua lista.`);
    return;
  }
  // Item 158: a mesma obra já pode estar na lista vinda de
  // outro catálogo (ex.: anime na lista, adicionando a série).
  const crossDup = await findCrossDuplicateForSnapshot(snapshot, mediaType)
    .catch(() => null);
  if (crossDup?.possible) {
    const typeLabel = MEDIA_TYPES[crossDup.item.media_type]?.singular
      || crossDup.item.media_type;
    const seeList = window.confirm(
      (crossDup.confident
        ? `Você já tem essa obra na lista: “${displayTitleForItem(crossDup.item)}” (${typeLabel}). Adicionar de novo duplicaria.`
        : `Parece que você já tem isso na lista: “${displayTitleForItem(crossDup.item)}” (${typeLabel}) — ${crossDup.reasons.join(", ")}.`)
      + "\n\nOK = ver na Minha lista · Cancelar = adicionar mesmo assim");
    if (seeList) {
      openMyList(crossDup.item);
      return;
    }
  }
  openStatusPicker(snapshot, mediaType);
}

/* Grava um título na lista (usado pelo modal e pela página de detalhes).
   Série/filme vindo de um card ainda não tem duração/totais:
   buscamos o detalhe na TMDB antes de gravar, para o progresso
   e o tempo já nascerem certos. */
async function addSnapshotToList(snapshot, mediaType, status, completion = null, rating = null) {
  if (mediaType.source === "tmdb" && !snapshot.metaLoaded) {
    try {
      const detail = await fetchTmdbDetail(mediaType, snapshot.externalId);
      enrichSnapshotFromTmdb(snapshot, detail);
    } catch {
      /* sem detalhe agora: grava o básico e completa depois */
    }
  }
  if (mediaType.id === "anime" && !snapshot.genres?.length) {
    try {
      const detail = await fetchAnimeDetail(snapshot.externalId);
      snapshot.genres = detail.genres.map((name) => GENRE_PT[name] || name);
      snapshot.ageRating = classifyAnimeAge(
        detail.attrs.ageRating, detail.attrs.ageRatingGuide) || snapshot.ageRating;
      if (!snapshot.episodeDurationMinutes && detail.attrs.episodeLength) {
        snapshot.episodeDurationMinutes = detail.attrs.episodeLength;
      }
      if (!snapshot.totalEpisodes && detail.attrs.episodeCount) {
        snapshot.totalEpisodes = detail.attrs.episodeCount;
      }
    } catch {
      /* sem detalhe agora: completa depois, sem inventar gênero */
    }
  }
  rememberItemMeta(mediaType.source, snapshot.externalId, {
    genres: snapshot.genres?.length ? snapshot.genres : null,
    age: snapshot.ageRating || null,
  });
  const lastSeasonEpisodes = snapshot.seasonCounts?.length
    ? snapshot.seasonCounts[snapshot.seasonCounts.length - 1]
    : null;
  const payload = {
    user_id: currentUser().id,
    media_type: mediaType.id,
    source: mediaType.source,
    external_id: String(snapshot.externalId),
    // Tetos do banco (SQL v8): título cortado em 500 e capa só
    // se couber — título de verdade nunca chega perto disso.
    title_snapshot: String(snapshot.title || "").slice(0, 500),
    // Só URL estável vai para o banco; a assinada da Kitsu expira.
    poster_url: isStableImageUrl(snapshot.poster)
      && snapshot.poster.length <= 2000 ? snapshot.poster : null,
    status,
    current_episode:
      mediaType.id === "movie" ? 0
      : status === "completed" && mediaType.id === "series" && lastSeasonEpisodes
        ? lastSeasonEpisodes
      : status === "completed" && snapshot.totalEpisodes ? snapshot.totalEpisodes
      : 0,
    current_season:
      mediaType.id === "series"
        ? (status === "completed" && snapshot.totalSeasons ? snapshot.totalSeasons : 1)
        : null,
    total_episodes: snapshot.totalEpisodes || null,
    total_seasons: snapshot.totalSeasons || null,
    ...completionDatePatch(completion),
  };
  if (rating !== null && rating !== undefined) payload.rating = Number(rating);
  if (snapshot.episodeDurationMinutes) {
    payload.episode_duration_minutes = snapshot.episodeDurationMinutes;
    durationCache.set(durationCacheKey(mediaType.source, snapshot.externalId),
      snapshot.episodeDurationMinutes);
    saveDurationCache();
  }
  if (snapshot.genres?.length) {
    payload.genres = snapshot.genres.slice(0, 30)
      .map((genre) => String(genre).slice(0, 80));
  }
  if (snapshot.ageRating?.label) {
    payload.age_rating = String(snapshot.ageRating.label).slice(0, 100);
  }
  if (mediaType.id === "series" && status === "completed"
      && snapshot.seasonCounts?.length
      && watchedEpisodesColumnAvailable !== false) {
    payload.watched_episodes = fullWatchedMap(snapshot.seasonCounts);
  }
  if (snapshot.seasonCounts?.length) {
    payload.season_counts = snapshot.seasonCounts;
    seasonCountsCache.set(durationCacheKey(mediaType.source, snapshot.externalId),
      snapshot.seasonCounts);
    saveSeasonCountsCache();
  }
  let rows;
  // Colunas novas (SQL v2/v5) podem ainda não existir: tira a
  // que falta e tenta de novo — o cache do aparelho segura.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      rows = await restFetch("/rest/v1/user_list_items", {
        method: "POST",
        body: payload,
        prefer: "return=representation",
      });
      if ("episode_duration_minutes" in payload) durationColumnAvailable = true;
      if ("season_counts" in payload) seasonCountsColumnAvailable = true;
      if ("watched_episodes" in payload) watchedEpisodesColumnAvailable = true;
      if ("genres" in payload || "age_rating" in payload) genresColumnAvailable = true;
      break;
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      if (/watched_episodes/.test(String(error?.message || ""))
          && "watched_episodes" in payload) {
        watchedEpisodesColumnAvailable = false;
        delete payload.watched_episodes;
      } else if (/season_counts/.test(String(error?.message || "")) && "season_counts" in payload) {
        seasonCountsColumnAvailable = false;
        delete payload.season_counts;
      } else if (/genres/.test(String(error?.message || "")) && "genres" in payload) {
        genresColumnAvailable = false;
        delete payload.genres;
      } else if (/age_rating/.test(String(error?.message || "")) && "age_rating" in payload) {
        genresColumnAvailable = false;
        delete payload.age_rating;
      } else if ("episode_duration_minutes" in payload) {
        durationColumnAvailable = false;
        delete payload.episode_duration_minutes;
      } else {
        throw error;
      }
    }
  }
  const saved = Array.isArray(rows) ? rows[0] : payload;
  if (!saved.season_counts && snapshot.seasonCounts?.length) {
    saved.season_counts = snapshot.seasonCounts;
  }
  if (!saved.genres && snapshot.genres?.length) saved.genres = snapshot.genres;
  if (!saved.age_rating && snapshot.ageRating?.label) {
    saved.age_rating = snapshot.ageRating.label;
  }
  myItems.set(itemKey(mediaType.id, mediaType.source, snapshot.externalId), saved);
  myItemsLoaded = true;
  refreshCardButtons();
  if (detailState) {
    renderDetailListArea();
    renderDetailSeasons();
  }
  // Adicionar já como "Já assisti": "assisti agora" conta no
  // Hoje; "faz tempo" vira bloco (com as datas, se informadas)
  // e nunca conta como hoje. Sem a escolha (fluxos antigos),
  // vale a regra do salto grande.
  const watched = episodesWatched(saved);
  if (watched > 0) {
    recordEpisodeDelta(saved, watched, completion).catch(() => {});
  }
  scheduleAchievementCheck(1200);
  return saved;
}

async function savePickerChoice(status, completion = null) {
  if (!pickerTarget || !currentUser()) return;
  const { snapshot, mediaType, existingItem, patch } = pickerTarget;
  const buttons = document.querySelectorAll(
    "#status-modal button, #status-modal input");
  const message = document.getElementById("status-message");
  buttons.forEach((button) => { button.disabled = true; });
  message.hidden = true;
  try {
    if (existingItem) {
      const ok = await updateListItem(existingItem,
        { ...patch, status, rating: pickerRating, ...completionDatePatch(completion) },
        { completion });
      if (!ok) throw new Error("update-failed");
    } else {
      await addSnapshotToList(snapshot, mediaType, status, completion, pickerRating);
    }
    closeStatusPicker();
    showToast(completion?.when === "now"
      ? "✓ Assistido agora."
      : completion?.when === "past"
        ? "✓ Já assisti faz tempo."
        : `✓ Na lista: ${STATUS_LABELS[status]}.`);
  } catch (error) {
    console.error("ANIMSTAR: falha ao salvar pela escolha de status", error);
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

function readPastCompletionDates(startedId, finishedId, messageEl) {
  const startedAt = document.getElementById(startedId)?.value || null;
  const finishedAt = document.getElementById(finishedId)?.value || null;
  const today = localDateKey(new Date());
  const fail = (text) => {
    if (messageEl) {
      messageEl.textContent = text;
      messageEl.hidden = false;
    } else {
      showToast(text);
    }
    return null;
  };
  if (Boolean(startedAt) !== Boolean(finishedAt)) {
    return fail("Informe as duas datas ou deixe as duas em branco.");
  }
  if (startedAt && (startedAt > today || finishedAt > today)) {
    return fail("Essas datas ainda não chegaram.");
  }
  if (startedAt && startedAt > finishedAt) {
    return fail("O início não pode ser depois do fim.");
  }
  if (messageEl) messageEl.hidden = true;
  return { when: "past", startedAt, finishedAt };
}

function addToList(choice) {
  if (!pickerTarget || !currentUser()) return;
  if (choice === "completed-past") {
    // Uma escolha só: as datas já estão na mesma tela.
    const completion = readPastCompletionDates(
      "completion-started", "completion-finished",
      document.getElementById("status-message"));
    if (completion) savePickerChoice("completed", completion);
    return;
  }
  if (choice === "completed-now") {
    savePickerChoice("completed", { when: "now" });
    return;
  }
  savePickerChoice(choice);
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
  document.getElementById("series-sections").hidden = true;
  document.getElementById("movie-sections").hidden = true;
  document.getElementById("resultados").hidden = true;
  document.getElementById("resultados-voltar").hidden = true;
  document.getElementById("minha-lista").hidden = true;
  document.getElementById("anime-detalhes").hidden = true;
  document.getElementById("perfil").hidden = true;
  document.getElementById("configuracoes").hidden = true;
  document.getElementById("estatisticas").hidden = true;
  document.getElementById("temporada-completa").hidden = true;
  document.getElementById("generos").hidden = true;
  document.getElementById("catalogo").hidden = true;
  document.getElementById("amigos").hidden = true;
  document.getElementById("perfil-publico").hidden = true;
  document.getElementById("ranking").hidden = true;
  document.getElementById("crossover").hidden = true;
  document.getElementById("jogos").hidden = true;
  document.getElementById("cruzadinha").hidden = true;
  document.getElementById("calcada").hidden = true;
  document.getElementById("notificacoes").hidden = true;
  document.getElementById("calendario").hidden = true;
  document.getElementById("pra-voce").hidden = true;
  document.getElementById("pessoa").hidden = true;
}

/* ---------- Minha lista: tela, filtros e edição ---------- */
function showHomeView(scroll = true, mediaTypeId = activeMediaType) {
  const mediaType = MEDIA_TYPES[mediaTypeId] || MEDIA_TYPES.anime;
  activeMediaType = mediaType.id;
  hideAllViews();
  currentView = "home";
  detailState = null;
  document.getElementById("inicio").hidden = false;
  const sectionsId = { anime: "home-sections", series: "series-sections", movie: "movie-sections" }[mediaType.id];
  document.getElementById(sectionsId).hidden = false;
  // Ranking top 5 (v22): aparece em todas as abas; antes do
  // SQL v10 ele se esconde sozinho dentro de loadRanking().
  document.getElementById("ranking").hidden = false;
  loadRanking();
  loadForYou(mediaType);
  syncMediaTypeUI();
  loadHomeSections(mediaType);
  updateHelpButton();
  if (scroll) document.getElementById("inicio").scrollIntoView({ behavior: "smooth" });
}

function showSearchView() {
  hideAllViews();
  currentView = "search";
  detailState = null;
  syncMediaTypeUI();
  document.getElementById("inicio").hidden = false;
  document.getElementById("resultados").hidden = false;
  document.getElementById("resultados-voltar").hidden = false;
  updateHelpButton();
}

let pendingListHighlightKey = null;
function openMyList(item = null) {
  if (!currentUser()) {
    pendingOpenList = true;
    openAuthModal("login", "Entre ou crie sua conta grátis para ver e montar sua lista.");
    return;
  }
  // 183: cai direto no título, destacado.
  pendingListHighlightKey = item
    ? itemKey(item.media_type, item.source, item.external_id) : null;
  if (pendingListHighlightKey) {
    // Limpa filtros que esconderiam o título.
    listTypeFilter = "all"; listFilter = "all"; listRatingFilter = 0;
    listGenreFilter = "all"; listTagFilter = "all"; listSearchQuery = "";
    const input = document.getElementById("list-search-input");
    if (input) input.value = "";
    const rating = document.getElementById("list-rating-filter");
    if (rating) rating.value = "0";
    const genre = document.getElementById("list-genre-filter");
    if (genre) genre.value = "all";
    document.querySelectorAll("[data-type-filter]").forEach((b) => {
      const on = b.dataset.typeFilter === "all";
      b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll("[data-status-filter]").forEach((b) => {
      const on = b.dataset.statusFilter === "all";
      b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on));
    });
    syncDroppedFilterVisibility();
  }
  navigateTo({ name: "list" });
  if (currentView === "list") renderMyList();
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
    } catch (error) {
      if (error?.status === 401) { expireSessionAndAskLogin(); return; }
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

function syncListGenreFilterOptions(all) {
  const select = document.getElementById("list-genre-filter");
  if (!select) return;
  const genres = [...new Set(all.flatMap((item) => itemGenres(item) || []))]
    .filter(Boolean).sort((a, b) => String(a).localeCompare(String(b), "pt-BR"));
  const signature = genres.join("|");
  if (select.dataset.signature === signature) return;
  select.dataset.signature = signature;
  const current = listGenreFilter;
  select.replaceChildren();
  const allOption = document.createElement("option");
  allOption.value = "all";
  allOption.textContent = "Todos os gêneros";
  select.appendChild(allOption);
  genres.forEach((genre) => {
    const option = document.createElement("option");
    option.value = String(genre);
    option.textContent = String(genre);
    select.appendChild(option);
  });
  select.value = genres.some((g) => String(g) === current) ? current : "all";
  listGenreFilter = select.value;
}


/* ============================================================
   3.3 item 148 — Etiquetas próprias na lista.
   Cada pessoa cria as etiquetas que quiser nos títulos da
   PRÓPRIA lista (texto livre, ex.: "pra ver com a Bianca",
   "maratona de domingo") e filtra a lista por etiqueta.
   As etiquetas moram numa tabela separada (SQL v18) e são
   PRIVADAS: só a dona da conta lê as próprias, mesmo se a
   lista for pública — por isso NÃO são coluna da lista
   (quem pode ver a lista leria a coluna junto). Salvar é
   pela função set_list_item_tags, que confere a dona e os
   limites (até 10 por título, até 40 letras cada).
   Antes do SQL v18, a lista funciona normal e só aparece um
   aviso curto de que as etiquetas ligam depois da
   atualização do banco — nada finge que salvou.
   ============================================================ */
let tagsAvailable = null; // null = não sabemos; false = sem SQL v18
let myTagsByItem = new Map(); // list_item_id → [etiquetas]
let myTagsLoadedFor = null;
function tagsForItem(item) {
  return myTagsByItem.get(String(item?.id || "")) || [];
}
function normalizeTagText(raw) {
  return String(raw || "").replace(/\s+/g, " ").trim().slice(0, 40);
}
async function loadMyTags() {
  const user = currentUser();
  if (!user) return;
  if (tagsAvailable === false) return;
  if (myTagsLoadedFor === user.id && tagsAvailable === true) return;
  try {
    const rows = [];
    for (let offset = 0; offset < 10000; offset += 1000) {
      const page = await restFetch(
        `/rest/v1/user_list_item_tags?select=list_item_id,tag`
        + `&user_id=eq.${user.id}&order=created_at.asc`
        + `&limit=1000&offset=${offset}`);
      rows.push(...(page || []));
      if (!page || page.length < 1000) break;
    }
    const map = new Map();
    rows.forEach((row) => {
      const id = String(row.list_item_id);
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(String(row.tag));
    });
    myTagsByItem = map;
    tagsAvailable = true;
    myTagsLoadedFor = user.id;
  } catch (error) {
    if (isMissingTableError(error)) {
      tagsAvailable = false;
      myTagsByItem = new Map();
    }
    // Falha de rede: continua "não sabemos" e tenta de novo
    // na próxima abertura da lista — sem aviso de SQL.
  }
  if (currentView === "list") renderMyList();
  if (detailState) renderDetailListArea();
}
async function saveItemTags(item, tags) {
  const id = String(item.id);
  const before = tagsForItem(item);
  const clean = [];
  (tags || []).forEach((raw) => {
    const tag = normalizeTagText(raw);
    if (tag && !clean.some((t) => t.toLowerCase() === tag.toLowerCase())) {
      clean.push(tag);
    }
  });
  myTagsByItem.set(id, clean);
  renderMyList();
  if (detailState) renderDetailListArea();
  try {
    const saved = await restFetch("/rest/v1/rpc/set_list_item_tags", {
      method: "POST",
      body: { p_list_item_id: item.id, p_tags: clean },
    });
    tagsAvailable = true;
    myTagsByItem.set(id, Array.isArray(saved) ? saved.map(String) : clean);
    renderMyList();
    if (detailState) renderDetailListArea();
    return true;
  } catch (error) {
    myTagsByItem.set(id, before);
    if (isMissingTableError(error)) tagsAvailable = false;
    renderMyList();
    if (detailState) renderDetailListArea();
    showToast(tagsAvailable === false
      ? "✦ As etiquetas ligam depois da atualização do banco (SQL v18)."
      : "Não consegui salvar a etiqueta. Verifique sua internet e tente de novo.");
    return false;
  }
}
function allMyTags() {
  const counts = new Map();
  myTagsByItem.forEach((tags) => {
    tags.forEach((tag) => {
      const key = tag.toLowerCase();
      const entry = counts.get(key) || { tag, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    });
  });
  return [...counts.values()]
    .sort((a, b) => a.tag.localeCompare(b.tag, "pt-BR"));
}
function renderListTagFilters() {
  const box = document.getElementById("list-tag-filters");
  if (!box) return;
  if (!currentUser()) { box.hidden = true; return; }
  if (tagsAvailable === false) {
    box.hidden = false;
    box.replaceChildren();
    const note = document.createElement("p");
    note.className = "list-tags__note";
    note.textContent =
      "✦ As etiquetas ligam depois da atualização do banco (SQL v18).";
    box.appendChild(note);
    return;
  }
  const tags = allMyTags();
  if (!tags.length) {
    box.hidden = true;
    listTagFilter = "all";
    return;
  }
  if (listTagFilter !== "all"
      && !tags.some((entry) =>
        entry.tag.toLowerCase() === listTagFilter.toLowerCase())) {
    listTagFilter = "all";
  }
  box.hidden = false;
  box.replaceChildren();
  const makeChip = (value, label, count) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "list-filter tag-filter-chip"
      + (listTagFilter === value ? " is-active" : "");
    chip.setAttribute("aria-pressed",
      listTagFilter === value ? "true" : "false");
    chip.textContent = label;
    if (count) {
      const badge = document.createElement("span");
      badge.className = "tag-filter-count";
      badge.textContent = ` · ${count}`;
      chip.appendChild(badge);
    }
    chip.addEventListener("click", () => {
      listTagFilter = value;
      resetListBatch();
      renderMyList();
    });
    return chip;
  };
  box.appendChild(makeChip("all", "🏷️ Todas as etiquetas", 0));
  tags.forEach((entry) => {
    box.appendChild(makeChip(entry.tag, `🏷️ ${entry.tag}`, entry.count));
  });
}
/* Editor de etiquetas de um título (Minha lista e detalhes):
   chips com × para tirar + campo livre para criar. A etiqueta
   é a pessoa que inventa — nada de lista pronta. */
function createTagEditor(item) {
  const wrap = document.createElement("div");
  wrap.className = "list-tags";
  if (tagsAvailable === false) {
    const note = document.createElement("p");
    note.className = "list-tags__note";
    note.textContent =
      "✦ As etiquetas ligam depois da atualização do banco (SQL v18).";
    wrap.appendChild(note);
    return wrap;
  }
  const label = document.createElement("span");
  label.className = "list-card__label";
  label.textContent = "🏷️ Minhas etiquetas (só você vê)";
  wrap.appendChild(label);
  const chips = document.createElement("div");
  chips.className = "list-tags__chips";
  const tags = tagsForItem(item);
  if (!tags.length) {
    const none = document.createElement("span");
    none.className = "list-tags__note";
    none.textContent = "Nenhuma ainda — invente a primeira aqui embaixo.";
    chips.appendChild(none);
  }
  tags.forEach((tag) => {
    const chip = document.createElement("span");
    chip.className = "list-tag-chip";
    chip.append(document.createTextNode(tag));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.setAttribute("aria-label",
      `Tirar a etiqueta ${tag} de ${item.title_snapshot}`);
    remove.addEventListener("click", () => {
      saveItemTags(item, tagsForItem(item)
        .filter((t) => t.toLowerCase() !== tag.toLowerCase()));
    });
    chip.appendChild(remove);
    chips.appendChild(chip);
  });
  wrap.appendChild(chips);
  const form = document.createElement("form");
  form.className = "list-tags__form";
  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = 40;
  input.placeholder = "Nova etiqueta… ex.: pra ver com a Bianca";
  input.setAttribute("aria-label",
    `Nova etiqueta para ${item.title_snapshot}`);
  const add = document.createElement("button");
  add.type = "submit";
  add.className = "btn btn--cyan btn--small";
  add.textContent = "+ Etiqueta";
  form.append(input, add);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const tag = normalizeTagText(input.value);
    if (!tag) return;
    if (tagsForItem(item).some((t) =>
      t.toLowerCase() === tag.toLowerCase())) {
      showToast("Essa etiqueta já está nesse título. 🏷️");
      input.value = "";
      return;
    }
    if (tagsForItem(item).length >= 10) {
      showToast("São no máximo 10 etiquetas por título. 🏷️");
      return;
    }
    input.value = "";
    saveItemTags(item, [...tagsForItem(item), tag]);
  });
  wrap.appendChild(form);
  return wrap;
}
function createTagChips(item) {
  const tags = tagsForItem(item);
  if (!tags.length) return null;
  const row = document.createElement("div");
  row.className = "card__tags";
  tags.forEach((tag) => {
    const chip = document.createElement("span");
    chip.className = "card__tag";
    chip.textContent = `🏷️ ${tag}`;
    row.appendChild(chip);
  });
  return row;
}

/* ============================================================
   Próxima versão item 158 — Duplicados entre catálogos.
   A mesma obra pode existir como Anime (Kitsu/MAL) e como
   Série/Filme (TMDB) com nomes diferentes (ex.: "Tenpai:
   Item no Chikara" x "Overgeared", mesma capa). A detecção é
   conservadora: só vira "possível duplicado" com sinal de
   título ou de capa; episódios/duração/gêneros sozinhos NÃO
   bastam (muito anime tem 12 eps de 24 min). Nada é apagado
   sozinho: a pessoa confirma a junção na Minha lista, ou diz
   "não é duplicado" (lembrado neste aparelho).
   ============================================================ */
// DEDUPE_PURE_START
function normalizeDupTitle(raw) {
  return String(raw || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(temporada|season|parte|part)\s*\d+\b/g, " ")
    .replace(/\b\d+(st|nd|rd|th)\s+season\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim().replace(/\s+/g, " ");
}
function dupTitleTokens(raw) {
  const stop = new Set(["the", "a", "an", "de", "do", "da", "no", "na", "o"]);
  return normalizeDupTitle(raw).split(" ")
    .filter((t) => t && !stop.has(t));
}
function dupTitlesMatch(titlesA, titlesB) {
  const setA = new Set((titlesA || []).map(normalizeDupTitle).filter((t) => t.length >= 3));
  const setB = new Set((titlesB || []).map(normalizeDupTitle).filter((t) => t.length >= 3));
  for (const t of setA) if (setB.has(t)) return { exact: true, similar: true };
  let similar = false;
  setA.forEach((a) => {
    const tokensA = new Set(dupTitleTokens(a));
    if (tokensA.size < 2) return;
    setB.forEach((b) => {
      const tokensB = new Set(dupTitleTokens(b));
      if (tokensB.size < 2) return;
      const common = [...tokensA].filter((t) => tokensB.has(t)).length;
      const jaccard = common / new Set([...tokensA, ...tokensB]).size;
      const containment = common / Math.min(tokensA.size, tokensB.size);
      if (jaccard >= 0.75 || (containment >= 0.85 && common >= 2)) {
        similar = true;
      }
    });
  });
  return { exact: false, similar };
}
function coverHashDistance(hashA, hashB) {
  if (!hashA || !hashB || hashA.length !== hashB.length) return null;
  let distance = 0;
  for (let i = 0; i < hashA.length; i += 1) {
    let x = parseInt(hashA[i], 16) ^ parseInt(hashB[i], 16);
    while (x) { distance += x & 1; x >>= 1; }
  }
  return distance;
}
/* Descritores: { key, mediaType, source, titles[], year,
   totalEpisodes, duration, genres[], poster, coverHash } */
function duplicateSignals(a, b) {
  const none = { confident: false, possible: false, reasons: [] };
  if (!a || !b || a.key === b.key) return none;
  // Mesmo catálogo e mesmo tipo: temporadas/entradas próprias,
  // nunca duplicado entre catálogos.
  if (a.mediaType === b.mediaType && a.source === b.source) return none;
  // Anos conhecidos e bem diferentes: remake/obra distinta.
  if (a.year && b.year && Math.abs(a.year - b.year) > 1) return none;
  const reasons = [];
  const title = dupTitlesMatch(a.titles, b.titles);
  if (title.exact) reasons.push("mesmo título");
  else if (title.similar) reasons.push("título parecido");
  const epsA = Number(a.totalEpisodes) || null;
  const epsB = Number(b.totalEpisodes) || null;
  const epsEqual = Boolean(epsA && epsB && epsA === epsB && epsA > 1);
  if (epsEqual) reasons.push(`mesmos ${epsA} episódios`);
  const durA = Number(a.duration) || null;
  const durB = Number(b.duration) || null;
  const durationClose = Boolean(durA && durB && Math.abs(durA - durB) <= 2);
  if (durationClose) reasons.push("mesma duração");
  // 187: Kitsu traz gênero em inglês, TMDB em português.
  const GENRE_SYNONYMS = { animation: "animação", fantasy: "fantasia",
    action: "ação", adventure: "aventura", comedy: "comédia",
    crime: "crime", drama: "drama", horror: "terror",
    mystery: "mistério", romance: "romance", "sci-fi": "ficção",
    "science fiction": "ficção", thriller: "suspense", war: "guerra",
    western: "faroeste", family: "família", music: "música",
    history: "história", documentary: "documentário" };
  const normGenre = (g) => {
    const key = String(g).trim().toLowerCase();
    return GENRE_SYNONYMS[key] || key;
  };
  const genresA = new Set((a.genres || []).map(normGenre));
  const genresB = new Set((b.genres || []).map(normGenre));
  const commonGenres = [...genresA].filter((g) => genresB.has(g)).length;
  const genreJaccard = genresA.size && genresB.size
    ? commonGenres / new Set([...genresA, ...genresB]).size : 0;
  const genresStrong = commonGenres >= 2 && genreJaccard >= 0.34;
  if (genresStrong) reasons.push("gêneros parecidos");
  const posterSame = Boolean(a.poster && b.poster && a.poster === b.poster);
  if (posterSame) reasons.push("mesma capa");
  const hashDist = coverHashDistance(a.coverHash, b.coverHash);
  const coverClose = hashDist !== null && hashDist <= 12;
  const coverVeryClose = hashDist !== null && hashDist <= 6;
  if (coverClose && !posterSame) reasons.push("capa igual ou quase igual");
  if (a.year && b.year && a.year === b.year) reasons.push(`mesmo ano (${a.year})`);

  // 187: filme-anime x filme (ex.: The Legend of He x
  // 罗小黑战记, 1h41 nos dois): obra única longa, mesma
  // duração, mesmo ano e gêneros fortes já avisam, mesmo
  // com nomes em línguas diferentes e capas distintas.
  const yearEqual = Boolean(a.year && b.year && a.year === b.year);
  const featureClose = durationClose && Math.min(durA, durB) >= 40
    && (!epsA || epsA === 1) && (!epsB || epsB === 1);
  if (featureClose && yearEqual) reasons.push("mesma duração de filme");
  const confident = posterSame
    || (title.exact && (epsEqual || durationClose))
    || (coverClose && (epsEqual || durationClose))
    || (coverVeryClose && (title.similar || genresStrong))
    || (featureClose && yearEqual && genresStrong && coverClose);
  const possible = confident
    || title.exact
    || coverClose
    || (featureClose && yearEqual && genresStrong)
    || (featureClose && durA === durB && yearEqual && commonGenres >= 1)
    || (featureClose && durA === durB && genresStrong
      && (!a.year || !b.year))
    || (title.similar && (epsEqual || (durationClose && genresStrong)));
  return { confident, possible, reasons, hashDist };
}
function findDuplicatePairs(descriptors, dismissed = new Set()) {
  const pairs = [];
  const list = descriptors || [];
  const candidates = typeof dupCandidatePairs === "function"
    ? dupCandidatePairs(list)
    : list.flatMap((a, i) => list.slice(i + 1).map((b) => [a, b]));
  candidates.forEach(([a, b]) => {
    const pairKey = [a.key, b.key].sort().join("||");
    if (dismissed.has(pairKey)) return;
    const signals = duplicateSignals(a, b);
    if (signals.possible) pairs.push({ a, b, pairKey, ...signals });
  });
  // Confiantes primeiro; um item aparece num par só (o melhor).
  pairs.sort((x, y) => Number(y.confident) - Number(x.confident));
  const used = new Set();
  return pairs.filter((pair) => {
    if (used.has(pair.a.key) || used.has(pair.b.key)) return false;
    used.add(pair.a.key);
    used.add(pair.b.key);
    return true;
  });
}
const DUP_STATUS_RANK = { want: 1, dropped: 2, watching: 3, completed: 4 };
function chooseKeptDuplicate(itemA, itemB) {
  // Regra do Sizau: catálogo MAL/Kitsu = anime fica.
  const typeRank = { anime: 3, series: 2, movie: 1 };
  const rankA = typeRank[itemA.media_type] || 0;
  const rankB = typeRank[itemB.media_type] || 0;
  if (rankA !== rankB) return rankA > rankB ? [itemA, itemB] : [itemB, itemA];
  const ratedA = Number(itemA.rating) > 0;
  const ratedB = Number(itemB.rating) > 0;
  if (ratedA !== ratedB) return ratedA ? [itemA, itemB] : [itemB, itemA];
  const timeA = Date.parse(itemA.created_at || "") || 0;
  const timeB = Date.parse(itemB.created_at || "") || 0;
  return timeA <= timeB ? [itemA, itemB] : [itemB, itemA];
}
/* Plano da junção: patch p/ o item que fica + etiquetas unidas.
   watched = episódios assistidos de cada um (já calculados). */
function mergeDuplicatePlan(keep, other, {
  keepWatched = 0, otherWatched = 0, keepTags = [], otherTags = [],
} = {}) {
  const patch = {};
  const status = (DUP_STATUS_RANK[other.status] || 0)
      > (DUP_STATUS_RANK[keep.status] || 0)
    ? other.status : keep.status;
  if (status !== keep.status) patch.status = status;
  const watched = Math.max(keepWatched, otherWatched);
  if (keep.media_type === "anime") {
    const total = Number(keep.total_episodes) || Number(other.total_episodes) || null;
    const episode = status === "completed" && total
      ? total : Math.min(watched, total || watched);
    if (episode !== (keep.current_episode || 0)) {
      patch.current_episode = episode;
    }
    if (!keep.total_episodes && other.total_episodes) {
      patch.total_episodes = other.total_episodes;
    }
  } else if (keep.media_type === "series") {
    const counts = Array.isArray(keep.season_counts) && keep.season_counts.length
      ? keep.season_counts
      : (Array.isArray(other.season_counts) ? other.season_counts : null);
    if (counts?.length) {
      // Converte o total assistido p/ temporada/episódio linear.
      let remaining = watched;
      let season = 1;
      let episode = 0;
      for (let s = 0; s < counts.length; s += 1) {
        season = s + 1;
        episode = Math.min(remaining, counts[s]);
        remaining -= episode;
        if (remaining <= 0) break;
      }
      if (status === "completed") {
        season = counts.length;
        episode = counts[counts.length - 1];
      }
      if (season !== (keep.current_season || 1)
          || episode !== (keep.current_episode || 0)) {
        patch.current_season = season;
        patch.current_episode = episode;
      }
      if (!keep.season_counts?.length) patch.season_counts = counts;
    } else if (watched > keepWatched) {
      patch.current_episode = watched;
    }
    if (!keep.total_episodes && other.total_episodes) {
      patch.total_episodes = other.total_episodes;
    }
    if (!keep.total_seasons && other.total_seasons) {
      patch.total_seasons = other.total_seasons;
    }
  }
  // Nota: a do item que fica manda; sem nota nele, herda a outra.
  const keepRating = Number(keep.rating) > 0 ? Number(keep.rating) : null;
  const otherRating = Number(other.rating) > 0 ? Number(other.rating) : null;
  if (!keepRating && otherRating) patch.rating = otherRating;
  const ratingKept = keepRating || otherRating;
  const ratingDropped = keepRating && otherRating && keepRating !== otherRating
    ? otherRating : null;
  // Datas: começo mais antigo, fim mais recente.
  const starts = [keep.started_at, other.started_at].filter(Boolean).sort();
  const finishes = [keep.finished_at, other.finished_at].filter(Boolean).sort();
  if (starts.length && starts[0] !== keep.started_at) {
    patch.started_at = starts[0];
  }
  if (finishes.length && finishes[finishes.length - 1] !== keep.finished_at) {
    patch.finished_at = finishes[finishes.length - 1];
  }
  if (!keep.poster_url && other.poster_url) {
    patch.poster_url = other.poster_url;
  }
  if (!keep.episode_duration_minutes && other.episode_duration_minutes) {
    patch.episode_duration_minutes = other.episode_duration_minutes;
  }
  const genres = [...new Set([
    ...(Array.isArray(keep.genres) ? keep.genres : []),
    ...(Array.isArray(other.genres) ? other.genres : []),
  ])].slice(0, 30);
  if (genres.length
      && genres.length !== (Array.isArray(keep.genres) ? keep.genres.length : 0)) {
    patch.genres = genres;
  }
  const tags = [];
  [...keepTags, ...otherTags].forEach((tag) => {
    const clean = String(tag || "").trim();
    if (clean && !tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      tags.push(clean);
    }
  });
  return {
    patch,
    status,
    watched,
    ratingKept,
    ratingDropped,
    tags: tags.slice(0, 10),
    tagsDropped: Math.max(0, tags.length - 10),
  };
}
/* Item 161: medalha em destaque que deixou de ser conquistada
   (ex.: duplicado inflava os números) libera a vaga. Medalha
   sem dado (current null) nunca é removida por dúvida. */
function pruneFeaturedMedals(featuredIds, medalStates) {
  const byId = new Map((medalStates || []).map((m) => [m.id, m]));
  const kept = [];
  const removed = [];
  (featuredIds || []).forEach((id) => {
    const state = byId.get(id);
    if (state && state.current !== null && state.current !== undefined
        && !state.earned) {
      removed.push(id);
    } else {
      kept.push(id);
    }
  });
  return { kept, removed };
}
// DEDUPE_PURE_END

const DUP_DISMISSED_KEY = "animstar.duplicadosIgnorados.v1";
const DUP_COVER_HASH_KEY = "animstar.capaHash.v1";
function dupDismissedPairs() {
  try {
    return new Set(JSON.parse(localStorage.getItem(DUP_DISMISSED_KEY) || "[]"));
  } catch { return new Set(); }
}
function dismissDuplicatePair(pairKey) {
  try {
    const all = dupDismissedPairs();
    all.add(pairKey);
    localStorage.setItem(DUP_DISMISSED_KEY,
      JSON.stringify([...all].slice(-300)));
  } catch { /* sem localStorage: vale nesta visita */ }
}
function dupDescriptorForItem(item) {
  const variants = titleVariantsFor(item.source, item.external_id);
  const seasonTotal = item.media_type !== "movie"
    && Array.isArray(item.season_counts)
    ? item.season_counts.reduce((sum, n) => sum + (Number(n) || 0), 0)
    : null;
  return {
    key: itemKey(item.media_type, item.source, item.external_id),
    item,
    mediaType: item.media_type,
    source: item.source,
    titles: [item.title_snapshot, variants?.original, variants?.translated]
      .filter(Boolean),
    year: variants?.year
      || Number(String(loadReleaseDateCache()[`${item.source}:${item.external_id}`]?.date || "").slice(0, 4))
      || null,
    totalEpisodes: item.total_episodes || seasonTotal || null,
    duration: itemDurationMinutes(item),
    genres: itemGenres(item) || [],
    poster: item.poster_url || null,
    coverHash: null,
  };
}
function dupDescriptorForSnapshot(snapshot, mediaType, extraTitle = null) {
  return {
    key: itemKey(mediaType.id, mediaType.source, snapshot.externalId),
    item: null,
    mediaType: mediaType.id,
    source: mediaType.source,
    titles: [snapshot.title, snapshot.titleVariants?.original,
      snapshot.titleVariants?.translated, extraTitle].filter(Boolean),
    year: snapshot.releaseDate
      ? Number(String(snapshot.releaseDate).slice(0, 4)) || null : null,
    totalEpisodes: snapshot.totalEpisodes
      || (snapshot.seasonCounts?.length
        ? snapshot.seasonCounts.reduce((sum, n) => sum + (Number(n) || 0), 0)
        : null),
    duration: snapshot.episodeDurationMinutes || snapshot.durationMinutes || null,
    genres: snapshot.genres || [],
    poster: snapshot.poster || null,
    coverHash: null,
  };
}
/* Hash perceptual simples da capa (dHash 9×8 em cinza): a mesma
   arte em catálogos diferentes gera hashes vizinhos mesmo com
   recorte/texto levemente diferentes. Cache no aparelho. */
let coverHashCacheMemory = null;
function loadCoverHashCache() {
  if (coverHashCacheMemory) return coverHashCacheMemory;
  try {
    coverHashCacheMemory =
      JSON.parse(localStorage.getItem(DUP_COVER_HASH_KEY) || "{}") || {};
  } catch { coverHashCacheMemory = {}; }
  return coverHashCacheMemory;
}
function saveCoverHashCache() {
  try {
    const entries = Object.entries(loadCoverHashCache()).slice(-400);
    localStorage.setItem(DUP_COVER_HASH_KEY,
      JSON.stringify(Object.fromEntries(entries)));
  } catch { /* cache é enfeite */ }
}
function coverHashForUrl(url) {
  if (!url || !/^https:\/\//.test(url)) return Promise.resolve(null);
  const cache = loadCoverHashCache();
  if (url in cache) return Promise.resolve(cache[url]);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const done = (hash) => {
      loadCoverHashCache()[url] = hash; // grava 1x no fim do lote
      resolve(hash);
    };
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 9;
        canvas.height = 8;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 9, 8);
        const data = ctx.getImageData(0, 0, 9, 8).data;
        const gray = [];
        for (let i = 0; i < data.length; i += 4) {
          gray.push(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
        }
        let bits = "";
        for (let y = 0; y < 8; y += 1) {
          for (let x = 0; x < 8; x += 1) {
            bits += gray[y * 9 + x] > gray[y * 9 + x + 1] ? "1" : "0";
          }
        }
        let hex = "";
        for (let i = 0; i < 64; i += 4) {
          hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
        }
        done(hex);
      } catch { done(null); }
    };
    img.onerror = () => done(null);
    img.src = url;
  });
}
/* 173: pares candidatos por índice (título exato, capa, nº de
   episódios, duração ±2) — sem comparar 429² pares. Todo par
   "possible" de duplicateSignals cai num desses baldes:
   exact→título, coverClose→hash só é buscado p/ quem já bate
   eps/duração/título, similar exige eps ou duração. */
function dupCandidatePairs(descriptors) {
  const buckets = new Map();
  const add = (key, i) => {
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(i);
  };
  descriptors.forEach((d, i) => {
    (d.titles || []).forEach((t) => {
      const n = normalizeDupTitle(t);
      if (n.length >= 3) add(`t:${n}`, i);
    });
    if (d.poster) add(`p:${d.poster}`, i);
    if (Number(d.totalEpisodes) > 1) add(`e:${d.totalEpisodes}`, i);
    const dur = Number(d.duration) || 0;
    if (dur) for (let k = -2; k <= 2; k += 1) add(`d:${dur + k}`, i);
  });
  const seen = new Set();
  const pairs = [];
  buckets.forEach((idxs) => {
    for (let x = 0; x < idxs.length; x += 1) {
      for (let y = x + 1; y < idxs.length; y += 1) {
        const i = Math.min(idxs[x], idxs[y]);
        const j = Math.max(idxs[x], idxs[y]);
        const key = `${i}:${j}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const a = descriptors[i];
        const b = descriptors[j];
        if (a.mediaType === b.mediaType && a.source === b.source) continue;
        pairs.push([a, b]);
      }
    }
  });
  return pairs;
}
/* Só busca hash das capas dos pares candidatos, com teto. */
async function enrichDuplicateCoverHashes(descriptors) {
  const wanted = new Set();
  dupCandidatePairs(descriptors).forEach(([a, b]) => {
    if (a.poster) wanted.add(a.poster);
    if (b.poster) wanted.add(b.poster);
  });
  const urls = [...wanted].slice(0, 160);
  const hashes = new Map();
  await Promise.all(urls.map(async (url) => {
    hashes.set(url, await coverHashForUrl(url));
  }));
  descriptors.forEach((d) => {
    if (d.poster && hashes.has(d.poster)) d.coverHash = hashes.get(d.poster);
  });
  saveCoverHashCache();
  return descriptors;
}
let dupDetectCache = { signature: "", pairs: null };
function dupItemsSignature(items) {
  return items.map((i) => [i.media_type, i.source, i.external_id,
    i.title_snapshot, i.poster_url || "", i.total_episodes || "",
    i.episode_duration_minutes || "", i.status, i.rating || ""].join(":"))
    .join("|") + "#" + [...dupDismissedPairs()].sort().join(",");
}
async function detectDuplicatePairs(items) {
  const signature = dupItemsSignature(items);
  if (dupDetectCache.signature === signature && dupDetectCache.pairs) {
    return dupDetectCache.pairs;
  }
  const descriptors = items.map(dupDescriptorForItem);
  await enrichDuplicateCoverHashes(descriptors);
  const pairs = findDuplicatePairs(descriptors, dupDismissedPairs());
  dupDetectCache = { signature, pairs };
  return pairs;
}
/* Confere um título novo (snapshot) contra a lista: devolve o
   melhor par { item, confident, reasons } ou null. */
async function findCrossDuplicateForSnapshot(snapshot, mediaType, extraTitle = null) {
  if (!myItemsLoaded || !myItems.size) return null;
  // 187: duração do filme/série (card de busca não traz) é
  // sinal-chave do filme-anime duplicado.
  if (!snapshot.durationMinutes && mediaType.source === "tmdb") {
    try {
      const detail = await tmdbFetch(
        `${mediaType.id === "movie" ? "movie" : "tv"}/${snapshot.externalId}`);
      snapshot.durationMinutes = detail.runtime
        || detail.episode_run_time?.[0] || null;
      if (detail.genres?.length) {
        snapshot.genres = detail.genres.map((g) => g.name).filter(Boolean);
      }
    } catch { /* segue sem duração */ }
  }
  const candidate = dupDescriptorForSnapshot(snapshot, mediaType, extraTitle);
  const existing = [...myItems.values()]
    .filter((item) => itemKey(item.media_type, item.source, item.external_id)
      !== candidate.key)
    .map(dupDescriptorForItem);
  const all = [candidate, ...existing];
  await enrichDuplicateCoverHashes(all);
  let best = null;
  existing.forEach((descriptor) => {
    const signals = duplicateSignals(candidate, descriptor);
    if (!signals.possible) return;
    if (!best || (signals.confident && !best.confident)) {
      best = { item: descriptor.item, ...signals };
    }
  });
  return best;
}

let duplicatesRenderToken = 0;
async function renderDuplicatesBox(allItems) {
  const box = document.getElementById("duplicados-box");
  if (!box) return;
  const token = ++duplicatesRenderToken;
  if (!currentUser() || allItems.length < 2) {
    box.hidden = true;
    box.replaceChildren();
    delete box.dataset.dupSignature;
    return;
  }
  const signature = dupItemsSignature(allItems);
  if (box.dataset.dupSignature === signature && box.childNodes.length) return;
  const pairs = await detectDuplicatePairs(allItems).catch(() => []);
  if (token !== duplicatesRenderToken || currentView !== "list") return;
  box.dataset.dupSignature = signature;
  box.replaceChildren();
  if (!pairs.length) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const title = document.createElement("h3");
  title.className = "duplicados__title";
  title.textContent = pairs.length === 1
    ? "🔎 Possível duplicado na sua lista"
    : `🔎 ${pairs.length} possíveis duplicados na sua lista`;
  const note = document.createElement("p");
  note.className = "duplicados__note";
  note.textContent = "A mesma obra pode estar duas vezes, vinda de catálogos "
    + "diferentes. Juntar mantém o melhor dos dois — nada é apagado sem você confirmar.";
  box.append(title, note);
  pairs.forEach((pair) => box.appendChild(createDuplicatePairCard(pair)));
}
function createDuplicatePairCard(pair) {
  const [keep, other] = chooseKeptDuplicate(pair.a.item, pair.b.item);
  const wrap = document.createElement("div");
  wrap.className = "duplicados__pair";
  const sides = document.createElement("div");
  sides.className = "duplicados__sides";
  [keep, other].forEach((item) => {
    const side = document.createElement("div");
    side.className = "duplicados__side";
    if (item.poster_url) {
      const img = document.createElement("img");
      img.className = "duplicados__poster";
      img.src = item.poster_url;
      img.alt = "";
      img.loading = "lazy";
      side.appendChild(img);
    }
    const name = document.createElement("strong");
    name.textContent = displayTitleForItem(item);
    const meta = document.createElement("span");
    const typeLabel = (MEDIA_TYPES[item.media_type]?.singular || item.media_type);
    meta.textContent = `${typeLabel.charAt(0).toUpperCase()}${typeLabel.slice(1)}`
      + ` · ${STATUS_LABELS[item.status] || item.status}`
      + (progressText(item) ? ` · ${progressText(item)}` : "")
      + (Number(item.rating) > 0 ? ` · ★ ${item.rating}` : "");
    side.append(name, meta);
    if (item === keep) {
      const badge = document.createElement("span");
      badge.className = "duplicados__keep";
      badge.textContent = "fica este";
      side.appendChild(badge);
    }
    sides.appendChild(side);
  });
  const reasons = document.createElement("p");
  reasons.className = "duplicados__reasons";
  reasons.textContent = `Parece a mesma obra: ${pair.reasons.join(", ")}.`;
  const actions = document.createElement("div");
  actions.className = "duplicados__actions";
  const mergeBtn = document.createElement("button");
  mergeBtn.type = "button";
  mergeBtn.className = "btn btn--amber btn--small";
  mergeBtn.textContent = "Juntar os dois";
  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.className = "btn btn--ghost btn--small";
  dismissBtn.textContent = "Não é duplicado";
  dismissBtn.addEventListener("click", () => {
    dismissDuplicatePair(pair.pairKey);
    showToast("✓ Não aviso mais desse par.");
    renderMyList();
  });
  const confirmBox = document.createElement("div");
  confirmBox.className = "duplicados__confirm";
  confirmBox.hidden = true;
  mergeBtn.addEventListener("click", () => {
    const plan = mergeDuplicatePlan(keep, other, {
      keepWatched: episodesWatched(keep),
      otherWatched: episodesWatched(other),
      keepTags: tagsForItem(keep),
      otherTags: tagsForItem(other),
    });
    confirmBox.replaceChildren();
    const text = document.createElement("p");
    const parts = [
      `Fica “${displayTitleForItem(keep)}” (${MEDIA_TYPES[keep.media_type]?.singular || keep.media_type})`,
      `pasta ${STATUS_LABELS[plan.status] || plan.status}`,
    ];
    if (plan.watched) parts.push(`${plan.watched} episódio${plan.watched === 1 ? "" : "s"} assistido${plan.watched === 1 ? "" : "s"}`);
    if (plan.ratingKept) parts.push(`nota ★ ${plan.ratingKept}`);
    if (plan.tags.length) parts.push(`etiquetas: ${plan.tags.join(", ")}`);
    text.textContent = `${parts.join(" · ")}. `
      + `“${displayTitleForItem(other)}” sai da lista`
      + (plan.ratingDropped
        ? ` (a nota ★ ${plan.ratingDropped} dele não entra, fica a do título mantido)`
        : "")
      + ". Medalhas, nível e estatísticas recalculam sozinhos.";
    const row = document.createElement("div");
    row.className = "duplicados__actions";
    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "btn btn--amber btn--small";
    confirmBtn.textContent = "Confirmar junção";
    confirmBtn.addEventListener("click", async () => {
      confirmBtn.disabled = true;
      mergeBtn.disabled = true;
      dismissBtn.disabled = true;
      const ok = await mergeDuplicatePair(keep, other, plan);
      if (!ok) {
        confirmBtn.disabled = false;
        mergeBtn.disabled = false;
        dismissBtn.disabled = false;
      }
    });
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn--ghost btn--small";
    cancelBtn.textContent = "Cancelar";
    cancelBtn.addEventListener("click", () => { confirmBox.hidden = true; });
    row.append(confirmBtn, cancelBtn);
    confirmBox.append(text, row);
    confirmBox.hidden = false;
  });
  actions.append(mergeBtn, dismissBtn);
  wrap.append(sides, reasons, actions, confirmBox);
  return wrap;
}
async function mergeDuplicatePair(keep, other, plan) {
  try {
    // 1) Grava o melhor dos dois no item que fica. Sem registrar
    // atividade nova: juntar não é assistir de novo.
    if (Object.keys(plan.patch).length) {
      const patchToSend = { ...plan.patch };
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          await restFetch(`/rest/v1/user_list_items?id=eq.${keep.id}`, {
            method: "PATCH",
            body: patchToSend,
            prefer: "return=representation",
          });
          break;
        } catch (error) {
          if (!isMissingColumnError(error)) throw error;
          const optional = ["genres", "episode_duration_minutes",
            "season_counts", "watched_episodes"]
            .find((field) => field in patchToSend);
          if (!optional) throw error;
          delete patchToSend[optional];
          if (!Object.keys(patchToSend).length) break;
        }
      }
      Object.assign(keep, plan.patch);
    }
    // 2) Etiquetas unidas no item que fica.
    const unionTags = plan.tags;
    const keepTags = tagsForItem(keep);
    if (tagsAvailable !== false
        && unionTags.join("|") !== keepTags.join("|")) {
      await saveItemTags(keep, unionTags).catch(() => false);
    }
    // 3) Favorito: se o que sai era favorito, a vaga passa p/ o
    // que fica (ou libera, se os dois eram favoritos).
    try {
      if (myFavorites === null) {
        myFavorites = await fetchFavorites(currentUser().id);
      }
      const favs = myFavorites || [];
      const sameTitle = (fav, item) => fav.media_type === item.media_type
        && fav.source === item.source
        && String(fav.external_id) === String(item.external_id);
      const otherFav = favs.find((fav) => sameTitle(fav, other));
      const keepFav = favs.find((fav) => sameTitle(fav, keep));
      if (otherFav && !keepFav) {
        await saveFavorite(Number(otherFav.slot), {
          mediaTypeId: keep.media_type,
          snapshot: {
            externalId: keep.external_id,
            title: keep.title_snapshot,
            poster: keep.poster_url,
          },
        });
        myFavorites = null;
      } else if (otherFav && keepFav) {
        await restFetch(
          `/rest/v1/profile_favorites?user_id=eq.${currentUser().id}&slot=eq.${otherFav.slot}`,
          { method: "DELETE" });
        myFavorites = null;
      }
    } catch { /* favorito é enfeite: junção segue */ }
    // 4) Só agora apaga o duplicado (atividade/etiquetas dele
    // saem junto no banco, sem contar duas vezes).
    await restFetch(`/rest/v1/user_list_items?id=eq.${other.id}`,
      { method: "DELETE" });
    myItems.delete(itemKey(other.media_type, other.source, other.external_id));
    expandedItems.delete(
      itemKey(other.media_type, other.source, other.external_id));
    myTagsByItem.delete(String(other.id));
    if (myActivities) {
      myActivities = myActivities
        .filter((row) => row.list_item_id !== other.id);
    }
    renderMyList();
    refreshCardButtons();
    if (detailState) {
      renderDetailListArea();
      renderDetailSeasons();
    }
    scheduleAchievementCheck(800);
    showToast(`✓ Juntado! Ficou “${displayTitleForItem(keep)}”.`);
    return true;
  } catch (error) {
    console.error("ANIMSTAR: falha ao juntar duplicado", error);
    showToast("Não consegui juntar agora. Nada foi apagado — tente de novo.");
    return false;
  }
}

function updateListFilterCounts(all) {
  const typeCounts = { all: all.length, anime: 0, series: 0, movie: 0 };
  const statusCounts = { all: 0, watching: 0, want: 0, completed: 0, dropped: 0 };
  all.forEach((item) => {
    if (typeCounts[item.media_type] !== undefined) typeCounts[item.media_type] += 1;
    if (listTypeFilter === "all" || item.media_type === listTypeFilter) {
      statusCounts.all += 1;
      if (statusCounts[item.status] !== undefined) statusCounts[item.status] += 1;
    }
  });
  document.querySelectorAll("[data-type-filter]").forEach((button) => {
    const el = button.querySelector(".list-filter__count");
    if (el) el.textContent = `· ${typeCounts[button.dataset.typeFilter] ?? 0}`;
  });
  document.querySelectorAll("[data-status-filter]").forEach((button) => {
    const el = button.querySelector(".list-filter__count");
    if (el) el.textContent = `· ${statusCounts[button.dataset.statusFilter] ?? 0}`;
  });
  const active = [listTypeFilter !== "all", listFilter !== "all",
    listRatingFilter !== 0, listGenreFilter !== "all",
    listTagFilter !== "all", Boolean(listSearchQuery)].filter(Boolean).length;
  const toggle = document.getElementById("list-filters-toggle");
  if (toggle) toggle.textContent = active ? `Filtros · ${active}` : "Filtros";
}
function listItemMatchesQuery(item, query) {
  if (!query) return true;
  const variants = titleVariantsFor(item.source, item.external_id);
  const haystack = normalizeSortTitle([
    displayTitleForItem(item), item.title_snapshot,
    variants?.original, variants?.translated,
    ...tagsForItem(item),
  ].filter(Boolean).join(" "));
  return query.split(" ").every((word) => haystack.includes(word));
}
function renderMyList() {
  resetExpandedObserver();
  if (listMoreObserver) { listMoreObserver.disconnect(); listMoreObserver = null; }
  const grid = document.getElementById("minha-lista-grid");
  const state = document.getElementById("minha-lista-state");
  const count = document.getElementById("minha-lista-count");
  const moreBox = document.getElementById("minha-lista-mais");
  const all = [...myItems.values()];
  syncListGenreFilterOptions(all);
  renderListTagFilters();
  updateListFilterCounts(all);
  grid.classList.toggle("is-compact", listCompactMode);
  const compactBtn = document.getElementById("list-compact-toggle");
  if (compactBtn) {
    compactBtn.setAttribute("aria-pressed", String(listCompactMode));
    compactBtn.textContent = listCompactMode ? "Grade" : "Compacto";
  }
  const seasonLabelCache = loadSeasonLabelCache();
  const query = normalizeSortTitle(listSearchQuery);
  // 173: filtro+ordenação memoizados — trocar de aba reaproveita.
  const visibleKey = [listSortVersion, titleMode(), listTypeFilter,
    listFilter, listRatingFilter, listGenreFilter, listTagFilter, query,
    all.map((i) => [i.id || i.external_id, i.status, i.rating || "",
      i.title_snapshot, (tagsForItem(i) || []).join(",")].join(":")).join("|"),
  ].join("#");
  const visible = listVisibleCache.key === visibleKey
    ? listVisibleCache.visible
    : sortListItemsAlphabetical(all.filter((item) =>
    (listTypeFilter === "all" || item.media_type === listTypeFilter) &&
    (listFilter === "all" || item.status === listFilter) &&
    (listRatingFilter === 0
      || (listRatingFilter === -1
        ? item.rating === null || item.rating === undefined
        : Number(item.rating) >= listRatingFilter)) &&
    (listGenreFilter === "all"
      || (itemGenres(item) || []).some((g) =>
        String(g).toLowerCase() === listGenreFilter.toLowerCase())) &&
    (listTagFilter === "all"
      || tagsForItem(item).some((tag) =>
        tag.toLowerCase() === listTagFilter.toLowerCase())) &&
    listItemMatchesQuery(item, query)),
    (item) => displayTitleForItem(item),
    (item) => knownSortHintForItem(item, seasonLabelCache));
  listVisibleCache = { key: visibleKey, visible };
  count.textContent = all.length
    ? `${all.length} ${all.length === 1 ? "item" : "itens"} na sua constelação`
      + (visible.length !== all.length ? ` · ${visible.length} com os filtros` : "")
    : "";
  renderWantTime(all);
  renderDuplicatesBox(all);
  grid.replaceChildren();
  state.replaceChildren();
  if (moreBox) { moreBox.replaceChildren(); moreBox.hidden = true; }

  // Item 166: datas/cadeia em segundo plano, uma vez por lista.
  const signature = all.map((i) => `${i.media_type}:${i.external_id}`).join("|");
  if (all.length && signature !== listEnrichSignature) {
    listEnrichSignature = signature;
    const runEnrich = () => enrichListReleaseDates(all).then((changed) => {
      if (changed) {
        listSortVersion += 1;
        if (currentView === "list") renderMyList();
      }
    }).catch(() => {});
    if (typeof requestIdleCallback !== "undefined") {
      requestIdleCallback(runEnrich, { timeout: 6000 });
    } else setTimeout(runEnrich, 4000);
  }

  if (!visible.length) {
    const box = document.createElement("div");
    box.className = "state__box";
    const text = document.createElement("p");
    text.textContent = all.length
      ? "Nada com esses filtros por enquanto. Tente afrouxar a busca, a nota, o gênero ou a etiqueta. ✦"
      : "Sua lista ainda está vazia — que tal estrear com um anime, série ou filme? ✦";
    box.appendChild(text);
    if (!all.length) {
      const search = document.createElement("button");
      search.type = "button";
      search.className = "btn btn--cyan";
      search.textContent = "Descobrir títulos";
      search.addEventListener("click", () => {
        navigateTo({ name: "search", query: "", mediaType: "all" });
      });
      box.appendChild(search);
    } else {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "btn btn--ghost";
      clear.textContent = "Limpar filtros";
      clear.addEventListener("click", clearListFilters);
      box.appendChild(clear);
    }
    state.appendChild(box);
    return;
  }

  // 173: primeiro lote no DOM; "Mostrar mais" só ACRESCENTA o
  // próximo lote, sem recriar os cards já mostrados.
  let shown = Math.min(Math.max(listShownCount, LIST_BATCH_SIZE), visible.length);
  if (pendingListHighlightKey) {
    const idx = visible.findIndex((item) =>
      itemKey(item.media_type, item.source, item.external_id) === pendingListHighlightKey);
    if (idx >= shown) shown = Math.min(idx + 1, visible.length);
  }
  listShownCount = shown;
  const appendBatch = (from, to) => {
    const fragment = document.createDocumentFragment();
    visible.slice(from, to).forEach((item) =>
      fragment.appendChild(createListCard(item)));
    grid.appendChild(fragment);
  };
  appendBatch(0, shown);
  const setupMore = () => {
    if (!moreBox) return;
    moreBox.replaceChildren();
    if (shown >= visible.length) { moreBox.hidden = true; return; }
    const more = document.createElement("button");
    more.type = "button";
    more.className = "btn btn--ghost";
    more.id = "minha-lista-mostrar-mais";
    more.textContent = `Mostrar mais (${visible.length - shown} restantes)`;
    const loadMore = () => {
      const from = shown;
      shown = Math.min(shown + LIST_BATCH_SIZE, visible.length);
      listShownCount = shown;
      appendBatch(from, shown);
      setupMore();
    };
    more.addEventListener("click", loadMore);
    moreBox.appendChild(more);
    moreBox.hidden = false;
    if (typeof IntersectionObserver !== "undefined") {
      if (listMoreObserver) listMoreObserver.disconnect();
      listMoreObserver = new IntersectionObserver((records) => {
        if (records.some((r) => r.isIntersecting)) {
          listMoreObserver.disconnect();
          loadMore();
        }
      }, { rootMargin: "200px" });
      listMoreObserver.observe(moreBox);
    }
  };
  setupMore();
  if (pendingListHighlightKey) {
    const key = pendingListHighlightKey;
    pendingListHighlightKey = null;
    requestAnimationFrame(() => {
      const card = grid.querySelector(`[data-item-key="${CSS.escape(key)}"]`);
      if (!card) return;
      card.classList.add("is-highlighted");
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => card.classList.remove("is-highlighted"), 4000);
    });
  }
}
function clearListFilters() {
  listTypeFilter = "all";
  listFilter = "all";
  listRatingFilter = 0;
  listGenreFilter = "all";
  listTagFilter = "all";
  listSearchQuery = "";
  resetListBatch();
  const input = document.getElementById("list-search-input");
  if (input) input.value = "";
  const rating = document.getElementById("list-rating-filter");
  if (rating) rating.value = "0";
  const genre = document.getElementById("list-genre-filter");
  if (genre) genre.value = "all";
  document.querySelectorAll("[data-type-filter]").forEach((b) => {
    const on = b.dataset.typeFilter === "all";
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  document.querySelectorAll("[data-status-filter]").forEach((b) => {
    const on = b.dataset.statusFilter === "all";
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  syncDroppedFilterVisibility();
  renderMyList();
}

/* Salva uma mudança no item; se falhar, volta ao que estava e avisa.
   Depois de salvar, registra a atividade p/ Estatísticas:
   avanço de 1–3 episódios conta no dia; salto de 4+ vira bloco;
   corrigir para baixo reduz os registros mais recentes.
   O registro é "best-effort": se a tabela ainda não existir
   (SQL v3 não rodado), o item salva normalmente mesmo assim. */
async function updateListItem(item, patch, { completion = null, forceKind = null, requireWatchedMap = false } = {}) {
  const key = itemKey(item.media_type, item.source, item.external_id);
  const before = { ...item };
  const watchedBefore = episodesWatched(before);
  Object.assign(item, patch);
  const watchedAfter = episodesWatched(item);
  myItems.set(key, item);
  renderMyList();
  refreshCardButtons();
  if (detailState) renderDetailListArea();
  if (detailState) renderDetailSeasons();
  try {
    let rows;
    const patchToSend = { ...patch };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        rows = await restFetch(`/rest/v1/user_list_items?id=eq.${item.id}`, {
          method: "PATCH",
          body: patchToSend,
          prefer: "return=representation",
        });
        break;
      } catch (error) {
        if (!isMissingColumnError(error)) throw error;
        if (/watched_episodes/.test(String(error?.message || ""))
            && "watched_episodes" in patchToSend) {
          watchedEpisodesColumnAvailable = false;
          if (requireWatchedMap) {
            // Marcar episódio/temporada precisa do SQL v10: sem a
            // coluna, desfaz e avisa — nunca finge que salvou.
            const missing = new Error("watched-episodes-column-missing");
            missing.code = "ANIMSTAR_SQL_V10";
            throw missing;
          }
          // Controles antigos/status continuam pelo modelo linear
          // antes do SQL v10: só o mapa fica para depois.
          delete patchToSend.watched_episodes;
        } else if (/season_counts/.test(String(error?.message || "")) && "season_counts" in patchToSend) {
          seasonCountsColumnAvailable = false;
          delete patchToSend.season_counts;
        } else if ("episode_duration_minutes" in patchToSend) {
          durationColumnAvailable = false;
          delete patchToSend.episode_duration_minutes;
        } else {
          throw error;
        }
      }
    }
    let saved = item;
    if (Array.isArray(rows) && rows[0]) {
      saved = rows[0];
      if (!saved.season_counts && item.season_counts) saved.season_counts = item.season_counts;
      if (!saved.genres && item.genres) saved.genres = item.genres;
      if (!saved.age_rating && item.age_rating) saved.age_rating = item.age_rating;
      if (!("watched_episodes" in saved)
          && "watched_episodes" in patchToSend
          && "watched_episodes" in item) {
        saved.watched_episodes = item.watched_episodes;
      }
      if ("watched_episodes" in patchToSend) {
        watchedEpisodesColumnAvailable = true;
      }
      myItems.set(key, saved);
      renderMyList();
      refreshCardButtons();
      if (detailState) renderDetailListArea();
      if (detailState) renderDetailSeasons();
    }
    const delta = watchedAfter - watchedBefore;
    if (delta !== 0) {
      await recordEpisodeDelta(saved, delta, completion, forceKind).catch(() => {});
    }
    // "Assisti agora" não sincroniza bloco: o tempo de hoje já
    // foi registrado como progresso e nada deve virar bloco.
    // Editar nota sozinha tem delta 0 e não registra nada.
    if (completion?.when !== "now" && forceKind !== "progress"
        && ("started_at" in patch || "finished_at" in patch)) {
      await syncBulkDates(saved).catch(() => {});
      if (currentView === "stats") showStatsView({ scroll: false });
    }
    scheduleAchievementCheck(800);
    return true;
  } catch (error) {
    console.error("ANIMSTAR: falha ao salvar item da lista", error);
    myItems.set(key, before);
    renderMyList();
    refreshCardButtons();
    if (detailState) renderDetailListArea();
    if (detailState) renderDetailSeasons();
    showToast(error?.code === "ANIMSTAR_SQL_V10"
      ? "✦ Marcar por temporada liga após o SQL v10."
      : "Não consegui salvar essa mudança. Verifique sua internet e tente de novo.");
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
    myTagsByItem.delete(String(item.id));
    renderMyList();
    refreshCardButtons();
    if (detailState) {
      renderDetailListArea();
      renderDetailSeasons();
    }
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
    title: displayTitleForItem(item),
    titleVariants: titleVariantsFor(item.source, item.external_id),
    poster: item.poster_url || null,
    posterCandidates: item.poster_url ? [item.poster_url] : [],
    totalEpisodes: item.total_episodes || null,
    totalSeasons: item.total_seasons || null,
    seasonCounts: itemSeasonCounts(item),
    episodeDurationMinutes: itemDurationMinutes(item),
    genres: itemGenres(item),
    ageRating: itemAgeRating(item),
    metaLoaded: Boolean(item.total_episodes || item.total_seasons || itemDurationMinutes(item)),
  };
}

function progressText(item) {
  if (item.media_type === "movie") {
    const duration = itemDurationMinutes(item);
    return duration ? `Filme · ${formatWatchTime(duration)}` : "Filme";
  }
  if (item.media_type === "series") {
    const season = item.current_season || 1;
    const episode = item.current_episode || 0;
    const counts = itemSeasonCounts(item);
    const cap = counts?.[season - 1];
    const base = cap
      ? `T${season} · Ep. ${episode} / ${cap}`
      : `T${season} · Ep. ${episode}`;
    // Modelo novo: se as marcações não são lineares (ex.: só a
    // 6ª temporada), o total marcado aparece junto.
    if (isWatchedMap(item.watched_episodes)) {
      const marked = episodesWatched(item);
      const linear = seriesWatchedEpisodes({
        currentSeason: season, currentEpisode: episode,
        seasonCounts: counts, totalEpisodes: item.total_episodes,
        status: null,
      });
      if (marked !== linear) {
        return `${base} · ${marked} ${marked === 1 ? "ep. marcado" : "eps marcados"}`;
      }
    }
    return base;
  }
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
  const mediaType = MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime;
  mediaType.statuses.forEach((value) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = STATUS_LABELS[value];
    option.selected = value === item.status;
    statusSelect.appendChild(option);
  });
  statusSelect.addEventListener("change", () => {
    const patch = { status: statusSelect.value };
    if (patch.status === "completed" && item.media_type === "series") {
      const counts = itemSeasonCounts(item);
      if (item.total_seasons) patch.current_season = item.total_seasons;
      if (counts?.length) {
        patch.current_episode = counts[counts.length - 1];
        // Concluir = todas as temporadas marcadas (modelo novo),
        // sem apagar nada: é o mapa completo da série.
        if (watchedEpisodesColumnAvailable !== false) {
          patch.watched_episodes = fullWatchedMap(counts);
        }
      } else if (item.total_episodes) patch.current_episode = item.total_episodes;
      if (!counts?.length && isWatchedMap(item.watched_episodes)
          && watchedEpisodesColumnAvailable !== false) {
        // Sem os tamanhos das temporadas não dá para montar o mapa
        // completo; voltar ao modelo antigo faz o total contar certo.
        patch.watched_episodes = null;
      }
    } else if (patch.status === "completed" && item.total_episodes
        && item.media_type === "anime") {
      patch.current_episode = item.total_episodes;
    }
    if (patch.status === "completed" && item.status !== "completed") {
      // Correção 29: concluir pergunta "assisti agora" ou
      // "já assisti faz tempo" antes de registrar o tempo.
      // Cancelar o modal mantém a pasta anterior.
      statusSelect.value = item.status;
      openStatusPicker(snapshotFromListItem(item), mediaType,
        { existingItem: item, patch });
      return;
    }
    updateListItem(item, patch);
  });
  statusLabel.appendChild(statusSelect);
  statusRow.appendChild(statusLabel);
  controls.appendChild(statusRow);

  // Progresso de série: temporada + episódio dentro dela,
  // com limites reais por temporada (TMDB).
  if (item.media_type === "series") {
    controls.appendChild(createSeriesProgressControls(item));
  } else if (item.media_type === "anime") {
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
          showToast("✓ Datas salvas.");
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
  dateHint.textContent = item.media_type === "movie"
    ? "Assistiu em outra data? Informe quando começou/terminou para o tempo do filme cair no período certo das Estatísticas."
    : "Marcou muitos episódios de uma vez? Informe as datas para o tempo cair nos períodos certos das Estatísticas.";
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
  // 3.3 item 148: etiquetas próprias (só a dona vê).
  controls.appendChild(createTagEditor(item));
  controls.appendChild(bottomRow);

  return controls;
}

/* Controles de progresso de série: temporada e episódio
   digitáveis, com o total da temporada ao lado e +/− que
   atravessam a fronteira entre temporadas. Se os tamanhos das
   temporadas ainda não são conhecidos, busca na TMDB e
   redesenha com os limites. */
function createSeriesProgressControls(item) {
  const counts = itemSeasonCounts(item);
  const totalSeasons = item.total_seasons || counts?.length || null;
  const season = item.current_season || 1;
  const episode = item.current_episode || 0;
  const cap = counts?.[season - 1] || null;

  if (!counts && !itemMetaTried.has(itemKey(item.media_type, item.source, item.external_id))) {
    ensureItemDurations([item]).then(() => {
      if (currentView === "list") renderMyList();
      if (detailState) renderDetailListArea();
    }).catch(() => {});
  }

  const row = document.createElement("div");
  row.className = "list-card__row ep-row season-ep-row";

  const minus = document.createElement("button");
  minus.type = "button";
  minus.className = "ep-btn";
  minus.textContent = "−";
  minus.disabled = season <= 1 && episode <= 0;
  minus.setAttribute("aria-label", `Voltar um episódio de ${item.title_snapshot}`);
  const plus = document.createElement("button");
  plus.type = "button";
  plus.className = "ep-btn";
  plus.textContent = "+";
  plus.disabled = Boolean(totalSeasons && cap && season >= totalSeasons && episode >= cap);
  plus.setAttribute("aria-label", `Avançar um episódio de ${item.title_snapshot}`);

  const seasonLabel = document.createElement("label");
  seasonLabel.className = "list-card__label";
  seasonLabel.textContent = "Temporada";
  const seasonInput = document.createElement("input");
  seasonInput.type = "number";
  seasonInput.className = "ep-input season-input";
  seasonInput.inputMode = "numeric";
  seasonInput.min = "1";
  if (totalSeasons) seasonInput.max = String(totalSeasons);
  seasonInput.step = "1";
  seasonInput.value = String(season);
  seasonInput.setAttribute("aria-label",
    `Temporada atual de ${item.title_snapshot}${totalSeasons ? `, de 1 a ${totalSeasons}` : ""}. Digite e confirme com Enter.`);
  seasonLabel.appendChild(seasonInput);

  const epLabel = document.createElement("label");
  epLabel.className = "list-card__label";
  epLabel.textContent = "Episódio";
  const epInput = document.createElement("input");
  epInput.type = "number";
  epInput.className = "ep-input";
  epInput.inputMode = "numeric";
  epInput.min = "0";
  if (cap) epInput.max = String(cap);
  epInput.step = "1";
  epInput.value = String(episode);
  epInput.setAttribute("aria-label",
    `Episódio atual de ${item.title_snapshot} nesta temporada. Digite e confirme com Enter.`);
  epLabel.appendChild(epInput);

  const total = document.createElement("span");
  total.className = "ep-total";
  total.textContent = cap ? `/ ${cap}` : "/ ?";
  total.title = cap
    ? `A temporada ${season} tem ${cap} episódios`
    : "Total da temporada ainda não informado pela TMDB";

  function commit(nextSeason, nextEpisode) {
    const normalized = normalizeSeriesProgress(nextSeason, nextEpisode, counts, totalSeasons);
    if (normalized.season === season && normalized.episode === episode) {
      seasonInput.value = String(season);
      epInput.value = String(episode);
      return;
    }
    if (normalized.episode !== nextEpisode || normalized.season !== nextSeason) {
      showToast("Ajustei para dentro dos limites da série (temporadas e episódios que existem).");
    }
    const patch = {
      current_season: normalized.season,
      current_episode: normalized.episode,
    };
    if (counts?.length && !item.season_counts) patch.season_counts = counts;
    // Mantém o mapa de episódios marcados em sincronia: tudo até
    // a temporada/episódio escolhidos conta como visto, e as
    // temporadas posteriores já marcadas são preservadas.
    if (watchedEpisodesColumnAvailable !== false && counts?.length) {
      patch.watched_episodes = linearMapUpTo(
        itemWatchedMap(item), normalized.season, normalized.episode, counts);
    }
    updateListItem(item, patch);
  }
  function commitFromInputs() {
    const nextSeason = Number(seasonInput.value);
    const nextEpisode = Number(epInput.value);
    if (!Number.isInteger(nextSeason) || nextSeason < 1
        || !Number.isInteger(nextEpisode) || nextEpisode < 0) {
      seasonInput.value = String(season);
      epInput.value = String(episode);
      showToast("Digite temporada e episódio válidos (temporada a partir de 1, episódio a partir de 0).");
      return;
    }
    commit(nextSeason, nextEpisode);
  }
  [seasonInput, epInput].forEach((input) => {
    input.addEventListener("change", commitFromInputs);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        input.blur();
      }
    });
  });
  minus.addEventListener("click", () => {
    const next = stepSeriesProgress(season, episode, -1, counts, totalSeasons);
    commit(next.season, next.episode);
  });
  plus.addEventListener("click", () => {
    const next = stepSeriesProgress(season, episode, 1, counts, totalSeasons);
    commit(next.season, next.episode);
  });

  row.append(minus, seasonLabel, epLabel, total, plus);
  return row;
}

/* Se a capa salva falta ou é uma URL assinada expirada, busca uma
   capa fresca na Kitsu pelo id e atualiza a tela (e o banco, se a
   nova URL for estável). Uma tentativa por item e por visita. */
async function refreshListPoster(item, wrapButton) {
  const key = itemKey(item.media_type, item.source, item.external_id);
  if (posterRefreshTried.has(key)) return;
  posterRefreshTried.add(key);
  try {
    let candidates = [];
    if (item.source === "tmdb") {
      const detail = await fetchTmdbDetail(MEDIA_TYPES[item.media_type], item.external_id);
      candidates = detail.posterCandidates || [];
      applyTmdbMetaToItem(item, detail);
    } else {
      candidates = await freshPosterCandidates(
        snapshotFromListItem(item), MEDIA_TYPES.anime);
    }
    if (!candidates.length || !wrapButton.isConnected) return;
    const freshSnapshot = snapshotFromListItem(item);
    const freshMedia = MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime;
    const fresh = createPosterWrap({
      title: item.title_snapshot,
      candidates,
      ageRating: freshSnapshot.ageRating,
      refreshCandidates: posterRefreshFor(freshSnapshot, freshMedia),
      onOpen: () => openDetail(freshSnapshot, freshMedia),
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

/* Item 160: "+ mais informações" aberto fecha sozinho quando o
   card sai da vista ao rolar. Fechar acima da tela encolhe a
   página; compensamos a rolagem na mesma medida p/ o conteúdo
   visível não pular. Não fecha com o foco dentro do card. */
let expandedObserver = null;
const expandedSeenVisible = new WeakSet();
function resetExpandedObserver() {
  if (expandedObserver) expandedObserver.disconnect();
  expandedObserver = null;
}
function collapseExpandedCard(card) {
  const key = card.dataset.itemKey;
  if (!key || !expandedItems.has(key)) return;
  if (card.contains(document.activeElement)) return;
  const rectBefore = card.getBoundingClientRect();
  // Quanto a PÁGINA encolhe ao fechar (na grade, a linha pode
  // nem encolher): é isso que deslocaria o conteúdo visível.
  const pageBefore = document.documentElement.scrollHeight;
  const scrollBefore = window.scrollY;
  expandedItems.delete(key);
  card.querySelector(".list-card__controls")?.remove();
  card.querySelector(".card__detail-link")?.remove();
  const toggle = card.querySelector(".card__more");
  if (toggle) {
    toggle.textContent = "+ mais informações";
    toggle.setAttribute("aria-expanded", "false");
  }
  if (rectBefore.bottom < 0) {
    const shrink = pageBefore - document.documentElement.scrollHeight;
    // O navegador pode já ter compensado sozinho (scroll
    // anchoring): só compensa o que ainda falta.
    const falta = shrink - (scrollBefore - window.scrollY);
    if (falta > 0) {
      window.scrollTo({ top: window.scrollY - falta, behavior: "instant" });
    }
    // Ajuste fino no frame seguinte (ancoragem do navegador e
    // reflow podem deixar um resíduo de alguns pixels).
    const distAntes = pageBefore - scrollBefore;
    const ajustar = () => {
      if (card.getBoundingClientRect().bottom >= 0) return;
      const diff = (document.documentElement.scrollHeight - window.scrollY)
        - distAntes;
      if (diff !== 0) {
        window.scrollTo({ top: window.scrollY + diff, behavior: "instant" });
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(ajustar));
  }
}
function observeExpandedCard(card) {
  if (!("IntersectionObserver" in window)) return;
  if (!expandedObserver) {
    expandedObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          expandedSeenVisible.add(entry.target);
        } else if (expandedSeenVisible.has(entry.target)) {
          collapseExpandedCard(entry.target);
        }
      });
    }, { threshold: 0 });
  }
  expandedObserver.observe(card);
  card.addEventListener("focusout", () => {
    setTimeout(() => {
      const rect = card.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        collapseExpandedCard(card);
      }
    }, 0);
  });
}

function createListCard(item) {
  const mediaType = MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime;
  const snapshot = snapshotFromListItem(item);
  const key = itemKey(item.media_type, item.source, item.external_id);
  const card = document.createElement("li");
  card.className = "card";
  card.dataset.itemKey = key;

  const posterButton = createPosterWrap({
    title: item.title_snapshot,
    candidates: snapshot.posterCandidates,
    onOpen: () => openDetail(snapshot, mediaType),
    ageRating: snapshot.ageRating,
    refreshCandidates: posterRefreshFor(snapshot, mediaType),
  });
  card.appendChild(posterButton);
  lazyAgeBadge(posterButton.querySelector(".card__poster-wrap"), snapshot, mediaType);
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
  titleButton.textContent = snapshot.title;
  titleButton.title = snapshot.title;
  heading.title = snapshot.title;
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
  const typeBadge = document.createElement("span");
  typeBadge.className = "card__type-badge";
  typeBadge.textContent = mediaType.singular.charAt(0).toUpperCase() + mediaType.singular.slice(1);
  badgeRow.appendChild(typeBadge);
  if (item.media_type === "anime") {
    const seasonEl = document.createElement("span");
    seasonEl.className = "card__season-label";
    seasonEl.hidden = true;
    badgeRow.appendChild(seasonEl);
    lazySeasonLabel(seasonEl, snapshot);
  }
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
    timeEl.title = "Tempo estimado assistido neste título";
    badgeRow.appendChild(timeEl);
  }
  body.appendChild(badgeRow);

  // 3.3 item 148: etiquetas do título aparecem no card limpo.
  const tagChips = createTagChips(item);
  if (tagChips) body.appendChild(tagChips);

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
    detailButton.textContent = `Ver página d${mediaType.article === "uma" ? "a" : "o"} ${mediaType.singular} →`;
    detailButton.addEventListener("click", () => openDetail(snapshot, mediaType));
    body.appendChild(detailButton);
    observeExpandedCard(card);
  }

  card.appendChild(body);
  return card;
}


/* Item 93: filme não tem "Dropado" — o filtro some em Filmes
   e, se estava ativo, volta para Todos. */
function syncDroppedFilterVisibility() {
  const droppedBtn = document.querySelector('[data-status-filter="dropped"]');
  if (!droppedBtn) return;
  const hide = listTypeFilter === "movie";
  droppedBtn.hidden = hide;
  if (hide && listFilter === "dropped") {
    listFilter = "all";
    document.querySelectorAll("[data-status-filter]").forEach((other) => {
      const isActive = other.dataset.statusFilter === "all";
      other.classList.toggle("is-active", isActive);
      other.setAttribute("aria-pressed", String(isActive));
    });
  }
}

function setupMyList() {
  const searchInput = document.getElementById("list-search-input");
  let searchTimer = null;
  searchInput?.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      listSearchQuery = searchInput.value.trim();
      resetListBatch();
      renderMyList();
    }, 120);
  });
  const filtersToggle = document.getElementById("list-filters-toggle");
  const filtersSheet = document.getElementById("list-filters-sheet");
  // 181: expandido por padrão; minimiza só se a pessoa quiser
  // (e o site lembra da escolha neste aparelho).
  let filtersOpen = true;
  try {
    filtersOpen = localStorage.getItem("animstar.listFiltersOpen.v1") !== "0";
  } catch { /* padrão expandido */ }
  if (filtersSheet) filtersSheet.hidden = !filtersOpen;
  filtersToggle?.setAttribute("aria-expanded", String(filtersOpen));
  filtersToggle?.addEventListener("click", () => {
    const open = filtersSheet.hidden;
    filtersSheet.hidden = !open;
    filtersToggle.setAttribute("aria-expanded", String(open));
    try {
      localStorage.setItem("animstar.listFiltersOpen.v1", open ? "1" : "0");
    } catch { /* preferência só nesta visita */ }
  });
  document.getElementById("list-filters-clear")
    ?.addEventListener("click", clearListFilters);
  document.getElementById("list-compact-toggle")
    ?.addEventListener("click", () => {
      listCompactMode = !listCompactMode;
      try {
        localStorage.setItem("animstar.listCompact.v1", listCompactMode ? "1" : "0");
      } catch { /* preferência só nesta visita */ }
      renderMyList();
    });
  document.getElementById("minha-lista-voltar").addEventListener("click", () => goBackOrHome());
  document.getElementById("minha-lista-estatisticas").addEventListener("click", openStats);
  document.querySelectorAll("[data-type-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      listTypeFilter = button.dataset.typeFilter;
      resetListBatch();
      syncDroppedFilterVisibility();
      document.querySelectorAll("[data-type-filter]").forEach((other) => {
        const isActive = other === button;
        other.classList.toggle("is-active", isActive);
        other.setAttribute("aria-pressed", String(isActive));
      });
      renderMyList();
    });
  });
  document.getElementById("list-rating-filter").addEventListener("change", (event) => {
    listRatingFilter = Number(event.target.value) || 0;
    resetListBatch();
    renderMyList();
  });
  document.getElementById("list-genre-filter").addEventListener("change", (event) => {
    listGenreFilter = event.target.value;
    resetListBatch();
    renderMyList();
  });
  document.querySelectorAll("[data-status-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      listFilter = button.dataset.statusFilter;
      resetListBatch();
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
  "Super Power": "Superpoderes", "Science Fiction": "Ficção científica",
  "School Life": "Escolar", Crime: "Crime", Family: "Família",
  Isekai: "Isekai", Gore: "Violência gráfica", Mature: "Maduro",
  Cooking: "Culinária", Workplace: "Trabalho", Youth: "Juventude",
  Zombies: "Zumbis", Documentary: "Documentário", Friendship: "Amizade",
  Tragedy: "Tragédia", "Mahou Shoujo": "Garota mágica",
  "Mahou Shounen": "Garoto mágico", "Gender Bender": "Troca de gênero",
  "Anime Influenced": "Influência de anime", Tokusatsu: "Tokusatsu",
  Political: "Política", Medical: "Médico", Doujinshi: "Doujinshi",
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
      "canonicalTitle,titles,abbreviatedTitles,synopsis,startDate,endDate,status,episodeCount,episodeLength,averageRating,ageRating,ageRatingGuide,subtype,posterImage,coverImage,youtubeVideoId",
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

/* ---------- Detalhes de série/filme (TMDB) ----------
   Sinopse em pt-BR direto da fonte; se a TMDB não tiver
   sinopse em português daquele título (acontece em títulos
   obscuros), buscamos a em inglês e ela passa pela mesma
   tradução automática dos animes, com aviso honesto.
   Duração média do episódio de série: a TMDB nem sempre traz
   episode_run_time (Breaking Bad, por exemplo, vem vazio —
   conferido em 17/12/2026); nesse caso, calculamos a média
   das durações reais dos episódios da 1ª temporada. É uma
   estimativa, e a tela diz isso. */
const tmdbDetailCache = new Map(); // "series:1396" → detalhe normalizado
const TV_STATUS_PT = {
  "Returning Series": "Em exibição",
  Ended: "Finalizada",
  Canceled: "Cancelada",
  "In Production": "Em produção",
  Planned: "Planejada",
  Pilot: "Piloto",
};
const MOVIE_STATUS_PT = {
  Released: "Lançado",
  "Post Production": "Pós-produção",
  "In Production": "Em produção",
  Planned: "Planejado",
  Rumored: "Rumor",
  Canceled: "Cancelado",
};


/* ---------- Onde assistir + trailer (v21, itens 53–54) ----------
   Séries/filmes: TMDB watch/providers (região BR) e videos.
   Anime: trailer da Kitsu (youtubeVideoId); "onde assistir" só
   quando o mesmo título existe na TMDB com correspondência
   confiável (nome exato + ano + gênero animação) — sem
   confiança, a tela diz honestamente que não sabe. Nunca
   inventamos disponibilidade. */
// WATCH_PURE_START
function normalizeTitleKey(value) {
  return String(value || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/* Escolhe o melhor trailer do YouTube: oficial > trailer >
   teaser, português > qualquer idioma, mais recente. */
function pickTrailer(videos) {
  const list = (videos || []).filter(
    (v) => v && v.site === "YouTube" && v.key && /^(Trailer|Teaser)$/.test(v.type || ""));
  if (!list.length) return null;
  const score = (v) =>
    (v.official ? 8 : 0)
    + (v.type === "Trailer" ? 4 : 0)
    + (v.iso_639_1 === "pt" ? 2 : 0);
  const best = [...list].sort((a, b) =>
    score(b) - score(a)
    || String(b.published_at || "").localeCompare(String(a.published_at || "")))[0];
  return { youtubeId: best.key, name: best.name || "Trailer oficial" };
}

const WATCH_GROUPS = [
  ["flatrate", "Incluso na assinatura"],
  ["free", "Grátis"],
  ["ads", "Grátis com anúncios"],
  ["rent", "Alugar"],
  ["buy", "Comprar"],
];

function normalizeWatchProviders(br) {
  if (!br || typeof br !== "object") return null;
  const groups = [];
  for (const [key, label] of WATCH_GROUPS) {
    const providers = (br[key] || [])
      .filter((p) => p && p.provider_name)
      .sort((a, b) => (a.display_priority ?? 99) - (b.display_priority ?? 99))
      .map((p) => ({
        name: p.provider_name,
        logo: p.logo_path ? `${TMDB_CONFIG.image}/w92${p.logo_path}` : null,
      }));
    if (providers.length) groups.push({ key, label, providers });
  }
  if (!groups.length) return null;
  return { link: typeof br.link === "string" ? br.link : null, groups };
}

/* Correspondência confiável anime (Kitsu) → TMDB: nome exato
   (normalizado) entre os títulos conhecidos, gênero animação
   (16) e ano a no máximo 1 de distância; precisa ser único. */
function matchAnimeOnTmdb(results, titles, year) {
  const keys = new Set((titles || []).map(normalizeTitleKey).filter(Boolean));
  if (!keys.size) return null;
  const matches = (results || []).filter((r) => {
    if (!r || !(r.genre_ids || []).includes(16)) return false;
    const names = [r.name, r.title, r.original_name, r.original_title]
      .map(normalizeTitleKey).filter(Boolean);
    if (!names.some((n) => keys.has(n))) return false;
    const date = r.first_air_date || r.release_date || "";
    const resultYear = Number(date.slice(0, 4)) || null;
    if (year && resultYear && Math.abs(resultYear - year) > 1) return false;
    return true;
  });
  return matches.length === 1 ? matches[0] : null;
}
// WATCH_PURE_END

const animeWatchCache = new Map(); // kitsu id → watchProviders|null

async function fetchAnimeWatchProviders(snapshot, attrs) {
  const cacheKey = String(snapshot.externalId);
  if (animeWatchCache.has(cacheKey)) return animeWatchCache.get(cacheKey);
  let result = null;
  try {
    const isMovie = attrs?.subtype === "movie";
    const titles = [attrs?.canonicalTitle, attrs?.titles?.en, snapshot.title];
    const year = Number(String(attrs?.startDate || "").slice(0, 4)) || null;
    const query = titles.find(Boolean);
    if (query) {
      const search = await tmdbFetch(`search/${isMovie ? "movie" : "tv"}`, {
        query, include_adult: "false",
      });
      const match = matchAnimeOnTmdb(search.results, titles, year);
      if (match) {
        const data = await tmdbFetch(
          `${isMovie ? "movie" : "tv"}/${match.id}/watch/providers`, { language: "pt-BR" });
        result = normalizeWatchProviders(data.results?.BR);
      }
    }
  } catch { result = null; }
  animeWatchCache.set(cacheKey, result);
  return result;
}

/* Seção "Onde assistir" com as logos dos streamings (BR). */
function buildWatchSection(watchProviders, { honestEmpty = false } = {}) {
  const section = document.createElement("section");
  section.className = "detail__watch";
  const title = document.createElement("h3");
  title.className = "detail__subtitle";
  title.textContent = "Onde assistir";
  section.appendChild(title);

  if (!watchProviders) {
    if (!honestEmpty) return null;
    const note = document.createElement("p");
    note.className = "detail__source-note";
    note.textContent = "Não temos informação confiável de onde este título está disponível no Brasil agora.";
    section.appendChild(note);
    return section;
  }

  watchProviders.groups.forEach((group) => {
    const row = document.createElement("div");
    row.className = "watch-group";
    const label = document.createElement("span");
    label.className = "watch-group__label";
    label.textContent = group.label;
    row.appendChild(label);
    const chips = document.createElement("div");
    chips.className = "watch-group__chips";
    group.providers.forEach((provider) => {
      const chip = document.createElement(watchProviders.link ? "a" : "span");
      chip.className = "watch-chip";
      if (watchProviders.link) {
        chip.href = watchProviders.link;
        chip.target = "_blank";
        chip.rel = "noopener noreferrer";
        chip.title = `Ver onde assistir: ${provider.name}`;
      }
      if (provider.logo) {
        const img = document.createElement("img");
        img.src = provider.logo;
        img.alt = "";
        img.loading = "lazy";
        img.width = 28;
        img.height = 28;
        chip.appendChild(img);
      }
      const name = document.createElement("span");
      name.textContent = provider.name;
      chip.appendChild(name);
      chips.appendChild(chip);
    });
    row.appendChild(chips);
    section.appendChild(row);
  });

  const note = document.createElement("p");
  note.className = "detail__source-note";
  note.textContent = "Disponibilidade no Brasil via TMDB (dados JustWatch) — pode mudar a qualquer momento.";
  section.appendChild(note);
  return section;
}

/* Trailer leve: miniatura + botão play; o iframe do YouTube
   (domínio sem cookies) só entra quando a pessoa toca. */
function buildTrailerSection(trailer) {
  if (!trailer?.youtubeId || !/^[\w-]{6,20}$/.test(trailer.youtubeId)) return null;
  const section = document.createElement("section");
  section.className = "detail__trailer";
  const title = document.createElement("h3");
  title.className = "detail__subtitle";
  title.textContent = "Trailer";
  section.appendChild(title);

  const frame = document.createElement("div");
  frame.className = "trailer-frame";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "trailer-frame__button";
  button.setAttribute("aria-label", `Assistir ao trailer: ${trailer.name || "Trailer oficial"}`);
  const thumb = document.createElement("img");
  thumb.src = `https://i.ytimg.com/vi/${trailer.youtubeId}/hqdefault.jpg`;
  thumb.alt = "";
  thumb.loading = "lazy";
  const play = document.createElement("span");
  play.className = "trailer-frame__play";
  play.setAttribute("aria-hidden", "true");
  play.textContent = "▶";
  button.append(thumb, play);
  button.addEventListener("click", () => {
    const iframe = document.createElement("iframe");
    iframe.src = `https://www.youtube-nocookie.com/embed/${trailer.youtubeId}?autoplay=1&rel=0`;
    iframe.title = trailer.name || "Trailer oficial";
    iframe.allow = "accelerometer; autoplay; encrypted-media; picture-in-picture";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    frame.replaceChildren(iframe);
  });
  frame.appendChild(button);
  section.appendChild(frame);
  return section;
}

async function fetchTmdbDetail(mediaType, externalId) {
  const cacheKey = `${mediaType.id}:${externalId}`;
  if (tmdbDetailCache.has(cacheKey)) return tmdbDetailCache.get(cacheKey);
  const path = `${mediaType.tmdbPath}/${encodeURIComponent(externalId)}`;
  const data = await tmdbFetch(path, {
    append_to_response: mediaType.id === "movie"
      ? "credits,release_dates,videos,watch/providers"
      : "credits,content_ratings,videos,watch/providers",
  });

  let overview = (data.overview || "").trim();
  let overviewLanguage = overview ? "pt-BR" : null;
  if (!overview) {
    try {
      const fallback = await tmdbFetch(path, { language: "en-US" });
      overview = (fallback.overview || "").trim();
      if (overview) overviewLanguage = "en";
    } catch { /* fica sem sinopse, com aviso na tela */ }
  }

  // Trailer (item 54): prefere oficial em português; sem um bom
  // em pt-BR, busca os vídeos em inglês (trailer original).
  let trailer = pickTrailer(data.videos?.results);
  if (!trailer) {
    try {
      const en = await tmdbFetch(path, { language: "en-US", append_to_response: "videos" });
      trailer = pickTrailer(en.videos?.results);
    } catch { /* sem trailer: a seção some, sem erro */ }
  }

  const cast = (data.credits?.cast || []).slice(0, 8).map((person) => ({
    id: person.id || null,
    name: person.name,
    character: person.character || null,
    profilePath: person.profile_path || null,
  }));
  const crew = data.credits?.crew || [];
  const posterCandidates = [
    tmdbPosterUrl(data.poster_path, "w500"),
    tmdbPosterUrl(data.poster_path, "w342"),
    tmdbPosterUrl(data.backdrop_path, "w780"),
  ].filter(Boolean);

  const detail = {
    kind: "tmdb",
    title: data.name || data.title || "Sem título",
    originalTitle: data.original_name || data.original_title || null,
    overview,
    overviewLanguage,
    posterCandidates,
    poster: tmdbPosterUrl(data.poster_path, "w342"),
    genres: (data.genres || [])
      .map((genre) => TMDB_GENRE_PT[genre.name] || genre.name)
      .filter(Boolean),
    genreIds: (data.genres || []).map((genre) => genre.id).filter(Boolean),
    originalLanguage: data.original_language || null,
    ageRating: mediaType.id === "movie"
      ? pickTmdbCertification(
          (data.release_dates?.results || [])
            .filter((row) => row.iso_3166_1 === "BR")
            .flatMap((row) => (row.release_dates || []).map((entry) => entry.certification)),
          (data.release_dates?.results || [])
            .filter((row) => row.iso_3166_1 === "US")
            .flatMap((row) => (row.release_dates || []).map((entry) => entry.certification)))
      : pickTmdbCertification(
          (data.content_ratings?.results || [])
            .filter((row) => row.iso_3166_1 === "BR").map((row) => row.rating),
          (data.content_ratings?.results || [])
            .filter((row) => row.iso_3166_1 === "US").map((row) => row.rating)),
    vote: Number(data.vote_average) > 0 ? Number(data.vote_average) : null,
    voteCount: Number(data.vote_count) || 0,
    companies: (data.production_companies || []).map((c) => c.name).filter(Boolean),
    cast,
    tagline: (data.tagline || "").trim() || null,
    trailer,
    watchProviders: normalizeWatchProviders(data["watch/providers"]?.results?.BR),
  };

  if (mediaType.id === "series") {
    const regularSeasons = (data.seasons || [])
      .filter((season) => season.season_number >= 1)
      .sort((a, b) => a.season_number - b.season_number);
    detail.seasons = regularSeasons.map((season) => ({
      number: season.season_number,
      name: season.name || `Temporada ${season.season_number}`,
      episodeCount: season.episode_count || 0,
      airDate: season.air_date || null,
    }));
    detail.seasonCounts = detail.seasons.map((season) => season.episodeCount);
    detail.totalSeasons = data.number_of_seasons || detail.seasons.length || null;
    detail.totalEpisodes = data.number_of_episodes
      || detail.seasonCounts.reduce((sum, n) => sum + n, 0) || null;
    detail.firstAirDate = data.first_air_date || null;
    detail.lastAirDate = data.last_air_date || null;
    detail.statusLabel = TV_STATUS_PT[data.status] || data.status || null;
    detail.creators = (data.created_by || []).map((c) => c.name).filter(Boolean);
    detail.networks = (data.networks || []).map((n) => n.name).filter(Boolean);
    detail.hasSpecials = (data.seasons || []).some((season) => season.season_number === 0);

    const runTimes = (data.episode_run_time || []).filter((n) => Number(n) > 0);
    if (runTimes.length) {
      detail.episodeDurationMinutes = Math.round(
        runTimes.reduce((sum, n) => sum + Number(n), 0) / runTimes.length);
      detail.durationIsEstimate = false;
    } else {
      // Média das durações reais dos episódios da 1ª temporada
      // (tenta as próximas se a 1ª não tiver durações).
      detail.episodeDurationMinutes = null;
      detail.durationIsEstimate = true;
      for (const season of detail.seasons.slice(0, 3)) {
        if (!season.episodeCount) continue;
        try {
          const seasonData = await tmdbFetch(
            `tv/${encodeURIComponent(externalId)}/season/${season.number}`);
          const runtimes = (seasonData.episodes || [])
            .map((episode) => Number(episode.runtime))
            .filter((n) => Number.isFinite(n) && n > 0);
          if (runtimes.length) {
            detail.episodeDurationMinutes = Math.round(
              runtimes.reduce((sum, n) => sum + n, 0) / runtimes.length);
            break;
          }
        } catch { /* tenta a próxima temporada */ }
      }
    }
  } else {
    detail.releaseDate = data.release_date || null;
    detail.runtime = Number(data.runtime) > 0 ? Number(data.runtime) : null;
    detail.episodeDurationMinutes = detail.runtime;
    detail.durationIsEstimate = false;
    detail.statusLabel = MOVIE_STATUS_PT[data.status] || data.status || null;
    detail.directors = crew.filter((person) => person.job === "Director")
      .map((person) => person.name).filter(Boolean);
    detail.budget = Number(data.budget) > 0 ? Number(data.budget) : null;
    detail.revenue = Number(data.revenue) > 0 ? Number(data.revenue) : null;
    detail.totalEpisodes = null;
    detail.totalSeasons = null;
    detail.seasonCounts = null;
  }

  tmdbDetailCache.set(cacheKey, detail);
  return detail;
}

/* Snapshot de card/lista ganha os metadados do detalhe TMDB. */
function enrichSnapshotFromTmdb(snapshot, detail) {
  if (!detail) return snapshot;
  snapshot.title = detail.title || snapshot.title;
  if (detail.poster) snapshot.poster = detail.poster;
  if (detail.posterCandidates?.length) snapshot.posterCandidates = detail.posterCandidates;
  snapshot.totalEpisodes = detail.totalEpisodes || null;
  snapshot.totalSeasons = detail.totalSeasons || null;
  snapshot.seasonCounts = detail.seasonCounts?.length ? detail.seasonCounts : null;
  snapshot.episodeDurationMinutes = detail.episodeDurationMinutes || null;
  snapshot.genres = detail.genres?.length ? detail.genres : snapshot.genres;
  if (detail.genreIds?.length) snapshot.genreIds = detail.genreIds;
  if (detail.originalLanguage) snapshot.originalLanguage = detail.originalLanguage;
  snapshot.ageRating = detail.ageRating || snapshot.ageRating;
  snapshot.releaseDate = detail.releaseDate || detail.firstAirDate || snapshot.releaseDate;
  snapshot.metaLoaded = true;
  return snapshot;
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
   simplesmente não mostra botões — nada de ligação inventada.

   3.0 (item 131, TODOS os animes): anterior/próxima seguem só
   as temporadas PRINCIPAIS (TV/ONA). Especial, filme ou OVA no
   meio do caminho (ex.: o especial de Nanatsu no Taizai entre a
   2ª e a 3ª temporada) não quebra a cadeia: a busca atravessa
   esses títulos seguindo o mesmo papel (prequel/sequel) até a
   temporada principal vizinha, então dá para navegar da 1ª até
   a última e voltar. O especial/filme/OVA continua aparecendo
   em "Relacionados", com o formato no rótulo. */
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
// Temporada principal = isMainSeasonSnapshot (3.2, item 134):
// especial/filme/OVA/música e mini-temporada curtinha ficam em
// Relacionados e a cadeia de temporadas atravessa por eles, em
// TODOS os animes. Subtype desconhecido conta como principal:
// sem prova de que é especial, não some da cadeia.
function isMainSeasonEntry(entry) {
  return isMainSeasonSnapshot(entry?.snapshot);
}
function relatedRoleLabel(entry) {
  if ((entry.role === "prequel" || entry.role === "sequel")
      && !isMainSeasonEntry(entry)) {
    // Vizinho que não é temporada principal: o rótulo diz o
    // que ele é, para não parecer temporada anterior/próxima.
    if (isMiniSeasonSnapshot(entry.snapshot)) return "Mini-temporada";
    return FORMAT_LABELS[entry.snapshot.subtype] || "Relacionado";
  }
  return RELATION_ROLE_PT[entry.role] || "Relacionado";
}
const relationsCache = new Map(); // kitsu id → { previous, next, related }
const relationEntriesCache = new Map(); // kitsu id → entradas cruas

async function fetchAnimeRelationEntries(externalId) {
  const cacheKey = String(externalId);
  if (relationEntriesCache.has(cacheKey)) {
    return relationEntriesCache.get(cacheKey);
  }
  const params = new URLSearchParams({
    include: "destination",
    "page[limit]": "20",
    "fields[mediaRelationships]": "role,destination",
    "fields[anime]":
      "canonicalTitle,titles,abbreviatedTitles,subtype,startDate,status,episodeCount,episodeLength,posterImage,coverImage,averageRating,userCount,ageRating,ageRatingGuide",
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
    const seen = new Set();
    (json.data || []).forEach((rel) => {
      const role = rel.attributes?.role;
      const dest = rel.relationships?.destination?.data;
      if (!role || !dest || dest.type !== "anime") return;
      const entry = included.get(String(dest.id));
      if (!entry) return;
      const dedupeKey = `${role}:${dest.id}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      const attrs = entry.attributes || {};
      entries.push({
        role,
        startDate: attrs.startDate || "",
        raw: entry,
        snapshot: entrySnapshot(entry, MEDIA_TYPES.anime),
      });
    });
    relationEntriesCache.set(cacheKey, entries);
    return entries;
  } finally {
    clearTimeout(timeout);
  }
}

/* Temporada principal vizinha numa direção: segue prequel
   (anterior) ou sequel (próxima) atravessando especial, filme,
   OVA e música, até achar uma temporada principal (TV/ONA).
   Proteção contra ciclo e contra franquia gigante: no máximo
   24 títulos atravessados. Falha de rede num elo só encerra
   aquele ramo — os outros candidatos continuam. */
async function resolveMainSeasonNeighbor(startId, direction, directEntries) {
  const role = direction === "previous" ? "prequel" : "sequel";
  const visited = new Set([String(startId)]);
  const queue = directEntries.filter((e) => e.role === role);
  const dateKey = (e) => e.startDate
    || (direction === "next" ? "9999-12-31" : "");
  let hops = 0;
  while (queue.length && hops < 24) {
    // Anterior: o vizinho mais recente primeiro. Próxima: o
    // mais cedo primeiro. É a ordem cronológica da franquia.
    queue.sort((a, b) => direction === "previous"
      ? dateKey(b).localeCompare(dateKey(a))
      : dateKey(a).localeCompare(dateKey(b)));
    const entry = queue.shift();
    const id = String(entry.snapshot.externalId);
    if (visited.has(id)) continue;
    visited.add(id);
    hops += 1;
    if (isMainSeasonEntry(entry)) return entry;
    const nextEntries = await fetchAnimeRelationEntries(id).catch(() => []);
    nextEntries.forEach((e) => {
      if (e.role === role && !visited.has(String(e.snapshot.externalId))) {
        queue.push(e);
      }
    });
  }
  return null;
}

async function fetchAnimeRelations(externalId) {
  const cacheKey = String(externalId);
  if (relationsCache.has(cacheKey)) return relationsCache.get(cacheKey);
  const entries = await fetchAnimeRelationEntries(externalId);
  const [previous, next] = await Promise.all([
    resolveMainSeasonNeighbor(externalId, "previous", entries),
    resolveMainSeasonNeighbor(externalId, "next", entries),
  ]);
  const chosen = new Set(
    [previous, next].filter(Boolean).map((e) => String(e.snapshot.externalId)));
  const byDate = (a, b) => a.startDate.localeCompare(b.startDate);
  const relatedSeen = new Set();
  const related = entries
    .filter((e) => RELATION_ROLE_PT[e.role]
      && e.snapshot.subtype !== "music" // abertura/encerramento não entra
      && !chosen.has(String(e.snapshot.externalId)))
    .sort(byDate)
    .filter((e) => {
      const id = String(e.snapshot.externalId);
      if (relatedSeen.has(id)) return false;
      relatedSeen.add(id);
      return true;
    })
    .slice(0, 8);
  const relations = { previous, next, related };
  relationsCache.set(cacheKey, relations);
  return relations;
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
    refreshCandidates: posterRefreshFor(snapshot, MEDIA_TYPES.anime),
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
    `Ver detalhes de ${snapshot.title} (${relatedRoleLabel(entry)})`
  );
  const thumb = document.createElement("span");
  thumb.className = "detail__related-thumb";
  thumb.appendChild(createPosterWrap({
    title: snapshot.title,
    candidates: snapshot.posterCandidates,
    refreshCandidates: posterRefreshFor(snapshot, MEDIA_TYPES.anime),
  }));
  const role = document.createElement("span");
  role.className = "detail__related-role";
  role.textContent = relatedRoleLabel(entry);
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
  detailSnapshots.set(`${mediaType.id}:${snapshot.externalId}`, { snapshot, mediaType });
  navigateTo({ name: "detail", mediaType: mediaType.id, externalId: String(snapshot.externalId) });
}

function showDetailView(snapshot, mediaType = MEDIA_TYPES.anime, { scroll = true } = {}) {
  document.body.dataset.mediaType = mediaType.id;
  detailState = {
    snapshot,
    mediaType,
    // undefined = buscando · objeto = achou · null = falhou
    // (relações de franquia só existem para anime/Kitsu)
    relations: mediaType.id === "anime"
      ? relationsCache.get(String(snapshot.externalId))
      : { previous: null, next: null, related: [] },
  };
  hideAllViews();
  currentView = "detail";
  document.getElementById("anime-detalhes").hidden = false;
  updateHelpButton();
  if (scroll) window.scrollTo({ top: 0, behavior: "smooth" });
  renderDetail(null);
  const fetchDetail = mediaType.source === "tmdb"
    ? fetchTmdbDetail(mediaType, snapshot.externalId)
    : fetchAnimeDetail(snapshot.externalId);
  fetchDetail
    .then((detail) => {
      if (currentView === "detail" && detailState?.snapshot.externalId === snapshot.externalId
          && detailState?.mediaType.id === mediaType.id) {
        renderDetail(detail);
      }
    })
    .catch((error) => {
      console.error("ANIMSTAR: falha ao carregar detalhes", error);
      if (currentView === "detail" && detailState?.snapshot.externalId === snapshot.externalId
          && detailState?.mediaType.id === mediaType.id) {
        renderDetail(null, true);
      }
    });
  // Temporada anterior/próxima em paralelo: se falhar, a página
  // continua completa, só sem os botões de navegação.
  if (mediaType.id === "anime" && detailState.relations === undefined) {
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


/* Indicar título para amigo (v27, item 109): cai nas
   notificações dele; ele decide se coloca na lista. Nada
   entra na lista de ninguém sem permissão. */
function buildRecommendBox(snapshot, mediaType) {
  const wrap = document.createElement("div");
  wrap.className = "recommend-box";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "btn btn--ghost btn--small";
  toggle.textContent = "🎁 Indicar para um amigo";
  const panel = document.createElement("div");
  panel.className = "recommend-panel";
  panel.hidden = true;
  toggle.addEventListener("click", async () => {
    panel.hidden = !panel.hidden;
    if (panel.hidden || panel.children.length) return;
    const note = document.createElement("p");
    note.className = "detail__list-text";
    note.textContent = "Carregando seus amigos…";
    panel.appendChild(note);
    await loadFriendships().catch(() => {});
    panel.replaceChildren();
    const friendIds = [...mutualFriendIds()]
      .filter((id) => !blockedByMe.has(id));
    if (!friendIds.length) {
      const empty = document.createElement("p");
      empty.className = "detail__list-text";
      empty.textContent = "Você ainda não tem amigos mútuos para indicar. "
        + "Siga alguém e, quando a pessoa seguir de volta, vocês viram amigos.";
      panel.appendChild(empty);
      return;
    }
    const label = document.createElement("p");
    label.className = "detail__list-text";
    label.textContent = `Indicar “${snapshot.title}” para:`;
    panel.appendChild(label);
    friendIds.forEach((friendId) => {
      const profile = friendProfiles.get(friendId);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn--cyan btn--small recommend-friend";
      button.textContent = profile
        ? `${personDisplayName(profile)} (@${profile.username})`
        : "Amigo";
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          await restFetch("/rest/v1/rpc/recommend_title", {
            method: "POST",
            body: {
              p_to: friendId,
              p_media_type: mediaType.id,
              p_source: mediaType.source,
              p_external_id: String(snapshot.externalId),
              p_title: snapshot.title,
              p_poster: isStableImageUrl(snapshot.poster)
                ? snapshot.poster : null,
            },
          });
          showToast(`🎁 Indicação enviada para ${profile ? personDisplayName(profile) : "seu amigo"}!`);
          panel.hidden = true;
        } catch (error) {
          console.error("ANIMSTAR: falha ao indicar", error);
          showToast(isMissingTableError(error)
            ? "A indicação está quase lá: falta rodar o SQL v15 no Supabase."
            : "Não consegui enviar a indicação agora. Tente de novo.");
          button.disabled = false;
        }
      });
      panel.appendChild(button);
    });
  });
  wrap.append(toggle, panel);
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
  if (currentUser()) area.appendChild(buildRecommendBox(snapshot, mediaType));

  const saved = myItems.get(itemKey(mediaType.id, mediaType.source, snapshot.externalId));
  if (!currentUser()) {
    const text = document.createElement("p");
    text.className = "detail__list-text";
    text.textContent = mediaType.id === "movie"
      ? "Entre na sua conta para salvar este filme, marcar se já assistiu e dar sua nota."
      : `Entre na sua conta para salvar ${mediaType.article === "uma" ? "esta" : "este"} ${mediaType.singular}, marcar a pasta, o episódio e sua nota.`;
    const login = document.createElement("button");
    login.type = "button";
    login.className = "btn btn--cyan btn--small";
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
    text.textContent = `${mediaType.article === "uma" ? "Esta" : "Este"} ${mediaType.singular} ainda não está na sua lista. Dê sua nota (se quiser) e escolha a pasta:`;
    area.appendChild(text);
    let detailRating = null;
    const ratingBox = document.createElement("div");
    ratingBox.className = "status-rating detail__rating-picker";
    const ratingLabel = document.createElement("p");
    ratingLabel.className = "status-rating__label";
    ratingLabel.textContent = "Sua nota (opcional)";
    ratingBox.append(ratingLabel,
      createRatingPicker(null, (value) => { detailRating = value; }));
    area.appendChild(ratingBox);
    const options = document.createElement("div");
    options.className = "detail__status-options";
    // Correção 29: "Já assisti" pergunta quando foi.
    const choices = [];
    mediaType.statuses.forEach((status) => {
      if (status === "completed") {
        choices.push(["completed-now", "✓ Assisti agora"]);
        choices.push(["completed-past", "✓ Já assisti faz tempo"]);
      } else {
        choices.push([status, STATUS_LABELS[status]]);
      }
    });
    choices.forEach(([choice, label]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "status-option";
      button.textContent = label;
      button.addEventListener("click", async () => {
        if (!confirmJapaneseAnimation(snapshot, mediaType)) return;
        let completion = null;
        let status = choice;
        if (choice === "completed-now") {
          status = "completed";
          completion = { when: "now" };
        } else if (choice === "completed-past") {
          status = "completed";
          completion = readPastCompletionDates(
            "detalhes-completion-started", "detalhes-completion-finished", null);
          if (!completion) return;
        }
        options.querySelectorAll("button").forEach((b) => { b.disabled = true; });
        try {
          await addSnapshotToList(snapshot, mediaType, status, completion, detailRating);
          showToast(completion?.when === "now"
            ? "✓ Assistido agora."
            : completion?.when === "past"
              ? "✓ Já assisti faz tempo."
              : `✓ Na lista: ${label}.`);
        } catch (error) {
          console.error("ANIMSTAR: falha ao adicionar pelos detalhes", error);
          if (error.status === 409) {
            await loadMyItems().catch(() => {});
            refreshCardButtons();
            renderDetailListArea();
          } else {
            showToast("Não consegui salvar agora. Tente de novo.");
            options.querySelectorAll("button").forEach((b) => { b.disabled = false; });
          }
        }
      });
      options.appendChild(button);
    });
    area.appendChild(options);
    // Datas opcionais na mesma tela (v28 item 114).
    const dates = document.createElement("div");
    dates.className = "completion-dates completion-dates--detail";
    const datesTitle = document.createElement("p");
    datesTitle.className = "completion-dates__title";
    datesTitle.textContent = "Se já assistiu faz tempo, quando foi? (opcional)";
    const datesRow = document.createElement("div");
    datesRow.className = "completion-dates__row";
    const today = localDateKey(new Date());
    [["Comecei em", "detalhes-completion-started"],
     ["Terminei em", "detalhes-completion-finished"]].forEach(([label, id]) => {
      const field = document.createElement("label");
      field.className = "field";
      const span = document.createElement("span");
      span.textContent = label;
      const input = document.createElement("input");
      input.type = "date";
      input.id = id;
      input.max = today;
      field.append(span, input);
      datesRow.appendChild(field);
    });
    dates.append(datesTitle, datesRow);
    area.appendChild(dates);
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

/* Moderação (SQL v8): o dono apaga uma tradução guardada
   errada/envenenada; na próxima leitura o site traduz de novo
   e guarda a versão certa. Também limpa os caches locais. */
async function deleteSharedSynopsis(mediaType, externalId, hash) {
  await restFetch(
    "/rest/v1/synopsis_translations"
    + `?media_type=eq.${encodeURIComponent(mediaType.id)}`
    + `&source=eq.${encodeURIComponent(mediaType.source)}`
    + `&external_id=eq.${encodeURIComponent(externalId)}`
    + `&language=eq.${encodeURIComponent(SYNOPSIS_TARGET_LANGUAGE)}`
    + `&original_hash=eq.${encodeURIComponent(hash)}`,
    { method: "DELETE" }
  );
  const key = synopsisCacheKey(mediaType, externalId);
  synopsisMemoryCache.delete(key);
  try {
    const cache = readLocalSynopsisCache();
    delete cache[key];
    localStorage.setItem(SYNOPSIS_LOCAL_CACHE_KEY, JSON.stringify(cache));
  } catch { /* sem localStorage: nada a limpar */ }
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
function buildSynopsisSection(info, synopsis, snapshot, mediaType, sourceName = "Kitsu", label = "Sinopse") {
  const original = synopsis?.text?.trim() || "";
  const originalLanguage = synopsis?.language || mediaType.synopsisLanguage;
  const head = document.createElement("div");
  head.className = "detail__synopsis-head";
  const title = document.createElement("h3");
  title.className = "detail__subtitle detail__subtitle--synopsis";
  title.textContent = label;
  head.appendChild(title);

  const body = document.createElement("p");
  body.className = "detail__synopsis";
  body.setAttribute("aria-live", "polite");
  const note = document.createElement("p");
  note.className = "detail__source-note";

  if (!original) {
    body.textContent = `${label} não informada pela ${sourceName}.`;
    info.append(head, body);
    return;
  }
  if (originalLanguage === SYNOPSIS_TARGET_LANGUAGE
      || looksPortuguese(original)) {
    body.textContent = original;
    note.textContent = `${label} em português, como publicada na ${sourceName}.`;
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
  if (isAdmin()) {
    const moderate = document.createElement("button");
    moderate.type = "button";
    moderate.className = "btn btn--ghost detail__synopsis-toggle";
    moderate.textContent = "Apagar tradução guardada (moderação)";
    moderate.addEventListener("click", async () => {
      if (!window.confirm(
        "Apagar a tradução guardada desta sinopse? "
        + "Na próxima leitura, o site traduz de novo.")) return;
      moderate.disabled = true;
      try {
        await deleteSharedSynopsis(
          mediaType, snapshot.externalId, synopsisHash(original));
        translated = null;
        mode = "error";
        note.dataset.message =
          "Tradução guardada apagada (moderação). "
          + "Toque em “Tentar traduzir de novo” para gerar outra.";
        paint();
        showToast("Tradução guardada apagada.");
      } catch (error) {
        console.error("ANIMSTAR: falha ao apagar tradução", error);
        moderate.disabled = false;
        showToast("Não consegui apagar agora. Confira se o SQL v8 já rodou e se você é admin.");
      }
    });
    head.appendChild(moderate);
  }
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
      note.textContent = "Tradução automática (MyMemory) do texto em inglês "
        + `da ${sourceName}. Nomes e termos podem variar um pouco.`;
    } else if (mode === "en") {
      body.classList.remove("detail__synopsis--loading");
      body.textContent = original;
      toggle.textContent = "Ver tradução (português)";
      toggle.hidden = !translated;
      note.textContent = `${label} original em inglês, como publicada na ${sourceName}.`;
    } else if (mode === "error") {
      body.classList.remove("detail__synopsis--loading");
      body.textContent = original;
      toggle.hidden = true;
      note.textContent = note.dataset.message
        || `Não consegui traduzir agora. ${label} original em inglês, da ${sourceName}.`;
    }
  };

  const load = async () => {
    mode = "loading";
    retry.hidden = true;
    toggle.hidden = false;
    toggle.textContent = "Ver original (inglês)";
    body.classList.add("detail__synopsis--loading");
    body.textContent = "Traduzindo…";
    note.textContent = "";
    try {
      translated = await resolveSynopsisTranslation(
        mediaType, snapshot.externalId, original,
        (done, total) => {
          if (stillHere() && mode === "loading" && total > 1) {
            body.textContent = `Traduzindo… (parte ${done} de ${total})`;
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
          + `${label} original em inglês — tente de novo amanhã.`
        : "Não consegui traduzir agora (conexão ou serviço de tradução). "
          + `${label} original em inglês, da ${sourceName}.`;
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

/* Chip de gênero que leva ao catálogo daquele gênero.
   Se o gênero não está na lista navegável, vira só texto. */
function genreChipButton(genreName, mediaTypeId) {
  const found = genresForType(mediaTypeId)
    .find((genre) => genre.name.toLowerCase() === String(genreName).toLowerCase());
  if (!found) {
    const chip = document.createElement("span");
    chip.className = "genre-chip";
    chip.textContent = genreName;
    return chip;
  }
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "genre-chip genre-chip--btn";
  chip.textContent = genreName;
  chip.setAttribute("aria-label", `Ver catálogo de ${genreName}`);
  chip.addEventListener("click", () =>
    navigateTo({ name: "catalog", mediaType: mediaTypeId, genreId: found.id, sort: "popularidade" }));
  return chip;
}

/* Gêneros bem visíveis logo abaixo do título (correção 32):
   chips clicáveis para o catálogo do gênero. Antes eles
   ficavam depois da grade de informações e passavam
   despercebidos (ex.: Cyberpunk: Edgerunners). */
function appendDetailGenresTop(info, genreNames, mediaTypeId) {
  const names = [...new Set((genreNames || []).filter(Boolean))];
  if (!names.length) return;
  const chips = document.createElement("p");
  chips.className = "detail__genres detail__genres--top";
  const label = document.createElement("span");
  label.className = "detail__genres-label";
  label.textContent = "Gêneros";
  chips.appendChild(label);
  names.forEach((genre) => chips.appendChild(genreChipButton(genre, mediaTypeId)));
  info.appendChild(chips);
}

/* Página de detalhes de série/filme (dados da TMDB). */
function renderTmdbDetail(detail, failed = false) {
  const { snapshot, mediaType } = detailState;
  if (detail) detailState.detail = detail;
  const state = document.getElementById("detalhes-state");
  const content = document.getElementById("detalhes-conteudo");
  state.replaceChildren();
  content.replaceChildren();

  if (detail) enrichSnapshotFromTmdb(snapshot, detail);
  const title = detail
    ? (pickDisplayTitle(
        { translated: detail.title, original: detail.originalTitle },
        titleMode()) || snapshot.title)
    : snapshot.title;
  if (detail) {
    rememberTitleVariants(mediaType.source, snapshot.externalId, {
      translated: detail.title, original: detail.originalTitle,
    });
    snapshot.title = title;
    snapshot.titleVariants = {
      translated: detail.title, original: detail.originalTitle,
    };
  }
  const candidates = detail?.posterCandidates?.length
    ? detail.posterCandidates
    : snapshot.posterCandidates || (snapshot.poster ? [snapshot.poster] : []);

  const layout = document.createElement("div");
  layout.className = "detail__layout";
  const detailPoster = createPosterWrap({
    title, candidates, large: true, ageRating: detail?.ageRating || snapshot.ageRating,
    refreshCandidates: posterRefreshFor(snapshot, mediaType, { large: true }),
  });
  layout.appendChild(detailPoster);
  lazyAgeBadge(detailPoster, snapshot, mediaType);

  const info = document.createElement("div");
  info.className = "detail__info";
  const heading = document.createElement("h2");
  heading.className = "detail__title";
  heading.id = "detalhes-title";
  heading.textContent = title;
  info.appendChild(heading);

  const altTitle = detail
    ? (titleMode() === "original" ? detail.title : detail.originalTitle)
    : null;
  if (altTitle && altTitle !== title) {
    const alt = document.createElement("p");
    alt.className = "detail__alt-titles";
    alt.textContent = altTitle;
    info.appendChild(alt);
  }
  if (detail?.tagline) {
    const tagline = document.createElement("p");
    tagline.className = "detail__alt-titles";
    tagline.textContent = `“${detail.tagline}”`;
    info.appendChild(tagline);
  }
  appendDetailGenresTop(info, detail?.genres || snapshot.genres, mediaType.id);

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
    text.textContent = `Não consegui carregar as informações ${mediaType.article === "uma" ? "desta" : "deste"} ${mediaType.singular} agora. Verifique sua internet e tente de novo.`;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--ghost";
    retry.textContent = "Tentar de novo";
    retry.addEventListener("click", () => openDetail(snapshot, mediaType));
    errorBox.append(text, retry);
    info.appendChild(errorBox);
  }

  if (detail) {
    const facts = document.createElement("dl");
    facts.className = "detail__facts";
    const ratingText = detail.vote
      ? `★ ${detail.vote.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} de 10`
        + (detail.voteCount ? ` (${detail.voteCount.toLocaleString("pt-BR")} votos)` : "")
      : null;
    if (mediaType.id === "series") {
      const start = formatDate(detail.firstAirDate);
      const year = detail.firstAirDate ? detail.firstAirDate.slice(0, 4) : null;
      facts.append(
        detailFact("Estreia", start),
        detailFact("Status", detail.statusLabel),
        detailFact("Temporadas e episódios",
          detail.totalSeasons || detail.totalEpisodes
            ? `${detail.totalSeasons || "?"} ${detail.totalSeasons === 1 ? "temporada" : "temporadas"} · ${detail.totalEpisodes || "?"} episódios`
            : null),
        detailFact("Duração média do episódio",
          detail.episodeDurationMinutes
            ? `~${detail.episodeDurationMinutes} min${detail.durationIsEstimate ? " (estimativa pela 1ª temporada)" : ""}`
            : null),
        detailFact("Nota na TMDB", ratingText),
        detailFact("Classificação indicativa", detail.ageRating?.full || null),
        detailFact("Criação", detail.creators.join(", ") || null),
        detailFact("Onde passa / passou", detail.networks.join(", ") || null),
        detailFact("Produtoras", detail.companies.join(", ") || null),
      );
      if (detail.lastAirDate && detail.lastAirDate !== detail.firstAirDate) {
        facts.appendChild(detailFact("Último episódio", formatDate(detail.lastAirDate)));
      }
    } else {
      const release = formatDate(detail.releaseDate);
      const year = detail.releaseDate ? detail.releaseDate.slice(0, 4) : null;
      const money = (value) => value
        ? value.toLocaleString("pt-BR", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
        : null;
      facts.append(
        detailFact("Lançamento", release),
        detailFact("Status", detail.statusLabel),
        detailFact("Duração", detail.runtime ? formatWatchTime(detail.runtime) : null),
        detailFact("Nota na TMDB", ratingText),
        detailFact("Classificação indicativa", detail.ageRating?.full || null),
        detailFact("Direção", detail.directors.join(", ") || null),
        detailFact("Produtoras", detail.companies.join(", ") || null),
      );
      if (detail.budget) facts.appendChild(detailFact("Orçamento", money(detail.budget)));
      if (detail.revenue) facts.appendChild(detailFact("Bilheteria", money(detail.revenue)));
    }
    info.appendChild(facts);

    buildSynopsisSection(
      info,
      { text: detail.overview, language: detail.overviewLanguage },
      snapshot, mediaType, "TMDB"
    );
    if (detail.overview && detail.overviewLanguage === "en") {
      const note = document.createElement("p");
      note.className = "detail__source-note";
      note.textContent = "A TMDB ainda não tem a sinopse em português deste título — por isso ela veio em inglês e foi traduzida automaticamente.";
      info.appendChild(note);
    }

    const watchSection = buildWatchSection(detail.watchProviders, { honestEmpty: true });
    if (watchSection) info.appendChild(watchSection);
    const trailerSection = buildTrailerSection(detail.trailer);
    if (trailerSection) info.appendChild(trailerSection);

    if (mediaType.id === "series" && detail.seasons?.length) {
      // Temporadas marcáveis (v22, item 60): o conteúdo é
      // desenhado por renderDetailSeasons(), que também redesenha
      // depois de cada marcação sem recarregar a página.
      const seasonsBox = document.createElement("div");
      seasonsBox.className = "detail__seasons";
      seasonsBox.id = "detalhes-temporadas";
      info.appendChild(seasonsBox);
    }

    if (detail.cast.length) {
      const castTitle = document.createElement("h3");
      castTitle.className = "detail__subtitle";
      castTitle.textContent = "Elenco principal";
      const castRow = document.createElement("div");
      castRow.className = "detail__cast-row";
      detail.cast.forEach((person) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "detail__cast-person";
        button.disabled = !person.id;
        button.setAttribute("aria-label",
          `Ver página de ${person.name}`);
        const photo = person.profilePath
          ? `https://image.tmdb.org/t/p/w92${person.profilePath}` : null;
        if (photo) {
          const img = document.createElement("img");
          img.src = photo;
          img.alt = "";
          img.loading = "lazy";
          button.appendChild(img);
        } else {
          const fallback = document.createElement("span");
          fallback.className = "detail__cast-fallback";
          fallback.textContent = "🎭";
          button.appendChild(fallback);
        }
        const name = document.createElement("span");
        name.className = "detail__cast-name";
        name.textContent = person.name;
        button.appendChild(name);
        if (person.character) {
          const character = document.createElement("span");
          character.className = "detail__cast-char";
          character.textContent = `como ${person.character}`;
          button.appendChild(character);
        }
        if (person.id) {
          button.addEventListener("click", () => openPerson(person.id));
        }
        castRow.appendChild(button);
      });
      info.append(castTitle, castRow);
    }
  }

  const listArea = document.createElement("div");
  listArea.className = "detail__list-area";
  listArea.id = "detalhes-lista";
  info.appendChild(listArea);

  layout.appendChild(info);
  content.appendChild(layout);

  const whoArea = document.createElement("div");
  whoArea.className = "comments who-watched";
  whoArea.id = "detalhes-quem-assistiu";
  whoArea.hidden = true;
  content.appendChild(whoArea);
  const commentsArea = document.createElement("div");
  commentsArea.className = "comments";
  commentsArea.id = "detalhes-comentarios";
  content.appendChild(commentsArea);

  renderDetailListArea();
  renderDetailSeasons();
  renderWhoWatched();
  renderComments();
  if (detail) applyPendingScroll();
}

function renderDetail(detail, failed = false) {
  if (!detailState) return;
  if (detailState.mediaType.source === "tmdb") {
    renderTmdbDetail(detail, failed);
    return;
  }
  const { snapshot } = detailState;
  const state = document.getElementById("detalhes-state");
  const content = document.getElementById("detalhes-conteudo");
  state.replaceChildren();
  content.replaceChildren();

  const attrs = detail?.attrs || {};
  const animeDetailVariants = {
    translated: attrs.titles?.en || attrs.canonicalTitle || null,
    original: attrs.titles?.ja_jp || attrs.titles?.zh_cn || attrs.titles?.en_jp || attrs.canonicalTitle || null,
  };
  const title = (detail
    ? pickDisplayTitle(animeDetailVariants, titleMode()) : null)
    || snapshot.title;
  const candidates = detail
    ? posterCandidatesFromAttrs(attrs, { largeFirst: true })
    : snapshot.posterCandidates || (snapshot.poster ? [snapshot.poster] : []);
  // Mantém o snapshot atualizado com o total/capa estáveis dos detalhes.
  if (detail) {
    snapshot.title = title;
    snapshot.titleVariants = animeDetailVariants;
    rememberTitleVariants("kitsu", snapshot.externalId, animeDetailVariants);
    if (attrs.episodeCount) snapshot.totalEpisodes = attrs.episodeCount;
    if (attrs.episodeLength) {
      snapshot.episodeDurationMinutes = attrs.episodeLength;
      durationCache.set(durationCacheKey("kitsu", snapshot.externalId), attrs.episodeLength);
      saveDurationCache();
    }
    const stable = candidates.find(isStableImageUrl);
    if (stable) snapshot.poster = stable;
    snapshot.posterCandidates = candidates;
    snapshot.titles = attrs.titles || snapshot.titles;
    snapshot.abbreviatedTitles = attrs.abbreviatedTitles || snapshot.abbreviatedTitles;
    snapshot.subtype = attrs.subtype || snapshot.subtype;
    snapshot.genres = detail.genres.map((name) => GENRE_PT[name] || name);
    snapshot.ageRating = classifyAnimeAge(attrs.ageRating, attrs.ageRatingGuide)
      || snapshot.ageRating;
    rememberItemMeta("kitsu", snapshot.externalId, {
      genres: snapshot.genres, age: snapshot.ageRating,
    });
  }

  const layout = document.createElement("div");
  layout.className = "detail__layout";
  const detailPoster = createPosterWrap({
    title, candidates, large: true, ageRating: snapshot.ageRating,
    refreshCandidates: posterRefreshFor(snapshot, detailState.mediaType, { large: true }),
  });
  layout.appendChild(detailPoster);
  lazyAgeBadge(detailPoster, snapshot, detailState.mediaType);

  const info = document.createElement("div");
  info.className = "detail__info";
  const heading = document.createElement("h2");
  heading.className = "detail__title";
  heading.id = "detalhes-title";
  heading.textContent = title;
  info.appendChild(heading);
  const seasonEl = document.createElement("p");
  seasonEl.className = "detail__season-label";
  seasonEl.hidden = true;
  info.appendChild(seasonEl);
  lazySeasonLabel(seasonEl, snapshot);

  const altTitles = [attrs.titles?.en, attrs.titles?.en_jp, attrs.titles?.ja_jp]
    .filter((t) => t && t !== title);
  if (altTitles.length) {
    const alt = document.createElement("p");
    alt.className = "detail__alt-titles";
    alt.textContent = altTitles.join(" · ");
    info.appendChild(alt);
  }
  appendDetailGenresTop(info,
    detail ? detail.genres.map((genre) => GENRE_PT[genre] || genre) : snapshot.genres,
    "anime");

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
      detailFact("Lançamento", start),
      detailFact("Status de exibição", AIRING_STATUS_PT[attrs.status] || attrs.status || null),
      detailFact("Episódios",
        attrs.episodeCount
          ? `${attrs.episodeCount}${attrs.episodeLength ? ` · ${attrs.episodeLength} min cada` : ""}`
          : "Total ainda não informado"),
      (() => {
        // v27 item 102: nota do anime é a do MyAnimeList;
        // sem a chave do MAL, mostra a da Kitsu indicada.
        const fact = detailFact(
          MAL_CONFIG.clientId ? "Nota no MyAnimeList" : "Nota na Kitsu",
          rating ? `★ ${rating} de 10` : null);
        if (MAL_CONFIG.clientId) {
          const dd = fact.querySelector("dd");
          const dt = fact.querySelector("dt");
          fetchMalAnime(snapshot.externalId).then((mal) => {
            const label = malMeanLabel(mal?.mean);
            if (!dd.isConnected) return;
            if (label) {
              dd.textContent = `★ ${label} de 10`;
              dd.classList.remove("detail__unknown");
            } else {
              dt.textContent = "Nota na Kitsu";
            }
          }).catch(() => {});
        }
        return fact;
      })(),
      detailFact("Criador original", detail.creators.join(", ") || null),
      detailFact("Direção", detail.directors.join(", ") || null),
      detailFact("Estúdio (empresa que animou)", detail.studios.join(", ") || null),
      detailFact("Produtoras", detail.productionCompanies.join(", ") || null),
      detailFact("Classificação indicativa",
        classifyAnimeAge(attrs.ageRating, attrs.ageRatingGuide)?.full || null),
      detailFact("Tipo", attrs.subtype || null),
    );
    if (end && attrs.endDate !== attrs.startDate) {
      facts.appendChild(detailFact("Terminou em", end));
    }
    info.appendChild(facts);

    buildSynopsisSection(info, { text: attrs.synopsis, language: "en" }, snapshot, detailState.mediaType, "Kitsu");

    // Onde assistir (v21): só com correspondência confiável na
    // TMDB; enquanto busca, um aviso discreto no lugar.
    const watchSlot = document.createElement("div");
    watchSlot.id = "detalhes-onde-assistir";
    const watchLoading = document.createElement("p");
    watchLoading.className = "detail__source-note";
    watchLoading.textContent = "Procurando onde assistir no Brasil…";
    watchSlot.appendChild(watchLoading);
    info.appendChild(watchSlot);
    const watchToken = detailState;
    fetchAnimeWatchProviders(snapshot, attrs).then((providers) => {
      if (detailState !== watchToken || !watchSlot.isConnected) return;
      const section = buildWatchSection(providers, { honestEmpty: true });
      watchSlot.replaceChildren(...(section ? [section] : []));
    }).catch(() => { watchSlot.replaceChildren(); });

    const trailerSection = buildTrailerSection(
      attrs.youtubeVideoId ? { youtubeId: attrs.youtubeVideoId, name: "Trailer oficial" } : null);
    if (trailerSection) info.appendChild(trailerSection);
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

  const whoArea = document.createElement("div");
  whoArea.className = "comments who-watched";
  whoArea.id = "detalhes-quem-assistiu";
  whoArea.hidden = true;
  content.appendChild(whoArea);
  const commentsArea = document.createElement("div");
  commentsArea.className = "comments";
  commentsArea.id = "detalhes-comentarios";
  content.appendChild(commentsArea);

  renderDetailRelations();
  renderDetailListArea();
  renderWhoWatched();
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
function publicRestFetch(path, options = {}) {
  if (currentUser()) return restFetch(path, options);
  return supabaseFetch(path, options);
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

/* Likes (v17, item 49): a contagem vem de uma função do
   banco que devolve só números — quem curtiu não é público.
   Antes do SQL v9, o botão aparece desligado com aviso. */
async function fetchCommentLikeCounts(commentIds) {
  const ids = [...new Set((commentIds || []).filter(Boolean))];
  if (!ids.length) return { available: true, counts: new Map() };
  try {
    const path = "/rest/v1/rpc/comment_like_counts";
    const options = { method: "POST", body: { target_comment_ids: ids } };
    const data = currentUser()
      ? await restFetch(path, options)
      : await supabaseFetch(path, options);
    const counts = new Map();
    Object.entries(data || {}).forEach(([id, row]) => {
      counts.set(id, {
        count: Number(row?.count) || 0,
        liked: row?.liked === true,
      });
    });
    return { available: true, counts };
  } catch {
    return { available: false, counts: new Map() };
  }
}

function createCommentElement(comment, author, context = {}) {
  const isReply = Boolean(comment.parent_id);
  const li = document.createElement("li");
  li.className = `comment${isReply ? " comment--reply" : ""}`;

  const head = document.createElement("div");
  head.className = "comment__head";
  const name = author?.display_name?.trim() || author?.username || "Usuário ANIMSTAR";
  if (author?.username) {
    // Nome/foto do autor abrem o perfil público da pessoa.
    const authorBtn = document.createElement("button");
    authorBtn.type = "button";
    authorBtn.className = "comment__author-btn";
    authorBtn.setAttribute("aria-label", `Ver perfil de ${name} (@${author.username})`);
    authorBtn.appendChild(createAvatarFor(author, name, "avatar--small"));
    const authorEl = document.createElement("span");
    authorEl.className = "comment__author";
    authorEl.textContent = name;
    authorEl.appendChild(createLevelEmoji(author.id));
    const username = document.createElement("span");
    username.className = "comment__username";
    username.textContent = `@${author.username}`;
    authorBtn.append(authorEl, username);
    authorBtn.addEventListener("click", () => openPublicProfile(author.username));
    head.appendChild(authorBtn);
  } else {
    head.appendChild(createAvatarFor(author, name, "avatar--small"));
    const authorEl = document.createElement("span");
    authorEl.className = "comment__author";
    authorEl.textContent = name;
    if (author?.id) authorEl.appendChild(createLevelEmoji(author.id));
    head.appendChild(authorEl);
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

  const actions = document.createElement("div");
  actions.className = "comment__actions";

  // Like: um por pessoa, tocar de novo tira.
  const likeState = context.likeCounts?.get(comment.id) || { count: 0, liked: false };
  const likeButton = document.createElement("button");
  likeButton.type = "button";
  likeButton.className = `comment__action${likeState.liked ? " is-liked" : ""}`;
  const paintLike = () => {
    likeButton.textContent = context.likesAvailable
      ? `${likeState.liked ? "♥" : "♡"} ${likeState.count.toLocaleString("pt-BR")}`
      : "♡ Curtir";
    likeButton.setAttribute("aria-pressed", String(likeState.liked));
    likeButton.setAttribute("aria-label", context.likesAvailable
      ? `${likeState.liked ? "Tirar like" : "Dar like"} (${likeState.count} ${likeState.count === 1 ? "like" : "likes"})`
      : "Likes ligam depois da atualização do banco (SQL v9)");
  };
  paintLike();
  if (!context.likesAvailable) {
    likeButton.disabled = true;
    likeButton.title = "Likes e respostas ligam depois da atualização do banco (SQL v9).";
  }
  likeButton.addEventListener("click", async () => {
    if (!currentUser()) {
      openAuthModal("login", "Entre ou crie sua conta grátis para dar like nos comentários.");
      return;
    }
    likeButton.disabled = true;
    const wasLiked = likeState.liked;
    likeState.liked = !wasLiked;
    likeState.count = Math.max(0, likeState.count + (wasLiked ? -1 : 1));
    likeButton.classList.toggle("is-liked", likeState.liked);
    paintLike();
    try {
      if (wasLiked) {
        await restFetch(
          `/rest/v1/comment_likes?comment_id=eq.${comment.id}&user_id=eq.${currentUser().id}`,
          { method: "DELETE" });
      } else {
        await restFetch("/rest/v1/comment_likes", {
          method: "POST",
          body: { comment_id: comment.id, user_id: currentUser().id },
          prefer: "return=representation",
        });
      }
    } catch (error) {
      console.error("ANIMSTAR: falha ao dar like", error);
      likeState.liked = wasLiked;
      likeState.count = Math.max(0, likeState.count + (wasLiked ? 1 : -1));
      likeButton.classList.toggle("is-liked", likeState.liked);
      paintLike();
      showToast(isMissingTableError(error)
        ? "Os likes estão quase lá: falta rodar a atualização do banco (SQL v9)."
        : /limite/i.test(error.message || "")
          ? "Você deu likes demais em pouco tempo. Espere um pouquinho. ✦"
          : "Não consegui registrar o like agora. Verifique sua internet e tente de novo.");
    } finally {
      likeButton.disabled = false;
    }
  });
  actions.appendChild(likeButton);

  // Responder: um nível só, embaixo do comentário original.
  let replyForm = null;
  if (!isReply) {
    const replyButton = document.createElement("button");
    replyButton.type = "button";
    replyButton.className = "comment__action";
    replyButton.textContent = "↩ Responder";
    replyButton.addEventListener("click", () => {
      if (!currentUser()) {
        openAuthModal("login", "Entre ou crie sua conta grátis para responder comentários.");
        return;
      }
      if (replyForm) {
        replyForm.hidden = !replyForm.hidden;
        if (!replyForm.hidden) replyForm.querySelector("textarea")?.focus();
        return;
      }
      replyForm = document.createElement("form");
      replyForm.className = "comment-form comment-reply-form";
      const textarea = document.createElement("textarea");
      textarea.rows = 2;
      textarea.maxLength = COMMENT_MAX;
      textarea.placeholder = `Responder a ${name}…`;
      textarea.setAttribute("aria-label", `Responder ao comentário de ${name}`);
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
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "btn btn--ghost btn--small";
      cancel.textContent = "Cancelar";
      cancel.addEventListener("click", () => { replyForm.hidden = true; });
      const submit = document.createElement("button");
      submit.type = "submit";
      submit.className = "btn btn--amber btn--small";
      submit.textContent = "Responder";
      row.append(spoilerLabel, counter, cancel, submit);
      const message = document.createElement("p");
      message.className = "auth-message";
      message.hidden = true;
      replyForm.append(textarea, row, message);
      replyForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const body = textarea.value.trim();
        if (!body) {
          message.textContent = "Escreva alguma coisa antes de responder. ✦";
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
              media_type: comment.media_type,
              source: comment.source,
              external_id: String(comment.external_id),
              body,
              is_spoiler: spoilerBox.checked,
              parent_id: comment.id,
            },
            prefer: "return=representation",
          });
          showToast("✦ Resposta publicada!");
          renderComments();
        } catch (error) {
          console.error("ANIMSTAR: falha ao responder comentário", error);
          message.textContent = isMissingTableError(error) || isMissingColumnError(error)
            || /parent_id/i.test(error.message || "")
            ? "As respostas estão quase lá: falta rodar a atualização do banco (SQL v9)."
            : /limite/i.test(error.message || "")
              ? "Você comentou bastante em pouco tempo. Espere alguns minutos e tente de novo. ✦"
              : "Não consegui publicar agora. Verifique sua internet e tente de novo.";
          message.hidden = false;
          submit.disabled = false;
          submit.textContent = "Responder";
        }
      });
      li.appendChild(replyForm);
      textarea.focus();
    });
    actions.appendChild(replyButton);
  }

  const isOwnComment = currentUser() && comment.user_id === currentUser().id;
  if (currentUser() && !isOwnComment) {
    const report = document.createElement("button");
    report.type = "button";
    report.className = "comment__action";
    report.textContent = "⚑ Denunciar";
    report.addEventListener("click", () => reportContent({ commentId: comment.id }, report));
    const block = document.createElement("button");
    block.type = "button";
    block.className = "comment__action";
    block.textContent = "🚫 Bloquear autor";
    block.addEventListener("click", () =>
      toggleBlock(author || { id: comment.user_id, username: "" }, block));
    actions.append(report, block);
  }
  if (isOwnComment || isAdmin()) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "comment__delete";
    remove.textContent = isOwnComment
      ? (isReply ? "Apagar minha resposta" : "Apagar meu comentário")
      : "Apagar (moderação)";
    remove.addEventListener("click", async () => {
      if (!window.confirm(isOwnComment
        ? (isReply ? "Apagar sua resposta?" : "Apagar seu comentário e as respostas dele?")
        : "Apagar este comentário? (moderação do dono)")) return;
      remove.disabled = true;
      try {
        await restFetch(`/rest/v1/comments?id=eq.${comment.id}`, { method: "DELETE" });
        showToast(isReply ? "Resposta apagada." : "Comentário apagado.");
        renderComments();
      } catch (error) {
        console.error("ANIMSTAR: falha ao apagar comentário", error);
        remove.disabled = false;
        showToast("Não consegui apagar agora. Verifique sua internet e tente de novo.");
      }
    });
    actions.appendChild(remove);
  }
  li.appendChild(actions);

  const replies = context.repliesByParent?.get(comment.id) || [];
  if (!isReply && replies.length) {
    const list = document.createElement("ul");
    list.className = "comment__replies";
    replies.forEach((reply) =>
      list.appendChild(createCommentElement(reply, context.authors?.get(reply.user_id), context)));
    li.appendChild(list);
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
          : /limite/i.test(error.message || "")
            ? "Você comentou bastante em pouco tempo. Espere alguns minutos e tente de novo. ✦"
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
    note.textContent = `Entre na sua conta para comentar e elogiar ${mediaType.article === "uma" ? "esta" : "este"} ${mediaType.singular}.`;
    const login = document.createElement("button");
    login.type = "button";
    login.className = "btn btn--cyan btn--small";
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
      `&order=created_at.desc&limit=100`;
    let comments = await publicRestFetch(query);
    if (!stillHere()) return;
    comments = comments || [];
    let likes = await fetchCommentLikeCounts(comments.map((c) => c.id));
    if (!stillHere()) return;
    if (likes.available && comments.length) {
      // Com o SQL v9, garante as respostas dos comentários
      // principais mesmo se a primeira página vier cheia.
      const topIds = comments.filter((c) => !c.parent_id).map((c) => c.id);
      if (topIds.length) {
        try {
          const replies = await publicRestFetch(
            `/rest/v1/comments?select=*&parent_id=in.(${topIds.join(",")})`
            + "&order=created_at.asc&limit=200");
          const known = new Set(comments.map((c) => c.id));
          (replies || []).forEach((reply) => {
            if (!known.has(reply.id)) comments.push(reply);
          });
          likes = await fetchCommentLikeCounts(comments.map((c) => c.id));
        } catch { /* respostas já vieram na primeira busca */ }
      }
    }
    if (!stillHere()) return;
    const authors = await fetchCommentAuthors(comments.map((c) => c.user_id));
    if (!stillHere()) return;
    ensureLevelInfos(comments.map((c) => c.user_id)).catch(() => {});
    listWrap.replaceChildren();
    title.textContent = `💬 Comentários${comments.length ? ` (${comments.length})` : ""}`;
    if (!comments.length) {
      const empty = document.createElement("p");
      empty.className = "comments__empty";
      empty.textContent = `Nenhum comentário ainda — seja a primeira estrela a falar ${mediaType.article === "uma" ? "desta" : "deste"} ${mediaType.singular}. ✦`;
      listWrap.appendChild(empty);
      return;
    }
    if (!likes.available) {
      const note = document.createElement("p");
      note.className = "comments__note";
      note.textContent = "✦ Likes e respostas ligam depois da atualização do banco (SQL v9).";
      listWrap.appendChild(note);
    }
    const repliesByParent = new Map();
    comments.filter((c) => c.parent_id).forEach((reply) => {
      const listForParent = repliesByParent.get(reply.parent_id) || [];
      listForParent.push(reply);
      repliesByParent.set(reply.parent_id, listForParent);
    });
    repliesByParent.forEach((listForParent, parentId) => {
      repliesByParent.set(parentId,
        listForParent.filter((r) => !blockedByMe.has(r.user_id))
          .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))));
    });
    const context = {
      authors,
      repliesByParent,
      likeCounts: likes.counts,
      likesAvailable: likes.available,
    };
    const list = document.createElement("ul");
    list.className = "comments__list";
    list.id = "comentarios-lista";
    comments.filter((c) => !c.parent_id && !blockedByMe.has(c.user_id)).forEach((comment) =>
      list.appendChild(createCommentElement(comment, authors.get(comment.user_id), context)));
    listWrap.appendChild(list);
  } catch (error) {
    if (!stillHere()) return;
    listWrap.replaceChildren();
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent = isMissingTableError(error)
      ? "✦ Os comentários estão quase lá! Falta só rodar a atualização do banco (arquivo supabase-schema-v2.sql) no Supabase — depois disso, a conversa aparece aqui."
      : "Não consegui carregar os comentários agora. Verifique sua internet e abra a página de novo.";
    listWrap.appendChild(note);
  }
}

/* ---------- Cards do catálogo (DOM seguro, sem innerHTML) ---------- */
function entrySnapshot(entry, mediaType) {
  if (mediaType.source === "tmdb") {
    const poster = tmdbPosterUrl(entry.poster_path, "w342");
    const tmdbVariants = {
      translated: entry.name || entry.title || null,
      original: entry.original_name || entry.original_title || null,
      year: Number(String(entry.first_air_date || entry.release_date || "").slice(0, 4)) || null,
    };
    rememberTitleVariants(mediaType.source, entry.id, tmdbVariants);
    return {
      externalId: String(entry.id),
      title: pickDisplayTitle(tmdbVariants, titleMode())
        || `${mediaType.singular} sem título`,
      titleVariants: tmdbVariants,
      poster,
      posterCandidates: [
        poster,
        tmdbPosterUrl(entry.poster_path, "w500"),
        tmdbPosterUrl(entry.backdrop_path, "w780"),
      ].filter(Boolean),
      totalEpisodes: null,
      totalSeasons: null,
      seasonCounts: null,
      episodeDurationMinutes: null,
      genres: tmdbGenreNames(mediaType.id, entry.genre_ids),
      genreIds: Array.isArray(entry.genre_ids) ? entry.genre_ids : [],
      originalLanguage: entry.original_language || null,
      ageRating: null, // lista da TMDB não traz; selo busca sob demanda
      releaseDate: entry.first_air_date || entry.release_date || null,
      popularity: Number(entry.popularity) || null,
      vote: Number(entry.vote_average) > 0 ? Number(entry.vote_average) : null,
      metaLoaded: false,
    };
  }
  const attrs = entry.attributes || {};
  const candidates = posterCandidatesFromAttrs(attrs);
  const animeVariants = {
    translated: attrs.titles?.en || attrs.canonicalTitle || null,
    original: attrs.titles?.ja_jp || attrs.titles?.zh_cn || attrs.titles?.en_jp || attrs.canonicalTitle || null,
    year: Number(String(attrs.startDate || "").slice(0, 4)) || null,
  };
  rememberTitleVariants(mediaType.source, entry.id, animeVariants);
  return {
    externalId: String(entry.id),
    title: pickDisplayTitle(animeVariants, titleMode())
      || `${mediaType.singular} sem título`,
    titleVariants: animeVariants,
    // poster = primeira URL estável (para o banco); candidates =
    // todas, incluindo a assinada temporária, para exibir na hora.
    poster: candidates.find(isStableImageUrl) || null,
    posterCandidates: candidates,
    totalEpisodes: attrs.episodeCount || null,
    episodeDurationMinutes: attrs.episodeLength || null,
    subtype: attrs.subtype || null,
    status: attrs.status || null,
    titles: attrs.titles || null,
    abbreviatedTitles: attrs.abbreviatedTitles || [],
    genres: null, // vem dos detalhes ao adicionar/abrir
    ageRating: classifyAnimeAge(attrs.ageRating, attrs.ageRatingGuide),
    releaseDate: attrs.startDate || null,
    popularity: Number(attrs.userCount) || null,
    vote: attrs.averageRating ? Number(attrs.averageRating) / 10 : null,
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
  item.dataset.cardKey = `${mediaType.source}:${snapshot.externalId}`;

  const posterButton = createPosterWrap({
    title,
    candidates: snapshot.posterCandidates,
    onOpen: () => openDetail(snapshot, mediaType),
    ageRating: snapshot.ageRating,
    refreshCandidates: posterRefreshFor(snapshot, mediaType),
  });
  item.appendChild(posterButton);
  // Série/filme: selo busca a classificação BR quando o card
  // aparece na tela (a lista da TMDB não traz esse dado).
  lazyAgeBadge(posterButton.querySelector(".card__poster-wrap"), snapshot, mediaType);

  const body = document.createElement("div");
  body.className = "card__body";

  const heading = document.createElement("h3");
  heading.className = "card__title";
  const titleButton = document.createElement("button");
  titleButton.type = "button";
  titleButton.className = "card__title-btn";
  titleButton.textContent = title;
  titleButton.title = title;
  heading.title = title;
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
  if (mediaType.id === "anime") {
    const seasonEl = document.createElement("span");
    seasonEl.className = "card__season-label";
    seasonEl.hidden = true;
    meta.appendChild(seasonEl);
    lazySeasonLabel(seasonEl, snapshot);
  }
  const isTmdb = mediaType.source === "tmdb";
  const rating = isTmdb
    ? (Number(entry.vote_average) > 0
        ? Number(entry.vote_average).toLocaleString("pt-BR",
            { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        : null)
    : formatRating(attrs.averageRating);
  const ratingEl = document.createElement("span");
  ratingEl.className = "card__rating";
  const ratingSourceEl = document.createElement("span");
  ratingSourceEl.className = "card__rating-source";
  if (rating) {
    ratingEl.textContent = `★ ${rating}`;
    // Fonte indicada na tela (v27 item 102): anime = MAL
    // (reserva Kitsu enquanto a chave não liga), série/filme = TMDB.
    ratingSourceEl.textContent = isTmdb ? "TMDB" : "Kitsu";
    ratingEl.setAttribute("aria-label",
      `Nota ${rating} de 10 (${ratingSourceEl.textContent})`);
  } else {
    ratingEl.classList.add("card__rating--none");
    ratingEl.textContent = "sem nota ainda";
    ratingSourceEl.textContent = isTmdb ? "TMDB" : "Kitsu";
  }
  ratingEl.classList.add("card__rating-chip");
  posterButton.querySelector(".card__poster-wrap")?.appendChild(ratingEl);
  meta.append(ratingSourceEl);
  if (!isTmdb) lazyMalRating(ratingEl, ratingSourceEl, snapshot.externalId);
  if (!isTmdb && attrs.episodeCount) {
    const eps = document.createElement("span");
    eps.textContent = `${attrs.episodeCount} ep.`;
    meta.appendChild(eps);
  }
  const rawDate = isTmdb
    ? (entry.first_air_date || entry.release_date)
    : attrs.startDate;
  const date = formatDate(rawDate);
  if (date) {
    const dateEl = document.createElement("span");
    const isFuture = rawDate && rawDate > localDateKey(new Date());
    dateEl.textContent = isFuture ? `Estreia: ${date}` : date;
    if (isFuture) dateEl.className = "card__release";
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
    dedupeCatalogEntries(items, mediaType)
      .forEach((item) => fragment.appendChild(createCard(item, mediaType)));
    grid.appendChild(fragment);
    applyPendingScroll();
    if (typeof refreshRowArrows === "function") refreshRowArrows(grid);
  } catch (error) {
    console.error(`ANIMSTAR: falha ao carregar ${mediaType.label.toLowerCase()}`, error);
    setError(state, () => loadSection({ gridId, stateId, params, emptyMessage, mediaType }), mediaType);
  }
}

/* ---------- Sorteio "Me surpreenda" (v17, item 42) ----------
   Aperta o botão e cai um título da aba aberta. Logado: o
   sorteio pesa para os gêneros que a pessoa mais assiste e
   avalia bem, e nunca joga título que já está na lista dela.
   Visitante: popularidade + nota da fonte. Séries/filmes
   respeitam a regra das vitrines (sem turcos/árabes). */
let surpriseToken = 0;
let lastSurpriseKey = null;

async function fetchSurprisePool(mediaType, affinity) {
  const topGenres = topAffinityGenres(affinity, 3);
  const candidates = [];
  const seen = new Set();
  const pushCandidate = (entry, genres, popularityScore) => {
    const snapshot = entrySnapshot(entry, mediaType);
    const key = itemKey(mediaType.id, mediaType.source, snapshot.externalId);
    if (seen.has(key)) return;
    seen.add(key);
    snapshot.genres = genres?.length ? genres : snapshot.genres;
    candidates.push({
      entry,
      snapshot,
      genres: snapshot.genres || [],
      vote: snapshot.vote,
      popularityScore,
      key,
    });
  };

  if (mediaType.id === "anime") {
    const fields =
      "canonicalTitle,titles,abbreviatedTitles,subtype,episodeCount,episodeLength,averageRating,startDate,status,posterImage,coverImage,userCount,ageRating,ageRatingGuide,genres";
    const offsets = [0, 20, 40, 60, 100, 160];
    const randomOffset = () => offsets[Math.floor(Math.random() * offsets.length)];
    const requests = [{
      sort: "-userCount", "page[limit]": "20",
      "page[offset]": String(randomOffset()),
      include: "genres", "fields[anime]": fields, "fields[genres]": "name",
    }];
    topGenres.forEach((genreName) => {
      const genre = ANIME_GENRES.find((g) => g.name === genreName);
      if (!genre) return;
      requests.push({
        sort: "-userCount", "page[limit]": "20",
        "page[offset]": String(randomOffset()),
        "filter[categories]": genre.id,
        include: "genres", "fields[anime]": fields, "fields[genres]": "name",
      });
    });
    const pages = await Promise.allSettled(requests.map((params) => fetchAnimePage(params)));
    pages.forEach((result) => {
      if (result.status !== "fulfilled") return;
      const genreNames = new Map(
        (result.value.included || [])
          .filter((item) => item.type === "genres")
          .map((item) => [String(item.id), GENRE_PT[item.attributes?.name] || item.attributes?.name])
      );
      result.value.items.forEach((entry, index) => {
        const genres = (entry.relationships?.genres?.data || [])
          .map((rel) => genreNames.get(String(rel.id))).filter(Boolean);
        const users = Number(entry.attributes?.userCount) || 0;
        const popularityScore = Math.min(1,
          Math.max(0.15, Math.log10(users + 10) / 5.5) - index * 0.008);
        pushCandidate(entry, genres, popularityScore);
      });
    });
    return candidates;
  }

  const randomPage = (max) => String(1 + Math.floor(Math.random() * max));
  const requests = [{
    sort_by: "popularity.desc", "vote_count.gte": "100", page: randomPage(8),
  }];
  topGenres.forEach((genreName) => {
    const genre = genresForType(mediaType.id).find((g) => g.name === genreName);
    if (!genre) return;
    requests.push({
      sort_by: "popularity.desc", "vote_count.gte": "50",
      with_genres: String(genre.id), page: randomPage(5),
    });
  });
  const pages = await Promise.allSettled(requests.map((params) =>
    tmdbFetch(`discover/${mediaType.tmdbPath}`, { ...params, include_adult: "false" })));
  pages.forEach((result) => {
    if (result.status !== "fulfilled") return;
    // Mesma regra das vitrines: turcos/árabes fora do sorteio.
    filterJapaneseAnimation(filterTmdbVitrine(result.value.results || [])).forEach((entry, index) => {
      const popularity = Number(entry.popularity) || 0;
      const popularityScore = Math.min(1,
        Math.max(0.15, Math.log10(popularity + 10) / 3.2) - index * 0.008);
      pushCandidate(entry, tmdbGenreNames(mediaType.id, entry.genre_ids), popularityScore);
    });
  });
  return candidates;
}

function renderSurpriseLoading(mediaType) {
  document.getElementById("surprise-title").textContent =
    `Sorteando ${mediaType.article} ${mediaType.singular}…`;
  const content = document.getElementById("surprise-content");
  const box = document.createElement("div");
  box.className = "surprise-loading";
  const spinner = document.createElement("div");
  spinner.className = "spinner";
  spinner.setAttribute("aria-hidden", "true");
  const text = document.createElement("p");
  text.textContent = currentUser()
    ? "Olhando o que você costuma assistir para pesar o sorteio…"
    : "Misturando popularidade e nota para sortear…";
  box.append(spinner, text);
  content.replaceChildren(box);
}

function renderSurpriseResult(candidate, mediaType, affinity) {
  const { snapshot } = candidate;
  document.getElementById("surprise-title").textContent = "Caiu este aqui! ✦";
  const content = document.getElementById("surprise-content");
  const wrap = document.createElement("div");
  wrap.className = "surprise-result";
  wrap.appendChild(createPosterWrap({
    title: snapshot.title,
    candidates: snapshot.posterCandidates,
    ageRating: snapshot.ageRating,
    refreshCandidates: posterRefreshFor(snapshot, mediaType),
    onOpen: () => openDetail(snapshot, mediaType),
  }));
  const info = document.createElement("div");
  const title = document.createElement("h3");
  title.className = "surprise-result__title";
  title.textContent = snapshot.title;
  info.appendChild(title);
  const meta = document.createElement("p");
  meta.className = "surprise-result__meta";
  const metaParts = [];
  if (snapshot.vote) {
    metaParts.push(`★ ${Number(snapshot.vote).toLocaleString("pt-BR",
      { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`);
  }
  const date = formatDate(snapshot.releaseDate);
  if (date) metaParts.push(date);
  if (snapshot.totalEpisodes) metaParts.push(`${snapshot.totalEpisodes} ep.`);
  meta.textContent = metaParts.join(" · ") || mediaType.label;
  info.appendChild(meta);
  if (candidate.genres.length) {
    const genres = document.createElement("div");
    genres.className = "surprise-result__genres";
    candidate.genres.slice(0, 5).forEach((genre) => {
      const chip = document.createElement("span");
      chip.className = "genre-chip";
      chip.textContent = genre;
      genres.appendChild(chip);
    });
    info.appendChild(genres);
  }
  const matched = candidate.genres.filter((genre) => (affinity?.get(genre) || 0) > 0);
  const why = document.createElement("p");
  why.className = "surprise-result__why";
  why.textContent = matched.length
    ? `🎲 Sorteado com peso do seu gosto: você assiste bastante ${matched.slice(0, 3).join(", ")}.`
    : currentUser()
      ? "🎲 Sorteio ponderado pelo seu gosto, popularidade e nota — e fora da sua lista."
      : "🎲 Sorteio por popularidade e nota. Entre na conta para pesar pelo seu gosto!";
  info.appendChild(why);
  const actions = document.createElement("div");
  actions.className = "surprise-result__actions";
  const add = document.createElement("button");
  add.type = "button";
  add.className = "btn btn--amber btn--small";
  add.textContent = "+ Minha lista";
  add.addEventListener("click", () => requestAddToList(snapshot, mediaType));
  const again = document.createElement("button");
  again.type = "button";
  again.className = "btn btn--cyan btn--small";
  again.textContent = "🎲 Sortear outro";
  again.addEventListener("click", () => drawSurprise());
  const details = document.createElement("button");
  details.type = "button";
  details.className = "btn btn--ghost btn--small";
  details.textContent = "Ver detalhes";
  details.addEventListener("click", () => openDetail(snapshot, mediaType));
  actions.append(add, again, details);
  info.appendChild(actions);
  wrap.appendChild(info);
  content.replaceChildren(wrap);
  again.focus();
}

function renderSurpriseError(mediaType) {
  document.getElementById("surprise-title").textContent = "Ops! O sorteio tropeçou";
  const content = document.getElementById("surprise-content");
  const box = document.createElement("div");
  box.className = "surprise-loading";
  const text = document.createElement("p");
  text.textContent =
    `Não consegui buscar ${mediaType.label.toLowerCase()} agora. Verifique sua internet e tente de novo.`;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "btn btn--ghost";
  retry.textContent = "🎲 Tentar de novo";
  retry.addEventListener("click", () => drawSurprise());
  box.append(text, retry);
  content.replaceChildren(box);
}

async function drawSurprise() {
  const mediaType = activeMedia();
  const token = ++surpriseToken;
  renderSurpriseLoading(mediaType);
  try {
    let affinity = new Map();
    if (currentUser()) {
      if (!myItemsLoaded) await loadMyItems().catch(() => {});
      const watched = [...myItems.values()]
        .filter((item) => episodesWatched(item) > 0 || item.status === "completed");
      // Completa gêneros que faltam, sem travar o sorteio.
      await Promise.race([
        ensureItemDurations(watched).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 4000)),
      ]);
      affinity = genreAffinity(normalizedMyItems(), mediaType.id);
    }
    const pool = await fetchSurprisePool(mediaType, affinity);
    if (token !== surpriseToken || activeModal !== "surprise") return;
    let available = pool.filter((candidate) => !myItems.has(candidate.key));
    if (mediaType.id === "anime") {
      // 3.3 item 142: o sorteio respeita a ordem das
      // temporadas — 1ª para quem não assistiu, 2ª só com a
      // 1ª concluída, e assim por diante. Visitante: só
      // começo de cadeia. Confere os mais relevantes primeiro
      // para o sorteio não demorar.
      // Especial/mini/filme de franquia também ficam fora do
      // sorteio de anime (igual ao Pra você): o sorteio é de
      // temporada principal, na ordem.
      available = available.filter((candidate) =>
        isMainSeasonSnapshot(candidate.snapshot));
      const ranked = [...available].sort((a, b) =>
        surpriseCandidateWeight(b, affinity)
        - surpriseCandidateWeight(a, affinity)).slice(0, 48);
      available = await filterBySeasonOrder(ranked);
      if (token !== surpriseToken || activeModal !== "surprise") return;
    }
    const withoutLast = available.filter((candidate) => candidate.key !== lastSurpriseKey);
    const chosen = pickWeightedSurprise(
      withoutLast.length ? withoutLast : available, affinity);
    if (!chosen) throw new Error("sorteio sem candidatos");
    lastSurpriseKey = chosen.key;
    renderSurpriseResult(chosen, mediaType, affinity);
  } catch (error) {
    console.error("ANIMSTAR: falha no sorteio", error);
    if (token === surpriseToken && activeModal === "surprise") {
      renderSurpriseError(mediaType);
    }
  }
}


/* Roleta do "Quero ver" (item 88): gira entre os títulos que
   a pessoa guardou para depois e cai em um. */
let rouletteTimer = null;
function openRoulette() {
  const want = [...myItems.values()].filter((item) => item.status === "want");
  openModal("surprise");
  const title = document.getElementById("surprise-title");
  const content = document.getElementById("surprise-content");
  document.querySelector("#surprise-modal .modal__eyebrow").textContent = "🎲 Roleta do Quero ver";
  if (!want.length) {
    title.textContent = "Sua roleta está vazia";
    content.replaceChildren();
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent = "Guarde títulos em “Quero ver” e a roleta sorteia um deles para você assistir.";
    content.appendChild(note);
    return;
  }
  title.textContent = "Girando a roleta…";
  content.replaceChildren();
  const stage = document.createElement("p");
  stage.className = "roulette-stage"; stage.setAttribute("aria-live", "polite");
  content.appendChild(stage);
  clearInterval(rouletteTimer);
  let ticks = 0;
  const totalTicks = 18;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finish = () => {
    const picked = want[Math.floor(Math.random() * want.length)];
    const mediaType = MEDIA_TYPES[picked.media_type] || MEDIA_TYPES.anime;
    title.textContent = "🎉 Caiu este!";
    stage.textContent = picked.title_snapshot;
    const actions = document.createElement("div");
    actions.className = "profile-box__actions";
    const open = document.createElement("button");
    open.type = "button"; open.className = "btn btn--ghost btn--small";
    open.textContent = "Ver este título";
    open.addEventListener("click", () => {
      // 3.0 (item 132): NÃO chamar closeSurprise() aqui. Fechar o
      // modal consome o passo dele no histórico com history.back()
      // e esse voltar cancelava a navegação logo em seguida — o
      // botão parecia não levar a lugar nenhum. Quem fecha a
      // janelinha é o navigateTo (dentro do openDetail), que
      // herda o passo do modal e abre a página do título.
      clearInterval(rouletteTimer);
      surpriseToken += 1;
      openDetail(snapshotFromListItem(picked), mediaType);
    });
    const again = document.createElement("button");
    again.type = "button"; again.className = "btn btn--ghost btn--small";
    again.textContent = "🎲 Girar de novo";
    again.addEventListener("click", openRoulette);
    actions.append(open, again);
    content.appendChild(actions);
  };
  if (reduced || want.length === 1) { finish(); return; }
  rouletteTimer = setInterval(() => {
    stage.textContent = want[Math.floor(Math.random() * want.length)].title_snapshot;
    ticks += 1;
    if (ticks >= totalTicks) { clearInterval(rouletteTimer); finish(); }
  }, 90);
}

function openSurprise() {
  document.querySelector("#surprise-modal .modal__eyebrow").textContent = "🎲 Me surpreenda";
  openModal("surprise");
  drawSurprise();
}

function closeSurprise() {
  clearInterval(rouletteTimer);
  surpriseToken += 1;
  closeModal("surprise");
}

function setupSurprise() {
  document.getElementById("surprise-btn").addEventListener("click", openSurprise);
  document.getElementById("roleta-btn")?.addEventListener("click", openRoulette);
  document.getElementById("surprise-close").addEventListener("click", closeSurprise);
  document.getElementById("surprise-modal").addEventListener("click", (event) => {
    if (event.target.id === "surprise-modal") closeSurprise();
  });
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
const SEASON_FORMATS = ["TV", "movie", "OVA", "ONA", "special", "music"];
/* Formatos da Temporada (v26, item 69): vários ao mesmo tempo.
   Aceita lista, texto "TV,OVA" do endereço ou o formato único
   das versões antigas; vazio/"all" = todos. */
function normalizeSeasonFormats(value) {
  const raw = Array.isArray(value) ? value : String(value || "").split(",");
  return [...new Set(raw.map((f) => String(f).trim())
    .filter((f) => SEASON_FORMATS.includes(f)))];
}
// { season, format, sort, offset, total, shown, loading, token }
// Qual seção da Temporada está aberta: "anime" ou o tipo dos
// lançamentos. Carregamento atrasado de uma seção nunca
// desenha na outra (correção 28).
let seasonViewType = "anime";

function seasonArchiveParams(offset) {
  const params = {
    "filter[season]": seasonArchive.season.key,
    "filter[seasonYear]": String(seasonArchive.season.year),
    "page[limit]": String(SEASON_PAGE_SIZE),
    "page[offset]": String(offset),
    "fields[anime]":
      "canonicalTitle,titles,abbreviatedTitles,subtype,episodeCount,episodeLength,averageRating,startDate,posterImage,coverImage,userCount,ageRating,ageRatingGuide",
  };
  const formats = normalizeSeasonFormats(seasonArchive.format);
  if (formats.length) params["filter[subtype]"] = formats.join(",");
  if (seasonArchive.genre && seasonArchive.genre !== "all") {
    params["filter[categories]"] = seasonArchive.genre;
  }
  const sort = SEASON_SORTS[seasonArchive.sort];
  if (sort) params.sort = sort;
  return params;
}

function fillGenreSelect(select, mediaTypeId, value, { allLabel = null } = {}) {
  if (!select) return;
  select.replaceChildren();
  if (allLabel) {
    const option = document.createElement("option");
    option.value = "all";
    option.textContent = allLabel;
    select.appendChild(option);
  }
  genresForType(mediaTypeId).forEach((genre) => {
    const option = document.createElement("option");
    option.value = String(genre.id);
    option.textContent = genre.name;
    select.appendChild(option);
  });
  select.value = value || (allLabel ? "all" : String(genresForType(mediaTypeId)[0].id));
}
function fillSortSelect(select, value) {
  if (!select) return;
  if (!select.children.length) {
    CATALOG_SORTS.forEach(([sortValue, label]) => {
      const option = document.createElement("option");
      option.value = sortValue;
      option.textContent = label;
      select.appendChild(option);
    });
  }
  select.value = CATALOG_SORTS.some(([sortValue]) => sortValue === value)
    ? value : "popularidade";
}
function syncSeasonTabs(activeType) {
  document.querySelectorAll("[data-season-type]").forEach((tab) => {
    const isActive = tab.dataset.seasonType === activeType;
    tab.classList.toggle("is-active", isActive);
    tab.setAttribute("aria-pressed", String(isActive));
  });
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
  const activeFormats = normalizeSeasonFormats(seasonArchive.format);
  document.querySelectorAll("#temporada-formatos .format-chip").forEach((chip) => {
    const on = activeFormats.includes(chip.dataset.format);
    chip.classList.toggle("is-active", on);
    chip.setAttribute("aria-pressed", String(on));
  });
  document.getElementById("temporada-ordem").value = seasonArchive.sort;
  fillGenreSelect(document.getElementById("temporada-genero"), "anime",
    seasonArchive.genre || "all", { allLabel: "Todos os gêneros" });
  const more = document.getElementById("temporada-carregar-mais");
  // Ordenando por nome, a temporada inteira já vem de uma vez.
  // Fora da seção de animes, o botão nem aparece.
  more.hidden = seasonViewType !== "anime"
    || seasonArchive.sort === "nome" || !(total !== null && shown < total);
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
    if (token !== seasonArchive.token || currentView !== "season"
        || seasonViewType !== "anime") return;
    state.replaceChildren();
    if (!entries.length && seasonArchive.shown === 0) {
      setEmpty(state,
        `Nenhum anime cadastrado em ${seasonLabel(seasonArchive.season).toLowerCase()} com esses filtros na Kitsu.`);
    }
    const shownKeys = new Set([...grid.children]
      .map((card) => card.dataset.cardKey).filter(Boolean));
    const fresh = dedupeCatalogEntries(entries, MEDIA_TYPES.anime, shownKeys);
    const fragment = document.createDocumentFragment();
    fresh.forEach((entry) =>
      fragment.appendChild(createCard(entry, MEDIA_TYPES.anime, { showFormat: true })));
    grid.appendChild(fragment);
    seasonArchive.shown += fresh.length;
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
    format: keepFilters ? normalizeSeasonFormats(seasonArchive?.format).join(",") : "",
    sort: keepFilters ? (seasonArchive?.sort || "popularidade") : "popularidade",
    genre: keepFilters ? (seasonArchive?.genre || "all") : "all",
  }, { replace });
}

function showSeasonView(season, { format = "", sort = "popularidade", genre = "all", scroll = true } = {}) {
  format = normalizeSeasonFormats(format).join(",");
  seasonViewType = "anime";
  activeMediaType = "anime";
  syncMediaTypeUI();
  syncSeasonTabs("anime");
  document.getElementById("lancamentos").hidden = true;
  document.getElementById("temporada-anime-nav").hidden = false;
  document.getElementById("temporada-anime-filtros").hidden = false;
  document.getElementById("temporada-completa-grid").hidden = false;
  document.getElementById("temporada-completa-state").hidden = false;
  const grid = document.getElementById("temporada-completa-grid");
  const sameArchive = seasonArchive &&
    seasonArchive.season.key === season.key &&
    seasonArchive.season.year === season.year &&
    seasonArchive.format === format &&
    seasonArchive.sort === sort &&
    (seasonArchive.genre || "all") === genre &&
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
    genre,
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
  document.querySelectorAll("#temporada-formatos .format-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (!seasonArchive) return;
      const current = new Set(normalizeSeasonFormats(seasonArchive.format));
      if (current.has(chip.dataset.format)) current.delete(chip.dataset.format);
      else current.add(chip.dataset.format);
      seasonArchive.format = [...current].join(",");
      // Filtro não é uma tela nova: troca o passo atual.
      openSeasonArchive(seasonArchive.season, { keepFilters: true, replace: true });
    });
  });
  document.getElementById("temporada-ordem").addEventListener("change", (event) => {
    if (!seasonArchive) return;
    seasonArchive.sort = event.target.value;
    openSeasonArchive(seasonArchive.season, { keepFilters: true, replace: true });
  });
  document.getElementById("temporada-genero").addEventListener("change", (event) => {
    if (!seasonArchive) return;
    seasonArchive.genre = event.target.value;
    openSeasonArchive(seasonArchive.season, { keepFilters: true, replace: true });
  });
  document.querySelectorAll("[data-season-type]").forEach((tab) => {
    tab.addEventListener("click", () => {
      const type = tab.dataset.seasonType;
      if (type === "anime") openSeasonArchive(currentSeason());
      else navigateTo({ name: "releases", mediaType: type, genre: "all",
        sortRecent: "popularidade", sortUpcoming: "estreia-antiga" });
    });
  });
  document.getElementById("lancamentos-genero").addEventListener("change", (event) => {
    if (!releasesState) return;
    navigateTo({ ...releasesRoute(), genre: event.target.value }, { replace: true });
  });
  document.getElementById("lancamentos-recentes-ordem").addEventListener("change", (event) => {
    if (!releasesState) return;
    navigateTo({ ...releasesRoute(), sortRecent: event.target.value }, { replace: true });
  });
  document.getElementById("lancamentos-proximos-ordem").addEventListener("change", (event) => {
    if (!releasesState) return;
    navigateTo({ ...releasesRoute(), sortUpcoming: event.target.value }, { replace: true });
  });
  document.getElementById("lancamentos-recentes-mais").addEventListener("click", () =>
    loadReleasesBlock("recent"));
  document.getElementById("lancamentos-proximos-mais").addEventListener("click", () =>
    loadReleasesBlock("upcoming"));
}

/* ============================================================
   v12 — Menu lateral, gêneros, catálogo e lançamentos
   ============================================================ */

/* ---------- Navegação principal visível (item 168) ---------- */
function updateAppNavActive() {
  const byView = {
    home: "home", catalog: "catalog", search: "catalog", person: "catalog", list: "list",
    games: "games", crossover: "games", crossword: "games",
    profile: "profile", settings: "profile", stats: "profile",
  };
  const active = byView[currentView] || null;
  document.querySelectorAll("[data-app-route]").forEach((item) => {
    const isActive = item.dataset.appRoute === active;
    item.classList.toggle("is-active", isActive);
    if (isActive) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
}
function setupMainNav() {
  document.querySelectorAll("[data-app-route]").forEach((item) => {
    item.addEventListener("click", () => {
      const route = item.dataset.appRoute;
      if (route === "home") {
        if (currentView === "home") window.scrollTo({ top: 0, behavior: "smooth" });
        else navigateTo({ name: "home", mediaType: activeMediaType });
      } else if (route === "catalog") {
        navigateTo({ name: "catalog", mediaType: activeMediaType || "anime",
          genreId: "all", sort: "popularidade" });
      } else if (route === "list") openMyList();
      else if (route === "games") navigateTo({ name: "games" });
      else if (route === "profile") openProfile();
    });
  });
}

/* ---------- Menu lateral (☰) ---------- */
function updateDrawerActive() {
  updateAppNavActive();
  const activeByView = {
    list: "list", stats: "stats", profile: "profile", settings: "settings",
    season: "season", genres: "genres", friends: "friends",
    publicProfile: "friends", crossover: "jogos", games: "jogos",
    crossword: "jogos", hall: "hall",
    notifications: "notifications", calendar: "calendar",
  };
  if (currentView === "catalog") {
    // Catálogo completo ou por gênero: destaca o tipo dele.
    document.querySelectorAll("[data-drawer-route]").forEach((item) => {
      const isActive = item.dataset.drawerRoute === activeMediaType;
      item.classList.toggle("is-active", isActive);
      if (isActive) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    });
    return;
  }
  let active = activeByView[currentView] || null;
  if (currentView === "home" || currentView === "search" || currentView === "detail") {
    active = activeMediaType === "anime" && currentView === "home"
      ? "home" : activeMediaType;
    if (currentView === "home" && activeMediaType !== "anime") {
      active = activeMediaType;
    }
  }
  document.querySelectorAll("[data-drawer-route]").forEach((item) => {
    const isActive = item.dataset.drawerRoute === active;
    item.classList.toggle("is-active", isActive);
    if (isActive) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
}
function openDrawer() {
  updateDrawerActive();
  openModal("drawer");
  setTimeout(() => document.getElementById("drawer-search-input").focus({ preventScroll: true }), 60);
}
function closeDrawer() {
  closeModal("drawer");
  document.getElementById("menu-btn").focus({ preventScroll: true });
}
function setupDrawer() {
  document.getElementById("menu-btn").addEventListener("click", openDrawer);
  document.getElementById("drawer-close").addEventListener("click", closeDrawer);
  document.getElementById("drawer-backdrop").addEventListener("click", closeDrawer);
  setupSearchAutocomplete(
    document.getElementById("drawer-search-input"),
    document.getElementById("drawer-search-suggestions"));
  document.getElementById("drawer-search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const query = document.getElementById("drawer-search-input").value.trim();
    if (!query) {
      showToast("Digite o nome para buscar. ✦");
      return;
    }
    document.getElementById("drawer-search-input").value = "";
    rememberSearch(query, "all");
    navigateTo({ name: "search", query, mediaType: "all" });
  });
  document.querySelectorAll("[data-drawer-route]").forEach((item) => {
    item.addEventListener("click", () => {
      const route = item.dataset.drawerRoute;
      if (route === "home") {
        homeSectionsLoaded.delete("anime");
        rankingLoaded = false;
        navigateTo({ name: "home", mediaType: "anime" });
      }
      else if (route === "anime" || route === "series" || route === "movie") {
        // Correção 36: catálogo completo do tipo, no ranking
        // de popularidade (a vitrine continua no Início/abas).
        navigateTo({ name: "catalog", mediaType: route,
          genreId: "all", sort: "popularidade" });
      } else if (route === "season") openSeasonArchive(currentSeason());
      else if (route === "genres") navigateTo({ name: "genres" });
      else if (route === "list") {
        if (!currentUser()) {
          pendingOpenList = true;
          openAuthModal("login", "Entre ou crie sua conta grátis para ver e montar sua lista.");
        } else navigateTo({ name: "list" });
      } else if (route === "stats") {
        if (!currentUser()) {
          pendingOpenStats = true;
          openAuthModal("login", "Entre ou crie sua conta grátis para ver suas estatísticas.");
        } else navigateTo({ name: "stats" });
      } else if (route === "profile") {
        if (!currentUser()) {
          pendingOpenProfile = true;
          openAuthModal("login", "Entre ou crie sua conta grátis para ver seu perfil.");
        } else navigateTo({ name: "profile" });
      } else if (route === "settings") {
        if (!currentUser()) {
          pendingOpenSettings = true;
          openAuthModal("login", "Entre ou crie sua conta grátis para abrir as Configurações.");
        } else navigateTo({ name: "settings" });
      } else if (route === "friends") {
        navigateTo({ name: "friends" });
      } else if (route === "notifications" || route === "calendar") {
        if (!currentUser()) {
          openAuthModal("login", "Entre ou crie sua conta grátis para ver esta tela.");
        } else navigateTo({ name: route });
      } else if (route === "jogos") {
        navigateTo({ name: "games" });
      } else if (route === "hall") {
        navigateTo({ name: "hall" });
      } else if (route === "auth") {
        if (currentUser()) {
          closeDrawer();
          signOut();
        } else {
          openAuthModal("login");
        }
      }
    });
  });
}

/* ---------- Tela de gêneros ---------- */
function showGenresView({ scroll = true } = {}) {
  hideAllViews();
  currentView = "genres";
  detailState = null;
  const section = document.getElementById("generos");
  section.hidden = false;
  updateHelpButton();
  updateDrawerActive();
  const content = document.getElementById("generos-conteudo");
  content.replaceChildren();
  Object.values(MEDIA_TYPES).forEach((type) => {
    const group = document.createElement("div");
    group.className = "genre-group";
    const heading = document.createElement("h3");
    heading.className = "genre-group__title";
    heading.textContent = `${type.label} por gênero`;
    const chips = document.createElement("div");
    chips.className = "genre-chips";
    genresForType(type.id).forEach((genre) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "genre-chip genre-chip--btn genre-chip--big";
      chip.textContent = genre.name;
      chip.setAttribute("aria-label", `Ver ${type.label.toLowerCase()} de ${genre.name}`);
      chip.addEventListener("click", () =>
        navigateTo({ name: "catalog", mediaType: type.id, genreId: genre.id, sort: "popularidade" }));
      chips.appendChild(chip);
    });
    group.append(heading, chips);
    content.appendChild(group);
  });
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
}

/* ---------- Catálogo completo / por gênero ----------
   Correções 34–36: Animes/Séries/Filmes do menu abrem o
   catálogo com TODOS os títulos daquele tipo que a fonte tem
   cadastrados (genreId "all"), abrindo no ranking de
   popularidade e reordenável/filtrável por gênero. Clicar em
   "Mais populares" (e seções equivalentes) cai aqui já
   ordenado por popularidade. A página inicial segue vitrine. */
let catalogState = null;
// { mediaType, genreId ("all" = todos), sort, offset, page,
//   total, totalPages, entries, loading, token }

function tmdbSortBy(mediaTypeId, sort) {
  const dateField = mediaTypeId === "movie" ? "primary_release_date" : "first_air_date";
  return {
    popularidade: "popularity.desc",
    nota: "vote_average.desc",
    nome: "popularity.desc", // nome ordena no aparelho (ver nota na tela)
    "estreia-recente": `${dateField}.desc`,
    "estreia-antiga": `${dateField}.asc`,
  }[sort] || "popularity.desc";
}
function kitsuSortBy(sort) {
  return {
    popularidade: "-userCount",
    nota: "-averageRating",
    nome: "-userCount",
    "estreia-recente": "-startDate",
    "estreia-antiga": "startDate",
  }[sort] || "-userCount";
}

// 185: nunca repetir card já mostrado (fonte+id).
function dedupeCatalogEntries(entries, mediaType, seenKeys = new Set()) {
  return (entries || []).filter((entry) => {
    const key = `${mediaType.source}:${entry?.id}`;
    if (!entry?.id || seenKeys.has(key)) return false;
    seenKeys.add(key);
    return true;
  });
}
function renderCatalogEntries(grid, entries, mediaType, sort) {
  const normalized = dedupeCatalogEntries(entries, mediaType).map((entry) => {
    const snapshot = entrySnapshot(entry, mediaType);
    return { entry, title: snapshot.title, popularity: snapshot.popularity,
      vote: snapshot.vote, releaseDate: snapshot.releaseDate };
  });
  const ordered = sortCatalogEntries(normalized, sort);
  grid.replaceChildren();
  const fragment = document.createDocumentFragment();
  ordered.forEach(({ entry }) =>
    fragment.appendChild(createCard(entry, mediaType, { showFormat: mediaType.id === "anime" })));
  grid.appendChild(fragment);
  refreshCardButtons();
}

function updateCatalogHead() {
  const { mediaType, genreId, sort, total, entries, loading } = catalogState;
  const isAll = genreId === "all";
  const genreName = isAll ? null : (genreNameFor(mediaType.id, genreId) || "Gênero");
  const allTitle = { anime: "Todos os animes", series: "Todas as séries", movie: "Todos os filmes" }[mediaType.id];
  document.getElementById("catalogo-title").textContent =
    isAll ? allTitle : `${mediaType.label} · ${genreName}`;
  // Kitsu informa o total exato; TMDB trava em 20001 (não é exato).
  document.getElementById("catalogo-count").textContent =
    total !== null && (mediaType.source === "kitsu" || total < 20001)
    ? `${total.toLocaleString("pt-BR")} títulos · mostrando ${entries.length.toLocaleString("pt-BR")}`
    : `mostrando ${entries.length.toLocaleString("pt-BR")} títulos`;
  const notes = [];
  if (isAll) {
    notes.push(mediaType.source === "kitsu"
      ? "Ranking de tudo o que a Kitsu tem cadastrado, do mais popular ao menos popular. Use “Carregar mais” para continuar descendo."
      : "Ranking de tudo o que a TMDB tem cadastrado, do mais popular ao menos popular. A TMDB não informa o total exato quando ele é muito grande e limita quantas páginas dá para carregar.");
  }
  if (sort === "nome") {
    notes.push("Ordenado de A a Z entre os títulos carregados (carregue mais para ampliar). Popularidade, nota e data ordenam no catálogo inteiro da fonte.");
  } else if (sort === "nota" && mediaType.source === "tmdb") {
    notes.push("Nota: só títulos com pelo menos 200 votos na TMDB, para não aparecer nota 10 de título quase sem voto.");
  }
  document.getElementById("catalogo-note").textContent = notes.join(" ");
  fillGenreSelect(document.getElementById("catalogo-genero"), mediaType.id, genreId,
    { allLabel: "Todos os gêneros" });
  fillSortSelect(document.getElementById("catalogo-ordem"), sort);
  const more = document.getElementById("catalogo-carregar-mais");
  const hasMore = catalogState.totalPages
    ? catalogState.page <= catalogState.totalPages
    : (total === null || entries.length < total);
  more.hidden = !hasMore;
  more.disabled = loading;
  more.textContent = loading ? "Carregando…" : "Carregar mais";
}

async function loadCatalogPage() {
  const state = document.getElementById("catalogo-state");
  const grid = document.getElementById("catalogo-grid");
  const token = catalogState.token;
  catalogState.loading = true;
  updateCatalogHead();
  if (!catalogState.entries.length) setLoading(state, catalogState.mediaType);
  try {
    let entries;
    let total;
    if (catalogState.mediaType.id === "anime") {
      const params = {
        sort: kitsuSortBy(catalogState.sort),
        "page[limit]": "20",
        "page[offset]": String(catalogState.offset),
        "fields[anime]":
          "canonicalTitle,titles,abbreviatedTitles,subtype,episodeCount,episodeLength,averageRating,startDate,posterImage,coverImage,userCount,ageRating,ageRatingGuide",
      };
      if (catalogState.genreId !== "all") {
        params["filter[categories]"] = String(catalogState.genreId);
      }
      const page = await fetchAnimePage(params);
      entries = page.items;
      total = page.total;
      catalogState.offset += entries.length;
    } else {
      const extra = {
        sort_by: tmdbSortBy(catalogState.mediaType.id, catalogState.sort),
      };
      if (catalogState.genreId !== "all") {
        extra.with_genres = String(catalogState.genreId);
      }
      if (catalogState.sort === "nota") extra["vote_count.gte"] = "200";
      const data = await tmdbFetch(
        `discover/${catalogState.mediaType.tmdbPath}`,
        { ...extra, include_adult: "false", page: String(catalogState.page) });
      entries = filterJapaneseAnimation(
        Array.isArray(data.results) ? data.results : []);
      total = Number(data.total_results) || null;
      // A TMDB só deixa paginar até a página 500.
      catalogState.totalPages = Math.min(Number(data.total_pages) || 1, 500);
      catalogState.page += 1;
    }
    if (token !== catalogState.token || currentView !== "catalog") return;
    catalogState.entries.push(...dedupeCatalogEntries(entries,
      catalogState.mediaType,
      new Set(catalogState.entries.map((e) => `${catalogState.mediaType.source}:${e.id}`))));
    catalogState.total = total;
    state.replaceChildren();
    if (!catalogState.entries.length) {
      setEmpty(state, `Nenhum título neste gênero por enquanto.`);
    }
    renderCatalogEntries(grid, catalogState.entries, catalogState.mediaType, catalogState.sort);
    applyPendingScroll();
  } catch (error) {
    console.error("ANIMSTAR: falha ao carregar catálogo", error);
    if (token !== catalogState.token) return;
    if (!catalogState.entries.length) {
      setError(state, () => loadCatalogPage(), catalogState.mediaType);
    } else {
      showToast("Não consegui carregar mais títulos agora. Verifique sua internet e tente de novo.");
    }
  } finally {
    if (token === catalogState.token) {
      catalogState.loading = false;
      updateCatalogHead();
    }
  }
}

function showCatalogView(mediaTypeId, genreId, sort = "popularidade", { scroll = true } = {}) {
  const mediaType = MEDIA_TYPES[mediaTypeId] || MEDIA_TYPES.anime;
  activeMediaType = mediaType.id;
  syncMediaTypeUI();
  const validGenre = genreId === "all" || genreNameFor(mediaType.id, genreId)
    ? String(genreId) : "all";
  const grid = document.getElementById("catalogo-grid");
  const same = catalogState
    && catalogState.mediaType.id === mediaType.id
    && String(catalogState.genreId) === validGenre
    && catalogState.sort === sort
    && catalogState.entries.length && grid.children.length;
  hideAllViews();
  currentView = "catalog";
  detailState = null;
  const section = document.getElementById("catalogo");
  section.hidden = false;
  document.querySelectorAll("[data-catalog-type]").forEach((button) => {
    const on = button.dataset.catalogType === mediaType.id;
    button.classList.toggle("is-active", on);
    button.setAttribute("aria-pressed", String(on));
  });
  updateHelpButton();
  updateDrawerActive();
  if (same && !scroll) {
    updateCatalogHead();
    return;
  }
  catalogState = {
    mediaType, genreId: validGenre, sort,
    offset: 0, page: 1, total: null, totalPages: null, entries: [], loading: false,
    token: (catalogState?.token || 0) + 1,
  };
  grid.replaceChildren();
  document.getElementById("catalogo-state").replaceChildren();
  updateCatalogHead();
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
  loadCatalogPage();
}

function setupCatalog() {
  document.getElementById("generos-voltar").addEventListener("click", () => goBackOrHome());
  document.getElementById("catalogo-voltar").addEventListener("click", () => goBackOrHome());
  document.getElementById("catalogo-carregar-mais").addEventListener("click", () => {
    if (catalogState && !catalogState.loading) loadCatalogPage();
  });
  document.getElementById("catalogo-genero").addEventListener("change", (event) => {
    if (!catalogState) return;
    navigateTo({ name: "catalog", mediaType: catalogState.mediaType.id,
      genreId: event.target.value, sort: catalogState.sort }, { replace: true });
  });
  document.getElementById("catalogo-ordem").addEventListener("change", (event) => {
    if (!catalogState) return;
    navigateTo({ name: "catalog", mediaType: catalogState.mediaType.id,
      genreId: catalogState.genreId, sort: event.target.value }, { replace: true });
  });
  // "Mais populares" e seções equivalentes da vitrine levam ao
  // catálogo completo já ordenado por popularidade (34/35).
  document.querySelectorAll("[data-catalog-type]").forEach((button) => {
    button.addEventListener("click", () =>
      navigateTo({ name: "catalog", mediaType: button.dataset.catalogType,
        genreId: "all", sort: catalogState?.sort || "popularidade" },
        { replace: true }));
  });
  document.getElementById("catalogo-busca-form")
    .addEventListener("submit", (event) => {
      event.preventDefault();
      const query = document.getElementById("catalogo-busca-input").value.trim();
      if (query) navigateTo({ name: "search", query, mediaType: "all" });
    });
  document.querySelectorAll("[data-catalog-link]").forEach((button) => {
    button.addEventListener("click", () =>
      navigateTo({ name: "catalog", mediaType: button.dataset.catalogLink,
        genreId: "all", sort: "popularidade" }));
  });
}

/* ---------- Temporada de filmes/séries (lançamentos) ----------
   Filmes: janela de estreia no Brasil (release_date + region
   BR + tipos cinema/limitado da TMDB). A data no card é a de
   lançamento original da TMDB, que pode diferir da estreia
   brasileira em relançamentos — a tela avisa. Séries: data
   da primeira exibição (first_air_date). */
let releasesState = null;
// { mediaType, genre, sorts:{recent,upcoming}, blocks:{recent:{...},upcoming:{...}}, token }
function releasesRoute() {
  return {
    name: "releases",
    mediaType: releasesState.mediaType.id,
    genre: releasesState.genre,
    sortRecent: releasesState.sorts.recent,
    sortUpcoming: releasesState.sorts.upcoming,
  };
}
function releasesWindow(mediaTypeId, block) {
  const today = localDateKey(new Date());
  if (block === "recent") {
    const days = mediaTypeId === "movie" ? 60 : 45;
    return { start: addDaysToKey(today, -days), end: today };
  }
  return { start: addDaysToKey(today, 1), end: addDaysToKey(today, 180) };
}
async function fetchReleasesPage(block) {
  const { mediaType, genre } = releasesState;
  const sort = releasesState.sorts[block];
  const page = releasesState.blocks[block].page;
  const windowDates = releasesWindow(mediaType.id, block);
  const extra = {
    sort_by: mediaType.id === "movie" && sort.startsWith("estreia")
      ? (sort === "estreia-recente" ? "release_date.desc" : "release_date.asc")
      : tmdbSortBy(mediaType.id, sort),
    include_adult: "false",
    page: String(page),
  };
  if (genre !== "all") extra.with_genres = String(genre);
  if (sort === "nota") extra["vote_count.gte"] = "50";
  if (mediaType.id === "movie") {
    extra.region = "BR";
    extra.with_release_type = "2|3";
    extra["release_date.gte"] = windowDates.start;
    extra["release_date.lte"] = windowDates.end;
  } else {
    extra["first_air_date.gte"] = windowDates.start;
    extra["first_air_date.lte"] = windowDates.end;
  }
  const data = await tmdbFetch(`discover/${mediaType.tmdbPath}`, extra);
  return {
    entries: filterJapaneseAnimation(
      Array.isArray(data.results) ? data.results : []),
    total: Number(data.total_results) || null,
  };
}
function updateReleasesHead() {
  const { mediaType, genre, sorts, blocks } = releasesState;
  document.getElementById("temporada-completa-title").textContent =
    mediaType.id === "movie" ? "Filmes — lançamentos" : "Séries — lançamentos";
  document.getElementById("temporada-completa-count").textContent =
    mediaType.id === "movie" ? "janela de estreia no Brasil (TMDB)" : "por data de estreia (TMDB)";
  document.getElementById("lancamentos-note").textContent = mediaType.id === "movie"
    ? "Recentes: estreias no Brasil nos últimos 60 dias. Próximos: estreias no Brasil nos próximos 6 meses. A data no card é a de lançamento original na TMDB — em relançamento, ela pode ser antiga mesmo com estreia nova no Brasil."
    : "Recentes: séries que estrearam nos últimos 45 dias. Próximas: estreias dos próximos 6 meses. As datas são as da primeira exibição na TMDB.";
  document.getElementById("lancamentos-note").textContent +=
    " Ordenar por nome vale entre os títulos carregados.";
  document.getElementById("lancamentos-recentes-title").textContent =
    mediaType.id === "movie" ? "Nos cinemas / lançamentos recentes" : "Estreando agora / recentes";
  document.getElementById("lancamentos-proximos-title").textContent =
    mediaType.id === "movie" ? "Próximos lançamentos" : "Próximas estreias";
  fillGenreSelect(document.getElementById("lancamentos-genero"), mediaType.id,
    genre, { allLabel: "Todos os gêneros" });
  fillSortSelect(document.getElementById("lancamentos-recentes-ordem"), sorts.recent);
  fillSortSelect(document.getElementById("lancamentos-proximos-ordem"), sorts.upcoming);
  ["recent", "upcoming"].forEach((block) => {
    const more = document.getElementById(
      block === "recent" ? "lancamentos-recentes-mais" : "lancamentos-proximos-mais");
    const data = blocks[block];
    more.hidden = !(data.total === null || data.entries.length < data.total);
    more.disabled = data.loading;
    more.textContent = data.loading ? "Carregando…" : "Carregar mais";
  });
}
async function loadReleasesBlock(block) {
  if (!releasesState || releasesState.blocks[block].loading) return;
  const token = releasesState.token;
  const data = releasesState.blocks[block];
  const stateEl = document.getElementById(
    block === "recent" ? "lancamentos-recentes-state" : "lancamentos-proximos-state");
  const grid = document.getElementById(
    block === "recent" ? "lancamentos-recentes-grid" : "lancamentos-proximos-grid");
  data.loading = true;
  updateReleasesHead();
  if (!data.entries.length) setLoading(stateEl, releasesState.mediaType);
  try {
    const page = await fetchReleasesPage(block);
    if (token !== releasesState.token || currentView !== "season"
        || seasonViewType !== releasesState.mediaType.id) return;
    data.entries.push(...dedupeCatalogEntries(page.entries,
      releasesState.mediaType,
      new Set(data.entries.map((e) => `${releasesState.mediaType.source}:${e.id}`))));
    data.total = page.total;
    data.page += 1;
    stateEl.replaceChildren();
    if (!data.entries.length) {
      setEmpty(stateEl, block === "recent"
        ? "Nenhum lançamento recente com esse filtro."
        : "Nenhum lançamento próximo com esse filtro.");
    }
    renderCatalogEntries(grid, data.entries, releasesState.mediaType,
      releasesState.sorts[block]);
    applyPendingScroll();
  } catch (error) {
    console.error("ANIMSTAR: falha ao carregar lançamentos", error);
    if (token !== releasesState.token) return;
    if (!data.entries.length) {
      setError(stateEl, () => loadReleasesBlock(block), releasesState.mediaType);
    } else {
      showToast("Não consegui carregar mais lançamentos agora. Verifique sua internet e tente de novo.");
    }
  } finally {
    if (token === releasesState.token) {
      data.loading = false;
      updateReleasesHead();
    }
  }
}
function showReleasesView(mediaTypeId, { genre = "all", sortRecent = "popularidade",
    sortUpcoming = "estreia-antiga", scroll = true } = {}) {
  const mediaType = MEDIA_TYPES[mediaTypeId] || MEDIA_TYPES.movie;
  seasonViewType = mediaType.id;
  activeMediaType = mediaType.id;
  syncMediaTypeUI();
  syncSeasonTabs(mediaType.id);
  hideAllViews();
  currentView = "season";
  detailState = null;
  const section = document.getElementById("temporada-completa");
  section.hidden = false;
  document.getElementById("temporada-anime-nav").hidden = true;
  document.getElementById("temporada-anime-filtros").hidden = true;
  document.getElementById("temporada-completa-grid").hidden = true;
  document.getElementById("temporada-completa-state").hidden = true;
  document.getElementById("temporada-carregar-mais").hidden = true;
  document.getElementById("lancamentos").hidden = false;
  updateHelpButton();
  updateDrawerActive();
  const same = releasesState
    && releasesState.mediaType.id === mediaType.id
    && releasesState.genre === genre
    && releasesState.sorts.recent === sortRecent
    && releasesState.sorts.upcoming === sortUpcoming
    && (releasesState.blocks.recent.entries.length
      || releasesState.blocks.upcoming.entries.length);
  if (same && !scroll) {
    updateReleasesHead();
    return;
  }
  releasesState = {
    mediaType, genre,
    sorts: { recent: sortRecent, upcoming: sortUpcoming },
    blocks: {
      recent: { entries: [], page: 1, total: null, loading: false },
      upcoming: { entries: [], page: 1, total: null, loading: false },
    },
    token: (releasesState?.token || 0) + 1,
  };
  document.getElementById("lancamentos-recentes-grid").replaceChildren();
  document.getElementById("lancamentos-proximos-grid").replaceChildren();
  document.getElementById("lancamentos-recentes-state").replaceChildren();
  document.getElementById("lancamentos-proximos-state").replaceChildren();
  updateReleasesHead();
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
  loadReleasesBlock("recent");
  loadReleasesBlock("upcoming");
}

/* ============================================================
   3.2 item 136 — Atores e atrizes (TMDB)
   Busca de pessoas com prévia enquanto digita e página da
   pessoa (#/pessoa/<id>) com detalhes e os filmes/séries de
   que ela participou. Fonte: TMDB (search/person, person e
   combined_credits), a mesma de séries/filmes — CSP já cobre
   api.themoviedb.org e image.tmdb.org.
   ============================================================ */
// PERSON_PURE_START
const PERSON_DEPARTMENT_PT = {
  Acting: "Atuação", Directing: "Direção", Writing: "Roteiro",
  Production: "Produção", Camera: "Câmera", Editing: "Edição",
  Sound: "Som", Art: "Arte", "Costume & Make-Up": "Figurino e maquiagem",
  "Visual Effects": "Efeitos visuais", Lighting: "Iluminação",
  Crew: "Equipe", Creator: "Criação",
};
function normalizeTmdbPerson(raw) {
  if (!raw || !raw.id || !raw.name) return null;
  const knownFor = (Array.isArray(raw.known_for) ? raw.known_for : [])
    .map((title) => title?.title || title?.name)
    .filter(Boolean).slice(0, 3);
  return {
    id: Number(raw.id),
    name: String(raw.name),
    profilePath: raw.profile_path || null,
    department: PERSON_DEPARTMENT_PT[raw.known_for_department]
      || raw.known_for_department || null,
    popularity: Number(raw.popularity) || 0,
    knownFor,
  };
}
function normalizePersonCredits(combined) {
  const byKey = new Map();
  const add = (raw, role) => {
    if (!raw?.id || raw.adult === true) return;
    if (raw.media_type !== "movie" && raw.media_type !== "tv") return;
    const key = `${raw.media_type}:${raw.id}`;
    const date = raw.release_date || raw.first_air_date || "";
    const entry = byKey.get(key) || {
      raw,
      mediaTypeId: raw.media_type === "movie" ? "movie" : "series",
      title: raw.title || raw.name || "Sem título",
      date,
      year: /^\d{4}/.test(date) ? date.slice(0, 4) : null,
      character: null,
      job: null,
      popularity: Number(raw.popularity) || 0,
      voteCount: Number(raw.vote_count) || 0,
    };
    if (role === "cast" && raw.character) entry.character = String(raw.character);
    if (role === "crew" && raw.job) entry.job = String(raw.job);
    byKey.set(key, entry);
  };
  (Array.isArray(combined?.cast) ? combined.cast : [])
    .forEach((raw) => add(raw, "cast"));
  (Array.isArray(combined?.crew) ? combined.crew : [])
    .forEach((raw) => add(raw, "crew"));
  return [...byKey.values()].sort((a, b) =>
    String(b.date || "").localeCompare(String(a.date || ""))
    || b.popularity - a.popularity);
}
// PERSON_PURE_END

const personCache = new Map();
function personPhotoUrl(person, size = "w185") {
  return person?.profilePath
    ? `https://image.tmdb.org/t/p/${size}${person.profilePath}` : null;
}
async function fetchTmdbPeople(query) {
  const json = await tmdbFetch("search/person", {
    query, include_adult: "false",
  });
  return (Array.isArray(json.results) ? json.results : [])
    .map(normalizeTmdbPerson).filter(Boolean)
    .sort((a, b) => b.popularity - a.popularity)
    .slice(0, 6);
}
async function fetchTmdbPerson(personId) {
  const key = String(personId);
  if (personCache.has(key)) return personCache.get(key);
  const data = await tmdbFetch(`person/${encodeURIComponent(personId)}`, {
    append_to_response: "combined_credits",
  });
  let biography = (data.biography || "").trim();
  let biographyLanguage = biography ? "pt-BR" : null;
  if (!biography) {
    try {
      const en = await tmdbFetch(`person/${encodeURIComponent(personId)}`,
        { language: "en-US" });
      biography = (en.biography || "").trim();
      if (biography) biographyLanguage = "en";
    } catch { /* sem biografia: a tela diz honestamente */ }
  }
  const person = {
    ...normalizeTmdbPerson(data),
    biography,
    biographyLanguage,
    birthday: data.birthday || null,
    deathday: data.deathday || null,
    placeOfBirth: data.place_of_birth || null,
    alsoKnownAs: (data.also_known_as || []).filter(Boolean).slice(0, 4),
    credits: normalizePersonCredits(data.combined_credits),
  };
  personCache.set(key, person);
  return person;
}
function openPerson(personId) {
  navigateTo({ name: "person", personId: String(personId) });
}
function personSuggestionButton(person, { compact = false } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "search-suggestion";
  button.setAttribute("role", "option");
  button.dataset.personId = String(person.id);
  const photo = personPhotoUrl(person, "w92");
  if (photo) {
    const img = document.createElement("img");
    img.src = photo;
    img.alt = "";
    img.loading = "lazy";
    button.appendChild(img);
  } else {
    const fallback = document.createElement("span");
    fallback.className = "search-suggestion__fallback";
    fallback.textContent = "🎭";
    button.appendChild(fallback);
  }
  const texts = document.createElement("span");
  texts.className = "search-suggestion__texts";
  const name = document.createElement("span");
  name.className = "search-suggestion__name";
  name.textContent = person.name;
  const meta = document.createElement("span");
  meta.className = "search-suggestion__meta";
  meta.textContent = [person.department,
    person.knownFor?.length ? person.knownFor.join(" · ") : null]
    .filter(Boolean).join(" — ") || "Ator/atriz";
  texts.append(name, meta);
  button.appendChild(texts);
  if (!compact) {
    const tag = document.createElement("span");
    tag.className = "search-suggestion__tag";
    tag.textContent = "ver página →";
    button.appendChild(tag);
  }
  button.addEventListener("click", () => openPerson(person.id));
  return button;
}

/* Prévia enquanto digita (item 170): títulos dos três
   catálogos + pessoas, agrupados e rotulados. Enter busca
   em tudo; tocar num título/pessoa abre a página dele. */
const searchSuggestionCache = new Map();
function titleSuggestionButton(entry, mediaType) {
  const snapshot = entrySnapshot(entry, mediaType);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "search-suggestion";
  button.setAttribute("role", "option");
  const poster = snapshot.posterCandidates?.[0];
  if (poster) {
    const img = document.createElement("img");
    img.src = poster;
    img.alt = "";
    img.loading = "lazy";
    button.appendChild(img);
  } else {
    const fallback = document.createElement("span");
    fallback.className = "search-suggestion__fallback";
    fallback.textContent = "✦";
    button.appendChild(fallback);
  }
  const texts = document.createElement("span");
  texts.className = "search-suggestion__texts";
  const name = document.createElement("span");
  name.className = "search-suggestion__name";
  name.textContent = snapshot.title;
  const meta = document.createElement("span");
  meta.className = "search-suggestion__meta";
  const year = snapshot.releaseDate ? String(snapshot.releaseDate).slice(0, 4) : null;
  meta.textContent = [mediaType.singular, year].filter(Boolean).join(" · ");
  texts.append(name, meta);
  const tag = document.createElement("span");
  tag.className = "search-suggestion__tag";
  tag.textContent = mediaType.label;
  button.append(texts, tag);
  button.addEventListener("click", () => openDetail(snapshot, mediaType));
  return button;
}
async function fetchSearchSuggestions(query) {
  const key = query.toLocaleLowerCase("pt-BR");
  if (searchSuggestionCache.has(key)) return searchSuggestionCache.get(key);
  const jobs = Object.values(MEDIA_TYPES).map(async (type) => {
    const params = type.id === "anime"
      ? { ...type.buildSearchParams(query), "page[limit]": "4" }
      : { ...type.buildSearchParams(query), limit: 4 };
    return { type, entries: await type.fetchItems(params) };
  });
  const settled = await Promise.allSettled([...jobs, fetchTmdbPeople(query)]);
  const result = {
    groups: settled.slice(0, 3)
      .filter((r) => r.status === "fulfilled")
      .map((r) => r.value),
    people: settled[3]?.status === "fulfilled" ? settled[3].value : [],
  };
  if (searchSuggestionCache.size > 40) searchSuggestionCache.clear();
  searchSuggestionCache.set(key, result);
  return result;
}
function setupSearchAutocomplete(input, box) {
  if (!input || !box) return;
  let timer = null;
  let token = 0;
  const close = () => {
    box.hidden = true;
    box.replaceChildren();
    input.setAttribute("aria-expanded", "false");
  };
  input.addEventListener("input", () => {
    const query = input.value.trim();
    clearTimeout(timer);
    const mine = ++token;
    if (query.length < 2) { close(); return; }
    timer = setTimeout(async () => {
      try {
        const { groups, people } = await fetchSearchSuggestions(query);
        if (mine !== token || input.value.trim() !== query) return;
        box.replaceChildren();
        let any = false;
        groups.forEach(({ type, entries }) => {
          if (!entries?.length) return;
          any = true;
          const head = document.createElement("p");
          head.className = "search-suggestions__head";
          head.textContent = type.label;
          box.appendChild(head);
          entries.slice(0, 4).forEach((entry) =>
            box.appendChild(titleSuggestionButton(entry, type)));
        });
        if (people.length) {
          any = true;
          const head = document.createElement("p");
          head.className = "search-suggestions__head";
          head.textContent = "Pessoas";
          box.appendChild(head);
          people.forEach((person) =>
            box.appendChild(personSuggestionButton(person)));
        }
        if (!any) { close(); return; }
        box.hidden = false;
        input.setAttribute("aria-expanded", "true");
      } catch { if (mine === token) close(); }
    }, 350);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
    if (event.key === "ArrowDown" && !box.hidden) {
      event.preventDefault();
      box.querySelector(".search-suggestion")?.focus();
    }
  });
  box.addEventListener("keydown", (event) => {
    const items = [...box.querySelectorAll(".search-suggestion")];
    const index = items.indexOf(document.activeElement);
    if (event.key === "Escape") { close(); input.focus(); }
    if (event.key === "ArrowDown" && index >= 0) {
      event.preventDefault();
      items[Math.min(index + 1, items.length - 1)]?.focus();
    }
    if (event.key === "ArrowUp" && index >= 0) {
      event.preventDefault();
      if (index === 0) input.focus();
      else items[index - 1]?.focus();
    }
  });
  document.addEventListener("click", (event) => {
    if (!box.hidden && !box.contains(event.target)
        && event.target !== input) close();
  });
  input.form?.addEventListener("submit", close);
}

/* Pessoas encontradas na tela de resultados da busca. */
async function renderSearchPeople(query) {
  const box = document.getElementById("resultados-pessoas");
  if (!box) return;
  box.replaceChildren();
  try {
    const people = await fetchTmdbPeople(query);
    if (searchState.query !== query || currentView !== "search") return;
    if (!people.length) return;
    const heading = document.createElement("h3");
    heading.className = "detail__subtitle";
    heading.textContent = "🎭 Atores e atrizes";
    const list = document.createElement("div");
    list.className = "search-people";
    people.forEach((person) =>
      list.appendChild(personSuggestionButton(person)));
    box.append(heading, list);
  } catch { /* sem pessoas: os títulos seguem sozinhos */ }
}

let personViewToken = 0;
async function showPersonView(personId, { scroll = true } = {}) {
  hideAllViews();
  currentView = "person";
  detailState = null;
  document.body.dataset.mediaType = activeMediaType;
  const section = document.getElementById("pessoa");
  section.hidden = false;
  updateHelpButton();
  if (scroll) window.scrollTo({ top: 0, behavior: "smooth" });
  const content = document.getElementById("pessoa-conteudo");
  const token = ++personViewToken;
  content.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "detail__loading";
  loading.textContent = "Buscando a pessoa entre as estrelas…";
  content.appendChild(loading);
  try {
    const person = await fetchTmdbPerson(personId);
    if (token !== personViewToken || currentView !== "person") return;
    renderPerson(person);
  } catch (error) {
    console.error("ANIMSTAR: falha ao carregar pessoa", error);
    if (token !== personViewToken || currentView !== "person") return;
    content.replaceChildren();
    const box = document.createElement("div");
    box.className = "state__box state__box--error";
    const text = document.createElement("p");
    text.textContent = "Não consegui carregar esta pessoa agora. Verifique sua internet e tente de novo.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--ghost";
    retry.textContent = "Tentar de novo";
    retry.addEventListener("click", () =>
      showPersonView(personId, { scroll: false }));
    box.append(text, retry);
    content.appendChild(box);
  }
}

function renderPerson(person) {
  const content = document.getElementById("pessoa-conteudo");
  content.replaceChildren();
  const layout = document.createElement("div");
  layout.className = "detail__layout person__layout";
  const photoWrap = document.createElement("div");
  photoWrap.className = "person__photo-wrap";
  const photo = personPhotoUrl(person, "w500");
  if (photo) {
    const img = document.createElement("img");
    img.className = "person__photo";
    img.src = photo;
    img.alt = `Foto de ${person.name}`;
    photoWrap.appendChild(img);
  } else {
    const fallback = document.createElement("span");
    fallback.className = "person__photo person__photo--fallback";
    fallback.textContent = "🎭";
    photoWrap.appendChild(fallback);
  }
  layout.appendChild(photoWrap);

  const info = document.createElement("div");
  info.className = "detail__info";
  const heading = document.createElement("h2");
  heading.className = "detail__title";
  heading.id = "pessoa-title";
  heading.textContent = person.name;
  info.appendChild(heading);
  if (person.department) {
    const dept = document.createElement("p");
    dept.className = "detail__alt-titles";
    dept.textContent = person.department;
    info.appendChild(dept);
  }
  const facts = document.createElement("dl");
  facts.className = "detail__facts";
  facts.append(
    detailFact("Nascimento", formatDate(person.birthday)),
    detailFact("Falecimento", formatDate(person.deathday)),
    detailFact("Local de nascimento", person.placeOfBirth),
    detailFact("Também conhecido(a) como",
      person.alsoKnownAs?.join(", ") || null),
    detailFact("Filmes e séries na TMDB",
      person.credits.length ? String(person.credits.length) : null),
  );
  info.appendChild(facts);

  if (person.biography) {
    const bioBox = document.createElement("div");
    info.appendChild(bioBox);
    buildSynopsisSection(bioBox,
      { text: person.biography, language: person.biographyLanguage },
      { externalId: `person-${person.id}`, title: person.name },
      MEDIA_TYPES.movie, "TMDB", "Biografia");
  } else {
    const bioTitle = document.createElement("h3");
    bioTitle.className = "detail__subtitle";
    bioTitle.textContent = "Biografia";
    const note = document.createElement("p");
    note.className = "detail__synopsis";
    note.textContent = "A TMDB ainda não tem biografia desta pessoa.";
    info.append(bioTitle, note);
  }
  layout.appendChild(info);
  content.appendChild(layout);

  const knownFor = [...person.credits]
    .sort((a, b) => b.voteCount - a.voteCount || b.popularity - a.popularity)
    .slice(0, 6);
  const paintCredits = (title, credits, gridId) => {
    if (!credits.length) return null;
    const wrap = document.createElement("div");
    const headingEl = document.createElement("h3");
    headingEl.className = "detail__subtitle person__credits-title";
    headingEl.textContent = title;
    const grid = document.createElement("ul");
    grid.className = "grid";
    if (gridId) grid.id = gridId;
    credits.forEach((credit) => {
      const mediaType = MEDIA_TYPES[credit.mediaTypeId];
      const card = createCard(credit.raw, mediaType);
      const role = credit.character
        ? `como ${credit.character}` : credit.job;
      if (role) {
        const roleEl = document.createElement("p");
        roleEl.className = "card__person-role";
        roleEl.textContent = role;
        card.querySelector(".card__body")?.appendChild(roleEl);
      }
      grid.appendChild(card);
    });
    wrap.append(headingEl, grid);
    return wrap;
  };
  const knownWrap = paintCredits("Conhecido(a) por", knownFor);
  if (knownWrap) content.appendChild(knownWrap);

  const allWrap = document.createElement("div");
  content.appendChild(allWrap);
  let shown = 24;
  const paintAll = () => {
    allWrap.replaceChildren();
    const wrap = paintCredits(
      `Filmes e séries (${person.credits.length})`,
      person.credits.slice(0, shown), "pessoa-creditos-grid");
    if (wrap) allWrap.appendChild(wrap);
    if (shown < person.credits.length) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "btn btn--ghost search__back";
      more.textContent = "Mostrar mais títulos";
      more.addEventListener("click", () => { shown += 24; paintAll(); });
      allWrap.appendChild(more);
    }
    refreshCardButtons();
  };
  if (person.credits.length) paintAll();
  else {
    const note = document.createElement("p");
    note.className = "detail__synopsis";
    note.textContent = "A TMDB não lista filmes nem séries desta pessoa.";
    content.appendChild(note);
  }
  const source = document.createElement("p");
  source.className = "detail__source-note";
  source.textContent = "Dados da pessoa e dos títulos: TMDB.";
  content.appendChild(source);
  refreshCardButtons();
  applyPendingScroll();
}

/* ---------- Busca ---------- */
/* v28 item 120: filtro rápido nos resultados já buscados —
   ano, nota mínima e só minha lista, sem nova chamada à fonte.
   A nota do filtro é a da fonte do card (anime: Kitsu, que é a
   nota inicial antes do MAL carregar; série/filme: TMDB). */
// SEARCH_FILTER_PURE_START
function searchEntryYear(entry, mediaType) {
  const raw = mediaType.source === "tmdb"
    ? (entry.first_air_date || entry.release_date)
    : entry.attributes?.startDate;
  const year = Number(String(raw || "").slice(0, 4));
  return Number.isInteger(year) && year > 0 ? year : null;
}
function searchEntryVote(entry, mediaType) {
  const vote = mediaType.source === "tmdb"
    ? Number(entry.vote_average)
    : Number(entry.attributes?.averageRating) / 10;
  return Number.isFinite(vote) && vote > 0 ? vote : null;
}
function filterSearchEntries(entries, mediaType,
  { year = null, minRating = 0, onlyMine = false, myKeys = new Set() } = {}) {
  return (entries || []).filter((entry) => {
    if (year && searchEntryYear(entry, mediaType) !== year) return false;
    if (minRating > 0) {
      const vote = searchEntryVote(entry, mediaType);
      if (!vote || vote < minRating) return false;
    }
    if (onlyMine) {
      const key = `${mediaType.id}:${mediaType.source}:${entry.id}`;
      if (!myKeys.has(key)) return false;
    }
    return true;
  });
}
// SEARCH_FILTER_PURE_END

let lastSearchKey = null;
let searchState = { query: "", mode: "all", groups: {}, loaded: false };

function currentSearchFilters() {
  const yearRaw = Number(document.getElementById("busca-filtro-ano")?.value);
  return {
    year: Number.isInteger(yearRaw) && yearRaw >= 1900 && yearRaw <= 2100
      ? yearRaw : null,
    minRating: Number(document.getElementById("busca-filtro-nota")?.value) || 0,
    onlyMine: Boolean(document.getElementById("busca-filtro-minha-lista")?.checked),
    myKeys: new Set(myItems.keys()),
  };
}

function renderSearchResults() {
  const grid = document.getElementById("resultados-grid");
  const state = document.getElementById("resultados-state");
  const count = document.getElementById("resultados-filtro-count");
  const { query, mode, groups, loaded } = searchState;
  if (!grid || !loaded) return;
  const filters = currentSearchFilters();
  grid.replaceChildren();
  state.replaceChildren();
  let total = 0;
  let filteredTotal = 0;
  let anyLoading = false;
  Object.values(MEDIA_TYPES).forEach((mediaType) => {
    const group = groups[mediaType.id];
    if (!group) return;
    if (group.status === "loading") { anyLoading = true; return; }
    if (group.status === "error") {
      const section = document.createElement("section");
      section.className = "search-group";
      const head = document.createElement("div");
      head.className = "search-group__head";
      const title = document.createElement("h3");
      title.className = "search-group__title";
      title.textContent = mediaType.label;
      head.appendChild(title);
      section.appendChild(head);
      const err = document.createElement("div");
      setError(err,
        () => showSearchResults(query, { scroll: false, mediaTypeId: mode }),
        mediaType);
      section.appendChild(err);
      grid.appendChild(section);
      return;
    }
    const entries = dedupeCatalogEntries(group.entries || [], mediaType);
    total += entries.length;
    const filtered = filterSearchEntries(entries, mediaType, filters);
    filteredTotal += filtered.length;
    if (!filtered.length) return;
    const section = document.createElement("section");
    section.className = "search-group";
    section.dataset.searchGroup = mediaType.id;
    const head = document.createElement("div");
    head.className = "search-group__head";
    const title = document.createElement("h3");
    title.className = "search-group__title";
    title.textContent = mediaType.label;
    const groupCount = document.createElement("span");
    groupCount.className = "search-group__count";
    groupCount.textContent = `${filtered.length} ${filtered.length === 1 ? "resultado" : "resultados"}`;
    head.append(title, groupCount);
    if (mode === "all" && entries.length >= 9) {
      const allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.className = "btn btn--ghost btn--small";
      allBtn.textContent = `Ver todos em ${mediaType.label} →`;
      allBtn.addEventListener("click", () =>
        navigateTo({ name: "search", query, mediaType: mediaType.id }));
      head.appendChild(allBtn);
    }
    const ul = document.createElement("ul");
    ul.className = "grid";
    const fragment = document.createDocumentFragment();
    filtered.forEach((entry) => fragment.appendChild(createCard(entry, mediaType)));
    ul.appendChild(fragment);
    section.append(head, ul);
    grid.appendChild(section);
  });
  if (count) {
    count.textContent = total
      ? `${filteredTotal} de ${total} ${total === 1 ? "resultado" : "resultados"}`
      : "";
  }
  if (!total && !anyLoading && !grid.children.length) {
    setEmpty(state,
      `Nada encontrado para “${query}” em animes, séries ou filmes. Tente outro nome.`);
  } else if (total && !filteredTotal && !anyLoading) {
    setEmpty(state, "Nenhum resultado com esses filtros. Ajuste o ano, a nota ou desmarque “Só minha lista”.");
  }
  applyPendingScroll();
}

function resetSearchFilters() {
  const year = document.getElementById("busca-filtro-ano");
  const rating = document.getElementById("busca-filtro-nota");
  const mine = document.getElementById("busca-filtro-minha-lista");
  if (year) year.value = "";
  if (rating) rating.value = "0";
  if (mine) mine.checked = false;
}

/* Busca global (item 170): um campo, resultados agrupados.
   Links antigos com tipo continuam buscando só naquele tipo. */
async function showSearchResults(query, { scroll = true, mediaTypeId = "all" } = {}) {
  const input = document.getElementById("search-input");
  const term = document.getElementById("resultados-termo");
  const back = document.getElementById("resultados-voltar");
  const mode = mediaTypeId === "all" || !MEDIA_TYPES[mediaTypeId]
    ? "all" : mediaTypeId;
  if (mode !== "all") activeMediaType = mode;
  input.value = query;
  term.textContent = `“${query}”`;
  showSearchView();
  if (scroll) back.scrollIntoView({ behavior: "smooth", block: "center" });
  const searchKey = `${mode}:${query}`;
  if (!scroll && lastSearchKey === searchKey && searchState.loaded
      && Object.values(searchState.groups).every((g) => g.status !== "loading")) {
    renderSearchResults();
    return;
  }
  document.getElementById("resultados-pessoas")?.replaceChildren();
  lastSearchKey = searchKey;
  resetSearchFilters();
  const types = mode === "all"
    ? Object.values(MEDIA_TYPES) : [MEDIA_TYPES[mode]];
  searchState = {
    query, mode, loaded: true,
    groups: Object.fromEntries(types.map((t) =>
      [t.id, { entries: [], status: "loading" }])),
  };
  const grid = document.getElementById("resultados-grid");
  const state = document.getElementById("resultados-state");
  const count = document.getElementById("resultados-filtro-count");
  grid.replaceChildren();
  if (count) count.textContent = "";
  setLoading(state, MEDIA_TYPES.anime);
  renderSearchPeople(query);
  await Promise.allSettled(types.map(async (mediaType) => {
    try {
      const params = mode === "all"
        ? (mediaType.id === "anime"
          ? { ...mediaType.buildSearchParams(query), "page[limit]": "9" }
          : { ...mediaType.buildSearchParams(query), limit: 9 })
        : mediaType.buildSearchParams(query);
      const entries = await mediaType.fetchItems(params);
      if (lastSearchKey !== searchKey) return;
      searchState.groups[mediaType.id] =
        { entries: entries || [], status: "done" };
    } catch (error) {
      console.error(`ANIMSTAR: falha ao buscar ${mediaType.label.toLowerCase()}`, error);
      if (lastSearchKey !== searchKey) return;
      searchState.groups[mediaType.id] = { entries: [], status: "error" };
    }
    if (lastSearchKey === searchKey) renderSearchResults();
  }));
}

/* ---------- Histórico de busca (item 127; 3.3 item 140) ----------
   Buscas recentes guardadas SÓ neste aparelho
   (localStorage): tocar num chip repete a busca na aba
   certa, e dá para limpar tudo. Nada vai para a conta.
   3.3: só as 4 mais recentes (não é por prazo): busca nova
   com o histórico cheio empurra a mais antiga para fora,
   repetir uma busca traz ela para o começo sem duplicar, e
   histórico antigo com mais de 4 é cortado ao carregar. */
const SEARCH_HISTORY_KEY = "animstar.searchHistory.v1";
const SEARCH_HISTORY_MAX = 4; // 3.3 item 140: só as 4 mais recentes
// SEARCH_HISTORY_PURE_START
function normalizeSearchHistory(rows) {
  const seen = new Set();
  const clean = [];
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const query = String(row?.query || "").trim().slice(0, 80);
    const mediaType = row?.mediaType === "all" || MEDIA_TYPES[row?.mediaType] ? row.mediaType : "all";
    const key = query.toLocaleLowerCase("pt-BR");
    if (!query || seen.has(key) || clean.length >= SEARCH_HISTORY_MAX) return;
    seen.add(key);
    clean.push({ query, mediaType });
  });
  return clean;
}
function addSearchHistoryEntry(rows, query, mediaType) {
  return normalizeSearchHistory([
    { query: String(query || "").trim(), mediaType },
    ...normalizeSearchHistory(rows),
  ]);
}
// SEARCH_HISTORY_PURE_END
function loadSearchHistory() {
  try {
    return normalizeSearchHistory(
      JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || "[]"));
  } catch { return []; }
}
function rememberSearch(query, mediaTypeId) {
  const next = addSearchHistoryEntry(loadSearchHistory(), query, mediaTypeId);
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
  } catch { /* sem localStorage: histórico só nesta visita */ }
  renderSearchHistory(next);
}
function renderSearchHistory(rows = loadSearchHistory()) {
  const box = document.getElementById("search-history");
  const chips = document.getElementById("search-history-chips");
  if (!box || !chips) return;
  const history = normalizeSearchHistory(rows);
  box.hidden = !history.length;
  chips.replaceChildren();
  history.forEach(({ query, mediaType }) => {
    const type = MEDIA_TYPES[mediaType] || null;
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "search-history__chip";
    chip.dataset.searchQuery = query;
    chip.dataset.searchType = mediaType;
    chip.setAttribute("aria-label",
      `Buscar de novo por ${query}${type ? ` em ${type.label.toLowerCase()}` : " em tudo"}`);
    chip.textContent = `${!type ? "✦" : type.id === "anime" ? "✦" : type.id === "series" ? "▷" : "🎬"} ${query}`;
    chip.addEventListener("click", () => {
      rememberSearch(query, mediaType);
      navigateTo({ name: "search", query, mediaType });
    });
    chips.appendChild(chip);
  });
}

function setupSearch() {
  const form = document.getElementById("search-form");
  const input = document.getElementById("search-input");
  const back = document.getElementById("resultados-voltar");
  setupSearchAutocomplete(input,
    document.getElementById("search-suggestions"));
  document.getElementById("pessoa-voltar")
    ?.addEventListener("click", () => goBackOrHome());

  // Voltar interno = voltar do navegador (mesmo passo).
  back.addEventListener("click", () => goBackOrHome());

  // v29 item 127: buscas recentes num toque + limpar.
  renderSearchHistory();
  document.getElementById("search-history-clear")
    ?.addEventListener("click", () => {
      try { localStorage.removeItem(SEARCH_HISTORY_KEY); } catch { /* segue */ }
      renderSearchHistory([]);
      showToast("🕐 Histórico de busca limpo.");
    });

  // Filtro rápido da busca (v28 item 120).
  ["busca-filtro-ano", "busca-filtro-nota", "busca-filtro-minha-lista"]
    .forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("input", renderSearchResults);
      el.addEventListener("change", () => {
        if (id === "busca-filtro-minha-lista" && el.checked && !currentUser()) {
          el.checked = false;
          showToast("Entre na conta para filtrar pela sua lista. ✦");
          return;
        }
        if (id === "busca-filtro-minha-lista" && el.checked && !myItemsLoaded) {
          loadMyItems().then(renderSearchResults).catch(renderSearchResults);
          return;
        }
        renderSearchResults();
      });
    });

  // v28 item 123: logo volta para a inicial E recarrega as
  // informações (vitrines, ranking e "Pra você"), sem precisar
  // puxar para atualizar.
  function goHome(event) {
    event.preventDefault();
    input.value = "";
    homeSectionsLoaded.delete(activeMediaType);
    rankingLoaded = false;
    if (currentView === "home") {
      showHomeView(true, activeMediaType);
      return;
    }
    navigateTo({ name: "home", mediaType: activeMediaType });
  }
  document.getElementById("logo-home").addEventListener("click", goHome);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) {
      showToast("Digite um nome para buscar em tudo. ✦");
      input.focus();
      return;
    }
    rememberSearch(query, "all");
    navigateTo({ name: "search", query, mediaType: "all" });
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
    return { name: "home", mediaType: "anime" };
  }
  const [path, queryString = ""] = raw.split("?");
  const query = new URLSearchParams(queryString);
  const parts = path.replace(/^\//, "").split("/").filter(Boolean)
    .map((part) => decodeURIComponent(part));
  if (!parts.length) return { name: "home", mediaType: "anime" };
  const [head, arg] = parts;
  if (head === "series") return { name: "home", mediaType: "series" };
  if (head === "filmes") return { name: "home", mediaType: "movie" };
  if (head === "busca") {
    const tipo = query.get("tipo");
    return {
      name: "search",
      query: query.get("q") || "",
      mediaType: tipo === "todos" ? "all" : MEDIA_TYPES[tipo] ? tipo : "all",
    };
  }
  if (head === "minha-lista") return { name: "list" };
  if (head === "amigos") return { name: "friends" };
  if (head === "notificacoes") return { name: "notifications" };
  if (head === "calendario") return { name: "calendar" };
  if (head === "perfil" && arg) {
    return { name: "publicProfile", username: arg.replace(/^@/, "") };
  }
  if (head === "perfil") return { name: "profile" };
  if (head === "configuracoes") return { name: "settings" };
  if (head === "estatisticas") return { name: "stats" };
  if (head === "jogos" && arg === "cruzadinha") {
    const tema = query.get("tema");
    return {
      name: "crossword",
      theme: ["anime", "serie", "filme"].includes(tema) ? tema : "anime",
    };
  }
  if (head === "jogos") return { name: "games" };
  if (head === "cruzadinha") {
    const tema = query.get("tema");
    return {
      name: "crossword",
      theme: ["anime", "serie", "filme"].includes(tema) ? tema : "anime",
    };
  }
  if (head === "crossover") {
    const de = Number(query.get("de"));
    const para = Number(query.get("para"));
    const desafio = Number(query.get("desafio"));
    const modo = query.get("modo");
    const data = query.get("data") || "";
    return {
      name: "crossover",
      // v24: dois modos. "diario" = um par por dia (data no
      // endereço joga aquele dia); "infinito" = joga toda hora.
      // Link antigo com de/para continua valendo como desafio
      // do Infinito.
      mode: modo === "infinito" ? "infinite"
        : modo === "diario" || /^\d{4}-\d{2}-\d{2}$/.test(data)
          ? "daily" : null,
      dateKey: /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : null,
      fromId: Number.isInteger(de) && de > 0 ? de : null,
      toId: Number.isInteger(para) && para > 0 ? para : null,
      challengeScore: query.has("desafio") && Number.isInteger(desafio)
        && desafio >= 0 && desafio <= 300 ? desafio : null,
    };
  }
  if (head === "calcada-da-fama" || head === "calcada") {
    return { name: "hall" };
  }
  if ((head === "pessoa" || head === "ator") && arg) return { name: "person", personId: arg };
  if (head === "anime" && arg) return { name: "detail", mediaType: "anime", externalId: arg };
  if (head === "serie" && arg) return { name: "detail", mediaType: "series", externalId: arg };
  if (head === "filme" && arg) return { name: "detail", mediaType: "movie", externalId: arg };
  if (head === "generos") return { name: "genres" };
  const tipoCatalogo = { anime: "anime", animes: "anime", series: "series", serie: "series",
    filme: "movie", filmes: "movie", movie: "movie" };
  if (head === "catalogo" && arg) {
    const tipo = tipoCatalogo[arg.toLowerCase()];
    if (tipo) {
      return { name: "catalog", mediaType: tipo,
        genreId: query.get("genero") || "all",
        sort: query.get("ordem") || "popularidade" };
    }
  }
  if (head === "genero" && arg && parts[2]) {
    const tipo = tipoCatalogo[arg.toLowerCase()];
    if (tipo) {
      return { name: "catalog", mediaType: tipo, genreId: parts[2],
        sort: query.get("ordem") || "popularidade" };
    }
  }
  if (head === "temporada") {
    if (arg === "filmes" || arg === "series") {
      return {
        name: "releases",
        mediaType: arg === "filmes" ? "movie" : "series",
        genre: query.get("genero") || "all",
        sortRecent: query.get("ordem-recentes") || "popularidade",
        sortUpcoming: query.get("ordem-proximos") || "estreia-antiga",
      };
    }
    if (!arg) {
      const current = currentSeason();
      return { name: "season", seasonKey: current.key, seasonYear: current.year, format: "", sort: "popularidade", genre: "all" };
    }
    const match = arg.match(/^(.+)-(\d{4})$/);
    const seasonKey = match ? SEASON_SLUGS[match[1].toLowerCase()] : null;
    if (seasonKey) {
      return {
        name: "season",
        seasonKey,
        seasonYear: Number(match[2]),
        format: normalizeSeasonFormats(query.get("formato")).join(","),
        sort: query.get("ordem") || "popularidade",
        genre: query.get("genero") || "all",
      };
    }
  }
  return { name: "home", mediaType: "anime" };
}

function routeHash(route) {
  switch (route.name) {
    case "search": {
      if (!route.query) return "#/busca";
      const tipo = route.mediaType === "all" ? "&tipo=todos"
        : route.mediaType && route.mediaType !== "anime"
          ? `&tipo=${route.mediaType}` : "";
      return `#/busca?q=${encodeURIComponent(route.query || "")}${tipo}`;
    }
    case "list":
      return "#/minha-lista";
    case "profile":
      return "#/perfil";
    case "settings":
      return "#/configuracoes";
    case "friends":
      return "#/amigos";
    case "notifications":
      return "#/notificacoes";
    case "calendar":
      return "#/calendario";
    case "publicProfile":
      return `#/perfil/@${encodeURIComponent(route.username || "")}`;
    case "stats":
      return "#/estatisticas";
    case "crossover": {
      const params = new URLSearchParams();
      if (route.mode === "infinite") params.set("modo", "infinito");
      if (route.mode === "daily" && route.dateKey) {
        params.set("data", route.dateKey);
      }
      if (route.fromId) params.set("de", String(route.fromId));
      if (route.toId) params.set("para", String(route.toId));
      if (route.challengeScore !== null && route.challengeScore !== undefined) {
        params.set("desafio", String(route.challengeScore));
      }
      const qs = params.toString();
      return `#/crossover${qs ? `?${qs}` : ""}`;
    }
    case "games":
      return "#/jogos";
    case "crossword":
      return `#/jogos/cruzadinha?tema=${route.theme || "anime"}`;
    case "hall":
      return "#/calcada-da-fama";
    case "person":
      return `#/pessoa/${encodeURIComponent(route.personId)}`;
    case "detail": {
      const prefix = { anime: "anime", series: "serie", movie: "filme" }[route.mediaType] || "anime";
      return `#/${prefix}/${encodeURIComponent(route.externalId)}`;
    }
    case "genres":
      return "#/generos";
    case "catalog": {
      const tipo = { anime: "animes", series: "series", movie: "filmes" }[route.mediaType] || "animes";
      const params = new URLSearchParams();
      if (route.genreId && route.genreId !== "all") params.set("genero", route.genreId);
      if (route.sort && route.sort !== "popularidade") params.set("ordem", route.sort);
      const qs = params.toString();
      return `#/catalogo/${tipo}${qs ? `?${qs}` : ""}`;
    }
    case "releases": {
      const tipo = route.mediaType === "movie" ? "filmes" : "series";
      const params = new URLSearchParams();
      if (route.genre && route.genre !== "all") params.set("genero", route.genre);
      if (route.sortRecent && route.sortRecent !== "popularidade") {
        params.set("ordem-recentes", route.sortRecent);
      }
      if (route.sortUpcoming && route.sortUpcoming !== "estreia-antiga") {
        params.set("ordem-proximos", route.sortUpcoming);
      }
      const qs = params.toString();
      return `#/temporada/${tipo}${qs ? `?${qs}` : ""}`;
    }
    case "season": {
      const slug = `${SEASON_SLUG_BY_KEY[route.seasonKey] || "inverno"}-${route.seasonYear}`;
      const params = new URLSearchParams();
      const routeFormats = normalizeSeasonFormats(route.format).join(",");
    if (routeFormats) params.set("formato", routeFormats);
      if (route.sort && route.sort !== "popularidade") params.set("ordem", route.sort);
      if (route.genre && route.genre !== "all") params.set("genero", route.genre);
      const qs = params.toString();
      return `#/temporada/${slug}${qs ? `?${qs}` : ""}`;
    }
    default:
      if (route.mediaType === "series") return "#/series";
      if (route.mediaType === "movie") return "#/filmes";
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

function setNavActive() {
  updateDrawerActive();
}

const AUTH_VIEWS = ["list", "profile", "settings", "stats", "notifications", "calendar"];

/* Desenha a tela de uma rota (sem mexer no histórico). */
function renderRoute(route, { scroll = true, restoreScrollY = null } = {}) {
  const newHash = routeHash(route);
  // 182: trocou de tela, "+ mais informações" aberto fecha.
  if (newHash !== lastRouteHash && typeof expandedItems !== "undefined") {
    expandedItems.clear();
  }
  lastRouteHash = newHash;
  // 186: voltar pra tela atualiza dados vencidos em silêncio.
  if (typeof maybeAutoRefresh === "function") maybeAutoRefresh(route.name);
  pendingScrollRestore = restoreScrollY;
  setNavActive(route.name);

  if (AUTH_VIEWS.includes(route.name) && !currentUser()) {
    if (session?.access_token) {
      // Link direto com sessão ainda restaurando: mostra a tela
      // com aviso de carregando; restoreSession redesenha depois.
      hideAllViews();
      currentView = route.name;
      detailState = null;
      const sectionId = { list: "minha-lista", profile: "perfil", settings: "configuracoes", stats: "estatisticas", notifications: "notificacoes", calendar: "calendario" }[route.name];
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
    showHomeView(false, activeMediaType);
    if (route.name === "list") pendingOpenList = true;
    if (route.name === "profile") pendingOpenProfile = true;
    if (route.name === "settings") pendingOpenSettings = true;
    if (route.name === "stats") pendingOpenStats = true;
    openAuthModal("login", "Entre ou crie sua conta grátis para ver esta tela.");
    return;
  }

  try {
  switch (route.name) {
    case "search":
      if (route.query) {
        showSearchResults(route.query, { scroll, mediaTypeId: route.mediaType || "all" });
      } else {
        showSearchView();
        document.getElementById("resultados").hidden = true;
        document.getElementById("resultados-voltar").hidden = true;
        if (scroll) setTimeout(() =>
          document.getElementById("search-input")?.focus({ preventScroll: true }), 60);
      }
      break;
    case "list":
      showMyListView({ scroll });
      break;
    case "profile":
      showProfileView({ scroll });
      break;
    case "settings":
      showSettingsView({ scroll });
      break;
    case "friends":
      showFriendsView({ scroll });
      break;
    case "notifications":
      showNotificationsView({ scroll });
      break;
    case "calendar":
      showCalendarView({ scroll });
      break;
    case "publicProfile":
      showPublicProfileView(route.username, { scroll });
      break;
    case "stats":
      showStatsView({ scroll });
      break;
    case "games":
      showGamesView({ scroll });
      break;
    case "crossword":
      showCrosswordView(route.theme || "anime", { scroll });
      break;
    case "crossover":
      showCrossoverView(route, { scroll });
      break;
    case "hall":
      showHallView({ scroll });
      break;
    case "person":
      showPersonView(route.personId, { scroll });
      break;
    case "detail": {
      const mediaType = MEDIA_TYPES[route.mediaType] || MEDIA_TYPES.anime;
      activeMediaType = mediaType.id;
      const known = detailSnapshots.get(`${mediaType.id}:${route.externalId}`);
      const saved = [...myItems.values()].find(
        (item) => item.media_type === mediaType.id
          && String(item.external_id) === String(route.externalId)
      );
      const snapshot = known?.snapshot || (saved
        ? snapshotFromListItem(saved)
        : {
            externalId: String(route.externalId),
            title: `Carregando ${mediaType.singular}…`,
            poster: null,
            posterCandidates: [],
            totalEpisodes: null,
            totalSeasons: null,
            seasonCounts: null,
            episodeDurationMinutes: null,
            metaLoaded: false,
          });
      showDetailView(snapshot, known?.mediaType || mediaType, { scroll });
      break;
    }
    case "season":
      showSeasonView(seasonFromKeyYear(route.seasonKey, route.seasonYear), {
        format: route.format || "",
        sort: route.sort || "popularidade",
        genre: route.genre || "all",
        scroll,
      });
      break;
    case "genres":
      showGenresView({ scroll });
      break;
    case "catalog":
      showCatalogView(route.mediaType, route.genreId || "all",
        route.sort || "popularidade", { scroll });
      break;
    case "releases":
      showReleasesView(route.mediaType, {
        genre: route.genre || "all",
        sortRecent: route.sortRecent || "popularidade",
        sortUpcoming: route.sortUpcoming || "estreia-antiga",
        scroll,
      });
      break;
    default:
      showHomeView(scroll, route.mediaType || "anime");
  }
  } catch (error) {
    // Uma tela quebrando não pode travar o site inteiro nem
    // jogar a pessoa de volta para a home sem explicação.
    console.error("ANIMSTAR: falha ao abrir a tela", route.name, error);
    const sectionId = { list: "minha-lista", profile: "perfil", settings: "configuracoes", stats: "estatisticas",
      friends: "amigos", crossover: "crossover", hall: "calcada",
      games: "jogos", crossword: "cruzadinha" }[route.name];
    if (sectionId) {
      hideAllViews();
      currentView = route.name;
      document.getElementById(sectionId).hidden = false;
    }
    showToast("Ops! Algo travou ao abrir esta tela. Toque de novo para tentar. ✦");
  }
  updateDrawerActive();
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
    if (name === "drawer") syncDrawerScrollLock(false);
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

/* Sessão caiu no meio do uso (401 sem renovação): limpa e
   pede login com explicação, em vez de tela morta. */
function expireSessionAndAskLogin() {
  saveSession(null);
  myProfile = null;
  myItemsLoaded = false;
  updateAuthUI();
  handleAuthRouteWithoutUser("Sua sessão expirou. Entre de novo para continuar de onde parou.");
}

/* Sessão não restaurou e a tela atual pede login. */
function handleAuthRouteWithoutUser(message = "Entre ou crie sua conta grátis para ver esta tela.") {
  if (AUTH_VIEWS.includes(currentView) && !currentUser()) {
    const route = { name: currentView };
    history.replaceState(
      { animstar: true, depth: history.state?.depth || 0, scrollY: 0 },
      "", "#/"
    );
    lastRouteHash = "#/";
    setNavActive("home");
    showHomeView(false, activeMediaType);
    if (route.name === "list") pendingOpenList = true;
    if (route.name === "profile") pendingOpenProfile = true;
    if (route.name === "settings") pendingOpenSettings = true;
    if (route.name === "stats") pendingOpenStats = true;
    openAuthModal("login", message);
  } else if (message.includes("expirou")) {
    showToast("Sua sessão expirou. Toque em Entrar para continuar. ✦");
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
      if (name === "drawer") {
        syncDrawerScrollLock(false);
        document.getElementById("menu-btn").focus();
      }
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
      showHomeView(false, activeMediaType);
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
const MODAL_IDS = {
  auth: "auth-modal", status: "status-modal", help: "help-modal",
  ratings: "ratings-modal", drawer: "drawer", surprise: "surprise-modal",
  favorites: "favorites-modal", people: "people-modal",
};
let activeModal = null;
let suppressNextPop = false;

function syncDrawerScrollLock(open) {
  // Item 159: com o menu aberto, o fundo não rola (nem com a
  // rodinha sobre o menu/backdrop, nem arrastando no celular).
  document.body.classList.toggle("drawer-open", Boolean(open));
  const backdrop = document.getElementById("drawer-backdrop");
  if (backdrop) backdrop.hidden = !open;
  const menuBtn = document.getElementById("menu-btn");
  if (menuBtn) menuBtn.setAttribute("aria-expanded", String(Boolean(open)));
}
function showModalUI(name) {
  Object.entries(MODAL_IDS).forEach(([key, id]) => {
    document.getElementById(id).hidden = key !== name;
  });
  syncDrawerScrollLock(name === "drawer");
  if (name === "drawer") updateDrawerActive();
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
  if (name === "drawer") syncDrawerScrollLock(false);
  if (history.state?.modal === name) {
    // Consome o passo do modal sem redesenhar a tela.
    suppressNextPop = true;
    setTimeout(() => { suppressNextPop = false; }, 800);
    history.back();
  }
}


/* ============================================================
   v15 — Amigos, perfil público e Conquistas (itens 39 e 40)
   ============================================================
   39. Amigos: buscar pessoa pelo @ ou nome, enviar/aceitar/
       recusar pedidos, ver quem está online agora (presença
       Realtime que já existia: logado entra como "user:<id>",
       visitante continua anônimo e só conta no rodapé) e
       abrir o perfil público da pessoa (#/perfil/@username).
       Privacidade da lista: cada pessoa escolhe no próprio
       perfil quem vê a lista dela — pública, só amigos
       (padrão seguro) ou só ela. Quem garante é o banco
       (SQL v7, RLS); aqui a tela só respeita a escolha.
   40. Conquistas: nível espacial + medalhas calculados dos
       dados que já existem (tempo assistido estimado, títulos
       concluídos, episódios, dias de atividade). Sem tabela
       nova: no perfil dos outros, um resumo agregado do banco
       (SQL v7) traz só os números — nunca os títulos de quem
       escondeu a lista.
   Antes do SQL v7: a busca de pessoas e o próprio nível já
   funcionam; pedidos de amizade e o resumo dos outros mostram
   o aviso "quase lá" e nada quebra. */

// SOCIAL_PURE_START
/* Níveis pelo tempo assistido estimado (horas). Tempos da
   v17 (item 44): o Sizau vai cadastrar tudo que assistiu na
   vida, então subir de nível virou conquista de verdade. */
const ACHIEVEMENT_LEVELS = [
  { name: "Cadete", icon: "🌱", hours: 0 },
  { name: "Explorador", icon: "🧭", hours: 25 },
  { name: "Viajante Estelar", icon: "🚀", hours: 75 },
  { name: "Navegador", icon: "🛰️", hours: 150 },
  { name: "Capitão", icon: "⭐", hours: 300 },
  { name: "Comandante", icon: "🌟", hours: 600 },
  { name: "Almirante Estelar", icon: "☄️", hours: 1200 },
  { name: "Guardião da Galáxia", icon: "🛡️", hours: 2500 },
  { name: "Mestre das Constelações", icon: "✨", hours: 5000 },
  { name: "Lenda do ANIMSTAR", icon: "👑", hours: 10000 },
];

/* Medalhas por marcos. metric = campo das estatísticas:
   completed (títulos concluídos), hours (horas assistidas),
   episodes (episódios de animes/séries), activeDays (dias com
   tempo registrado), bestStreak (maior sequência de dias),
   rated (títulos avaliados), movies (filmes concluídos) e
   totalTitles (títulos na lista) e accountYears (anos de conta, v27). São 50 medalhas. */
const ACHIEVEMENT_MEDALS = [
  { id: "completed-1", icon: "🎬", metric: "completed", target: 1, title: "Primeira estrela", desc: "Conclua o primeiro título" },
  { id: "completed-10", icon: "🍿", metric: "completed", target: 10, title: "Maratonista iniciante", desc: "Conclua 10 títulos" },
  { id: "completed-25", icon: "🎞️", metric: "completed", target: 25, title: "Colecionador", desc: "Conclua 25 títulos" },
  { id: "completed-50", icon: "🏅", metric: "completed", target: 50, title: "Veterano da tela", desc: "Conclua 50 títulos" },
  { id: "completed-100", icon: "🏆", metric: "completed", target: 100, title: "Centenário", desc: "Conclua 100 títulos" },
  { id: "completed-250", icon: "💎", metric: "completed", target: 250, title: "Lenda da maratona", desc: "Conclua 250 títulos" },
  { id: "completed-500", icon: "🌌", metric: "completed", target: 500, title: "Guardião do catálogo", desc: "Conclua 500 títulos" },
  { id: "hours-1", icon: "⏱️", metric: "hours", target: 1, title: "Primeira hora", desc: "Assista a 1 hora no total" },
  { id: "hours-10", icon: "🌙", metric: "hours", target: 10, title: "Noite de maratona", desc: "Assista a 10 horas no total" },
  { id: "hours-50", icon: "🔭", metric: "hours", target: 50, title: "Observador dedicado", desc: "Assista a 50 horas no total" },
  { id: "hours-100", icon: "🌌", metric: "hours", target: 100, title: "Cem horas entre estrelas", desc: "Assista a 100 horas no total" },
  { id: "hours-250", icon: "🪐", metric: "hours", target: 250, title: "Orbital", desc: "Assista a 250 horas no total" },
  { id: "hours-500", icon: "🌠", metric: "hours", target: 500, title: "Cometa", desc: "Assista a 500 horas no total" },
  { id: "hours-1000", icon: "👑", metric: "hours", target: 1000, title: "Mil horas de constelação", desc: "Assista a 1.000 horas no total" },
  { id: "hours-2500", icon: "🚀", metric: "hours", target: 2500, title: "Viajante do tempo", desc: "Assista a 2.500 horas no total" },
  { id: "hours-5000", icon: "🌟", metric: "hours", target: 5000, title: "Eterno espectador", desc: "Assista a 5.000 horas no total" },
  { id: "episodes-10", icon: "▶️", metric: "episodes", target: 10, title: "Aquecendo", desc: "Veja 10 episódios" },
  { id: "episodes-100", icon: "📺", metric: "episodes", target: 100, title: "Cem episódios", desc: "Veja 100 episódios" },
  { id: "episodes-500", icon: "🔥", metric: "episodes", target: 500, title: "Quinhentos e contando", desc: "Veja 500 episódios" },
  { id: "episodes-1000", icon: "💫", metric: "episodes", target: 1000, title: "Mil episódios", desc: "Veja 1.000 episódios" },
  { id: "episodes-2500", icon: "🌟", metric: "episodes", target: 2500, title: "One Piece mode", desc: "Veja 2.500 episódios" },
  { id: "episodes-5000", icon: "🏴‍☠️", metric: "episodes", target: 5000, title: "Rei dos episódios", desc: "Veja 5.000 episódios" },
  { id: "days-3", icon: "📅", metric: "activeDays", target: 3, title: "Três dias de tela", desc: "Tempo registrado em 3 dias diferentes" },
  { id: "days-7", icon: "🗓️", metric: "activeDays", target: 7, title: "Uma semana de tela", desc: "Tempo registrado em 7 dias diferentes" },
  { id: "days-30", icon: "🌕", metric: "activeDays", target: 30, title: "Um mês de tela", desc: "Tempo registrado em 30 dias diferentes" },
  { id: "days-100", icon: "☀️", metric: "activeDays", target: 100, title: "Cem dias de tela", desc: "Tempo registrado em 100 dias diferentes" },
  { id: "days-365", icon: "🌍", metric: "activeDays", target: 365, title: "Um ano de tela", desc: "Tempo registrado em 365 dias diferentes" },
  { id: "streak-3", icon: "✦", metric: "bestStreak", target: 3, title: "Sequência de 3 dias", desc: "Assista em 3 dias seguidos" },
  { id: "streak-7", icon: "⭐", metric: "bestStreak", target: 7, title: "Semana perfeita", desc: "Assista em 7 dias seguidos" },
  { id: "streak-14", icon: "🌟", metric: "bestStreak", target: 14, title: "Duas semanas seguidas", desc: "Assista em 14 dias seguidos" },
  { id: "streak-30", icon: "🏆", metric: "bestStreak", target: 30, title: "Mês perfeito", desc: "Assista em 30 dias seguidos" },
  { id: "streak-60", icon: "🔥", metric: "bestStreak", target: 60, title: "Dois meses perfeitos", desc: "Assista em 60 dias seguidos" },
  { id: "streak-100", icon: "💯", metric: "bestStreak", target: 100, title: "Cem dias sem falhar", desc: "Assista em 100 dias seguidos" },
  { id: "rated-1", icon: "★", metric: "rated", target: 1, title: "Primeira nota", desc: "Avalie o primeiro título" },
  { id: "rated-10", icon: "🎭", metric: "rated", target: 10, title: "Crítico em formação", desc: "Avalie 10 títulos" },
  { id: "rated-50", icon: "🖋️", metric: "rated", target: 50, title: "Crítico oficial", desc: "Avalie 50 títulos" },
  { id: "rated-100", icon: "🎓", metric: "rated", target: 100, title: "Crítico mestre", desc: "Avalie 100 títulos" },
  { id: "rated-250", icon: "🏛️", metric: "rated", target: 250, title: "Lenda da crítica", desc: "Avalie 250 títulos" },
  { id: "movies-1", icon: "🎥", metric: "movies", target: 1, title: "Primeira sessão", desc: "Conclua o primeiro filme" },
  { id: "movies-10", icon: "🍿", metric: "movies", target: 10, title: "Cinéfilo iniciante", desc: "Conclua 10 filmes" },
  { id: "movies-25", icon: "🎞️", metric: "movies", target: 25, title: "Cinéfilo", desc: "Conclua 25 filmes" },
  { id: "movies-50", icon: "🎬", metric: "movies", target: 50, title: "Cinéfilo dedicado", desc: "Conclua 50 filmes" },
  { id: "movies-100", icon: "🏆", metric: "movies", target: 100, title: "Mestre do cinema", desc: "Conclua 100 filmes" },
  { id: "movies-250", icon: "👑", metric: "movies", target: 250, title: "Lenda do cinema", desc: "Conclua 250 filmes" },
  { id: "titles-500", icon: "📚", metric: "totalTitles", target: 500, title: "Biblioteca estelar", desc: "Tenha 500 títulos na sua lista" },
  { id: "account-1", icon: "🎂", metric: "accountYears", target: 1, title: "1 ano de ANIMSTAR", desc: "Complete 1 ano de conta" },
  { id: "account-2", icon: "🎂", metric: "accountYears", target: 2, title: "2 anos de ANIMSTAR", desc: "Complete 2 anos de conta" },
  { id: "account-3", icon: "🎂", metric: "accountYears", target: 3, title: "3 anos de ANIMSTAR", desc: "Complete 3 anos de conta" },
  { id: "account-4", icon: "🎂", metric: "accountYears", target: 4, title: "4 anos de ANIMSTAR", desc: "Complete 4 anos de conta" },
  { id: "account-5", icon: "🎂", metric: "accountYears", target: 5, title: "5 anos de ANIMSTAR", desc: "Complete 5 anos de conta" },
];
/* Anos completos de conta (v27, item 110): aniversário conta
   no dia exato em que a conta foi criada. */
function accountYearsFrom(createdAt, now = new Date()) {
  if (!createdAt) return null;
  const start = new Date(createdAt);
  if (Number.isNaN(start.getTime())) return null;
  let years = now.getFullYear() - start.getFullYear();
  const anniversary = new Date(start);
  anniversary.setFullYear(start.getFullYear() + years);
  if (now < anniversary) years -= 1;
  return Math.max(0, years);
}
function accountAnniversarySeal(createdAt) {
  const years = accountYearsFrom(createdAt);
  if (!years || years < 1) return null;
  const span = document.createElement("span");
  span.className = "anniversary-seal";
  span.textContent = `🎂 ${years} ${years === 1 ? "ano" : "anos"} de ANIMSTAR`;
  span.title = "Aniversário de conta no ANIMSTAR";
  return span;
}

/* Estatísticas base das conquistas. Campo null = "não sabemos"
   (ex.: dias de atividade de outra pessoa antes do SQL v7) —
   medalha sem dado aparece como "sem dados", nunca inventada. */
function normalizeAchievementStats(stats) {
  const num = (value) => {
    if (value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const minutes = num(stats?.minutes) || 0;
  return {
    minutes,
    hours: minutes / 60,
    completed: num(stats?.completed) || 0,
    episodes: num(stats?.episodes) || 0,
    movies: num(stats?.movies),
    rated: num(stats?.rated),
    activeDays: num(stats?.activeDays),
    bestStreak: num(stats?.bestStreak),
    totalTitles: num(stats?.totalTitles),
    accountYears: num(stats?.accountYears),
  };
}

function computeAchievements(stats) {
  const s = normalizeAchievementStats(stats);
  let levelIndex = 0;
  ACHIEVEMENT_LEVELS.forEach((level, index) => {
    if (s.hours >= level.hours) levelIndex = index;
  });
  const level = ACHIEVEMENT_LEVELS[levelIndex];
  const nextLevel = ACHIEVEMENT_LEVELS[levelIndex + 1] || null;
  const progress = nextLevel
    ? Math.min(1, Math.max(0,
        (s.hours - level.hours) / (nextLevel.hours - level.hours)))
    : 1;
  const medals = ACHIEVEMENT_MEDALS.map((medal) => {
    const current = s[medal.metric];
    const known = current !== null && current !== undefined;
    return {
      ...medal,
      current: known ? current : null,
      earned: known && current >= medal.target,
      remaining: known ? Math.max(0, medal.target - current) : null,
      ratio: known ? Math.min(1, current / medal.target) : null,
    };
  });
  return {
    stats: s,
    level: { ...level, number: levelIndex + 1 },
    nextLevel,
    progress,
    hoursToNext: nextLevel ? Math.max(0, nextLevel.hours - s.hours) : 0,
    medals,
    earnedMedals: medals.filter((m) => m.earned),
    nextMedals: medals
      .filter((m) => !m.earned && m.current !== null)
      .sort((a, b) => b.ratio - a.ratio || a.target - b.target),
  };
}

/* Dias com tempo registrado, a partir de watch_activity:
   avanço do dia a dia conta no dia marcado; bloco com datas
   conta nos dias informados (igual às Estatísticas); bloco
   sem datas não inventa dia nenhum. */
function activityActiveDateKeys(rows) {
  const keys = new Set();
  const dayMs = 24 * 60 * 60 * 1000;
  const parse = (key) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
    return match
      ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
      : null;
  };
  const format = (ms) => new Date(ms).toISOString().slice(0, 10);
  (rows || []).forEach((row) => {
    if (row.kind === "bulk" && row.period_start && row.period_end) {
      const start = parse(row.period_start);
      const end = parse(row.period_end);
      if (start === null || end === null || end < start) return;
      const days = Math.min(3660, Math.floor((end - start) / dayMs));
      for (let i = 0; i <= days; i += 1) keys.add(format(start + i * dayMs));
    } else if (row.kind !== "bulk" && row.activity_date) {
      if (parse(row.activity_date) !== null) keys.add(String(row.activity_date));
    }
  });
  return [...keys].sort();
}

function computeStreaks(dateKeys, todayKey) {
  const keys = [...new Set(dateKeys || [])].sort();
  if (!keys.length) return { activeDays: 0, bestStreak: 0, currentStreak: 0 };
  const dayMs = 24 * 60 * 60 * 1000;
  const toMs = (key) => {
    const [y, m, d] = String(key).split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  let best = 1;
  let run = 1;
  for (let i = 1; i < keys.length; i += 1) {
    run = toMs(keys[i]) - toMs(keys[i - 1]) === dayMs ? run + 1 : 1;
    if (run > best) best = run;
  }
  let current = 0;
  if (todayKey) {
    const set = new Set(keys);
    let cursor = toMs(todayKey);
    if (!set.has(todayKey)) cursor -= dayMs; // ontem ainda mantém a sequência
    while (set.has(new Date(cursor).toISOString().slice(0, 10))) {
      current += 1;
      cursor -= dayMs;
    }
  }
  return { activeDays: keys.length, bestStreak: best, currentStreak: current };
}

/* Estado da relação entre eu e outra pessoa, a partir das
   linhas de friendships que envolvem nós dois. */
function friendshipState(myId, otherId, rows) {
  if (!myId || !otherId) return { state: "none", row: null };
  if (myId === otherId) return { state: "self", row: null };
  const row = (rows || []).find((r) =>
    (r.requester_id === myId && r.addressee_id === otherId) ||
    (r.requester_id === otherId && r.addressee_id === myId));
  if (!row) return { state: "none", row: null };
  if (row.status === "accepted") return { state: "friends", row };
  return {
    state: row.requester_id === myId ? "pending_sent" : "pending_received",
    row,
  };
}

function pendingReceivedCount(myId, rows) {
  if (!myId) return 0;
  return (rows || []).filter((r) =>
    r.addressee_id === myId && r.status === "pending").length;
}

/* Visibilidade da lista: valor desconhecido/ausente (antes do
   SQL v7) vira o padrão seguro "só amigos". */
function normalizeListVisibility(value) {
  return ["public", "friends", "private"].includes(value) ? value : "friends";
}

function canViewList({ viewerId, ownerId, visibility, isFriend }) {
  if (viewerId && viewerId === ownerId) return true;
  const mode = normalizeListVisibility(visibility);
  if (mode === "public") return true;
  if (mode === "friends") return Boolean(viewerId && isFriend);
  return false;
}

/* Quem está online agora, pelo estado da presença Realtime:
   logado entra com a chave "user:<id>" (e o id também vai no
   payload); visitante é "visitor:<id temporário>" e nunca
   aparece aqui — ele só conta no contador do rodapé. */
function onlineUserIds(presenceState) {
  const ids = new Set();
  Object.entries(presenceState || {}).forEach(([key, value]) => {
    if (key.startsWith("user:") && key.length > 5) ids.add(key.slice(5));
    (value?.metas || []).forEach((meta) => {
      if (meta?.user_id) ids.add(String(meta.user_id));
    });
  });
  return ids;
}
// SOCIAL_PURE_END

let friendships = [];
let myFollows = []; // linhas de follows que envolvem eu (v26)
let myBlocks = []; // quem eu bloqueei (v26)
let blockedByMe = new Set();
let friendshipsLoaded = false;
let friendshipsAvailable = null; // null = ainda não sabemos (SQL v7)
let friendProfiles = new Map(); // id → perfil básico
let friendsSearchResults = null; // null = ainda não buscou
let friendsToken = 0;
let publicProfileToken = 0;
let publicProfileData = null; // { profile, items, summary }

const LIST_VISIBILITY_LABELS = {
  public: "Pública — qualquer pessoa pode ver",
  friends: "Só amigos — quem você aceitou como amigo",
  private: "Só eu — ninguém mais vê",
};

function personDisplayName(profile) {
  return profile?.display_name?.trim() || profile?.username || "Usuário ANIMSTAR";
}

function memberSinceLabelFor(profile) {
  const raw = profile?.created_at;
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    day: "numeric", month: "long", year: "numeric",
  }).format(date);
  return `✦ Membro desde ${formatted}`;
}

/* Perfis básicos (nome, @, foto, membro desde, privacidade).
   Antes do SQL v7 a coluna list_visibility não existe: tenta
   com ela e, se o banco reclamar, repete sem — sem quebrar. */
async function fetchProfilesQuery(query) {
  // Camadas conforme as atualizações do banco já rodadas:
  // bio (SQL v11) → list_visibility (SQL v7) → básico.
  const tiers = [
    "id,username,display_name,avatar_url,created_at,list_visibility,bio,banner_url,featured_medal_ids",
    "id,username,display_name,avatar_url,created_at,list_visibility,bio,banner_url",
    "id,username,display_name,avatar_url,created_at,list_visibility,bio",
    "id,username,display_name,avatar_url,created_at,list_visibility",
    "id,username,display_name,avatar_url,created_at",
  ];
  let lastError = null;
  for (const columns of tiers) {
    try {
      return await publicRestFetch(`/rest/v1/profiles?select=${columns}&${query}`);
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

async function fetchProfilesByIds(ids) {
  const wanted = [...new Set((ids || []).filter(Boolean))];
  const missing = wanted.filter((id) => !friendProfiles.has(id));
  if (missing.length) {
    const rows = await fetchProfilesQuery(`id=in.(${missing.join(",")})`);
    (rows || []).forEach((row) => friendProfiles.set(row.id, row));
  }
  return friendProfiles;
}

async function loadFriendships(force = false) {
  if (!currentUser()) {
    friendships = []; myFollows = []; myBlocks = []; blockedByMe = new Set();
    friendshipsLoaded = false;
    updateFriendsBadge();
    return friendships;
  }
  if (friendshipsLoaded && !force) return friendships;
  const me = currentUser().id;
  try {
    const rows = await restFetch("/rest/v1/friendships?select=*&order=created_at.desc");
    friendships = Array.isArray(rows) ? rows : [];
    friendshipsAvailable = true;
  } catch (error) {
    if (isMissingTableError(error)) { friendshipsAvailable = false; friendships = []; }
    else console.error("ANIMSTAR: falha ao carregar amigos", error);
  }
  try {
    const rows = await restFetch(
      `/rest/v1/follows?select=*&or=(follower_id.eq.${me},following_id.eq.${me})`);
    myFollows = Array.isArray(rows) ? rows : [];
    followsAvailable = true;
  } catch (error) {
    if (isMissingTableError(error)) followsAvailable = false;
    myFollows = [];
  }
  try {
    const rows = await restFetch(
      `/rest/v1/user_blocks?select=*&blocker_id=eq.${me}`);
    myBlocks = Array.isArray(rows) ? rows : [];
    blockedByMe = new Set(myBlocks.map((r) => r.blocked_id));
  } catch { myBlocks = []; blockedByMe = new Set(); }
  friendshipsLoaded = true;
  const otherIds = [
    ...friendships.map((row) => row.requester_id === me ? row.addressee_id : row.requester_id),
    ...myFollows.map((row) => row.follower_id === me ? row.following_id : row.follower_id),
    ...myBlocks.map((row) => row.blocked_id),
  ];
  await fetchProfilesByIds(otherIds).catch(() => {});
  updateFriendsBadge();
  return friendships;
}

/* Relação unificada (v26, item 73): seguir é o único botão.
   Eu sigo + segue de volta = amigos (libera lista "só amigos").
   Amizade aceita antiga também conta como amigos, mesmo antes
   da migração do SQL v14 — ninguém perde ninguém. */
function relationshipState(otherId) {
  const me = currentUser()?.id;
  if (!me || !otherId) return { state: "none", iFollow: false, followsMe: false, isFriend: false };
  if (me === otherId) return { state: "self", iFollow: false, followsMe: false, isFriend: false };
  const iFollow = myFollows.some((r) => r.follower_id === me && r.following_id === otherId);
  const followsMe = myFollows.some((r) => r.follower_id === otherId && r.following_id === me);
  const legacy = friendshipState(me, otherId, friendships);
  const isFriend = (iFollow && followsMe) || legacy.state === "friends";
  let state = "none";
  if (isFriend) state = "friends";
  else if (iFollow || legacy.state === "pending_sent") state = "pending_sent";
  else if (followsMe || legacy.state === "pending_received") state = "pending_received";
  return { state, iFollow, followsMe, isFriend, legacyRow: legacy.row };
}

function updateFriendsBadge() {
  const badge = document.getElementById("drawer-friends-badge");
  if (!badge) return;
  let count = 0;
  if (currentUser()) {
    const me = currentUser().id;
    const waiting = new Set();
    myFollows.forEach((r) => {
      if (r.following_id === me && !relationshipState(r.follower_id).iFollow
          && !relationshipState(r.follower_id).isFriend) waiting.add(r.follower_id);
    });
    friendships.forEach((r) => {
      if (r.addressee_id === me && r.status === "pending") waiting.add(r.requester_id);
    });
    count = waiting.size;
  }
  badge.textContent = count ? String(count) : "";
  badge.hidden = !count;
  badge.setAttribute("aria-label",
    count ? `${count} pessoa(s) te seguindo esperando você seguir de volta` : "");
}

function openFriends() {
  // Deslogado também pode abrir: vê o convite para entrar.
  navigateTo({ name: "friends" });
}

function openPublicProfile(username) {
  if (!username) return;
  navigateTo({ name: "publicProfile", username: String(username).replace(/^@/, "") });
}

/* ---------- Conquistas: estatísticas e desenho ---------- */

/* Estatísticas das conquistas a partir de itens da lista
   (meus ou de outra pessoa, quando a lista é visível) e dos
   registros de atividade, quando disponíveis. */
function achievementStatsFromItems(items, activities, createdAt = null) {
  const list = items || [];
  let minutes = 0;
  let completed = 0;
  let episodes = 0;
  let movies = 0;
  let rated = 0;
  list.forEach((item) => {
    const watchedMinutes = itemWatchMinutes(item);
    if (watchedMinutes) minutes += watchedMinutes;
    if (item.status === "completed") completed += 1;
    if (item.media_type === "movie") {
      if (item.status === "completed") movies += 1;
    } else {
      episodes += episodesWatched(item);
    }
    if (Number(item.rating) > 0) rated += 1;
  });
  const streaks = activities
    ? computeStreaks(activityActiveDateKeys(activities), localDateKey(new Date()))
    : null;
  return {
    minutes,
    completed,
    episodes,
    movies,
    rated,
    totalTitles: list.length,
    activeDays: streaks ? streaks.activeDays : null,
    bestStreak: streaks ? streaks.bestStreak : null,
    accountYears: accountYearsFrom(createdAt),
  };
}

function formatMedalCurrent(medal) {
  if (medal.current === null) return "sem dados ainda";
  const current = medal.metric === "hours"
    ? Math.floor(medal.current)
    : Math.floor(medal.current);
  const target = medal.target.toLocaleString("pt-BR");
  return medal.earned
    ? `${current.toLocaleString("pt-BR")} de ${target} ✓`
    : `faltam ${Math.ceil(medal.remaining).toLocaleString("pt-BR")} (${current.toLocaleString("pt-BR")} de ${target})`;
}

/* ---------- v29 itens 129/130: 3 medalhas em destaque ----------
   A pessoa escolhe até 3 medalhas conquistadas para exibir
   no perfil. Só a dona da conta vê TODAS as medalhas dela;
   as outras pessoas veem só as 3 escolhidas. Quem garante
   isso é o banco (SQL v17): o resumo público devolve só o
   nível e as 3 escolhidas, nunca os totais que revelariam
   a lista completa. Antes do SQL v17, a escolha fica só
   neste aparelho (aviso honesto na tela) e o site continua
   mostrando só as escolhidas no perfil dos outros. */
let achievementsPanelOpen = false;
function medalById(id) {
  return ACHIEVEMENT_MEDALS.find((medal) => medal.id === id) || null;
}
function normalizeFeaturedMedalIds(ids) {
  const seen = new Set();
  const clean = [];
  (Array.isArray(ids) ? ids : []).forEach((id) => {
    const key = String(id || "");
    if (!seen.has(key) && medalById(key) && clean.length < 3) {
      seen.add(key);
      clean.push(key);
    }
  });
  return clean;
}
function featuredMedalsLocalKey() {
  return `animstar.featuredMedals.${currentUser()?.id || "visitante"}`;
}
function featuredMedalsPersisted() {
  return Boolean(myProfile && "featured_medal_ids" in myProfile);
}
function getMyFeaturedMedalIds() {
  if (featuredMedalsPersisted()) {
    return normalizeFeaturedMedalIds(myProfile.featured_medal_ids);
  }
  try {
    return normalizeFeaturedMedalIds(
      JSON.parse(localStorage.getItem(featuredMedalsLocalKey()) || "[]"));
  } catch { return []; }
}
async function saveFeaturedMedalIds(ids) {
  const clean = normalizeFeaturedMedalIds(ids);
  if (featuredMedalsPersisted()) {
    const data = await restFetch("/rest/v1/rpc/set_featured_medals", {
      method: "POST", body: { p_medal_ids: clean },
    });
    const saved = normalizeFeaturedMedalIds(
      Array.isArray(data) ? data : data?.featured_medal_ids ?? clean);
    if (myProfile) myProfile = { ...myProfile, featured_medal_ids: saved };
    try { localStorage.removeItem(featuredMedalsLocalKey()); } catch { /* segue */ }
    return saved;
  }
  try {
    localStorage.setItem(featuredMedalsLocalKey(), JSON.stringify(clean));
  } catch { /* sem localStorage: escolha só nesta visita */ }
  return clean;
}
function buildFeaturedMedalSlots(featuredIds, { own = false } = {}) {
  const wrap = document.createElement("div");
  wrap.className = "featured-medals";
  const chosen = normalizeFeaturedMedalIds(featuredIds);
  for (let slot = 0; slot < 3; slot += 1) {
    const medal = medalById(chosen[slot]);
    const cell = document.createElement("div");
    if (medal) {
      cell.className = "featured-medal";
      cell.dataset.featuredSlot = String(slot + 1);
      const icon = document.createElement("span");
      icon.className = "featured-medal__icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = medal.icon;
      const title = document.createElement("span");
      title.className = "featured-medal__title";
      title.textContent = medal.title;
      const desc = document.createElement("span");
      desc.className = "featured-medal__desc";
      desc.textContent = medal.desc;
      cell.append(icon, title, desc);
    } else {
      cell.className = "featured-medal featured-medal--empty";
      cell.dataset.featuredSlot = String(slot + 1);
      const icon = document.createElement("span");
      icon.className = "featured-medal__icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "☆";
      const title = document.createElement("span");
      title.className = "featured-medal__title";
      title.textContent = own ? "Vaga livre" : "—";
      const desc = document.createElement("span");
      desc.className = "featured-medal__desc";
      desc.textContent = own
        ? "Toque em “☆ Destaque” numa medalha conquistada aqui embaixo."
        : "Nenhuma medalha escolhida para esta vaga.";
      cell.append(icon, title, desc);
    }
    wrap.appendChild(cell);
  }
  return wrap;
}
function refreshFeaturedMedalUI(box, featuredIds) {
  if (!box) return;
  const chosen = normalizeFeaturedMedalIds(featuredIds);
  const old = box.querySelector(".featured-medals");
  if (old) old.replaceWith(buildFeaturedMedalSlots(chosen, { own: true }));
  box.querySelectorAll("[data-featured-medal]").forEach((btn) => {
    const active = chosen.includes(btn.dataset.featuredMedal);
    btn.setAttribute("aria-pressed", String(active));
    btn.textContent = active ? "⭐ Em destaque" : "☆ Destaque";
    btn.classList.toggle("is-active", active);
    btn.closest(".medal")?.classList.toggle("medal--featured", active);
  });
  const count = box.querySelector(".featured-medals__count");
  if (count) {
    count.textContent = `⭐ Medalhas em destaque (${chosen.length} de 3)`;
  }
}
async function toggleFeaturedMedal(medal, box) {
  const current = getMyFeaturedMedalIds();
  let next;
  if (current.includes(medal.id)) {
    next = current.filter((id) => id !== medal.id);
  } else if (current.length >= 3) {
    showToast("Você já tem 3 medalhas em destaque. Tire uma para colocar outra. ⭐");
    return;
  } else {
    next = [...current, medal.id];
  }
  refreshFeaturedMedalUI(box, next);
  try {
    const saved = await saveFeaturedMedalIds(next);
    refreshFeaturedMedalUI(box, saved);
    showToast(featuredMedalsPersisted()
      ? "⭐ Medalhas em destaque salvas!"
      : "⭐ Escolha guardada neste aparelho. Ela passa a valer para todo mundo depois da atualização do banco (SQL v17).");
  } catch (error) {
    console.error("ANIMSTAR: falha ao salvar medalhas em destaque", error);
    refreshFeaturedMedalUI(box, current);
    showToast("Não consegui salvar as medalhas em destaque agora. Tente de novo.");
  }
}

function buildAchievementsBox(stats, { own = false } = {}) {
  const result = computeAchievements(stats);
  const { stats: s, level, nextLevel } = result;
  const box = document.createElement("div");
  box.className = "profile-box achievements";
  const title = document.createElement("h3");
  title.className = "profile-box__title";
  title.textContent = "🏆 Conquistas";
  box.appendChild(title);

  const head = document.createElement("div");
  head.className = "achievements__head";
  const icon = document.createElement("span");
  icon.className = "achievements__level-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = level.icon;
  const headText = document.createElement("div");
  const levelName = document.createElement("p");
  levelName.className = "achievements__level";
  levelName.textContent = `Nível ${level.number} — ${level.name}`;
  const levelNote = document.createElement("p");
  levelNote.className = "achievements__level-note";
  levelNote.textContent = nextLevel
    ? `${formatWatchTime(s.minutes)} assistidos (estimativa). Faltam cerca de ${Math.ceil(result.hoursToNext).toLocaleString("pt-BR")}h para virar ${nextLevel.name}.`
    : `${formatWatchTime(s.minutes)} assistidos (estimativa). Nível máximo alcançado! 👑`;
  headText.append(levelName, levelNote);
  head.append(icon, headText);
  box.appendChild(head);

  const bar = document.createElement("span");
  bar.className = "genre-rank__bar achievements__bar";
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-label", nextLevel
    ? `Progresso até o nível ${nextLevel.name}`
    : "Nível máximo");
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  bar.setAttribute("aria-valuenow", String(Math.round(result.progress * 100)));
  const fill = document.createElement("span");
  fill.style.width = `${Math.max(2, Math.round(result.progress * 100))}%`;
  bar.appendChild(fill);
  box.appendChild(bar);

  const chips = document.createElement("p");
  chips.className = "achievements__chips";
  const chipTexts = [
    `⏱ ${formatWatchTime(s.minutes)}`,
    `✓ ${s.completed.toLocaleString("pt-BR")} ${s.completed === 1 ? "título concluído" : "títulos concluídos"}`,
    `▶ ${s.episodes.toLocaleString("pt-BR")} episódios`,
  ];
  if (s.activeDays !== null) {
    chipTexts.push(`📅 ${s.activeDays.toLocaleString("pt-BR")} ${s.activeDays === 1 ? "dia" : "dias"} de tela`);
  }
  if (s.bestStreak !== null && s.bestStreak > 1) {
    chipTexts.push(`🔥 maior sequência: ${s.bestStreak} dias`);
  }
  chips.textContent = chipTexts.join(" · ");
  box.appendChild(chips);

  // v29 item 129: as 3 escolhidas em destaque, sempre
  // visíveis no topo das conquistas.
  // Item 161: se uma em destaque deixou de ser conquistada
  // (ex.: duplicado juntado), a vaga libera e a escolha nova
  // é salva — nunca exibe como conquistada o que não é.
  let featuredIds = own ? getMyFeaturedMedalIds() : [];
  let featuredPrunedNote = "";
  if (own && featuredIds.length) {
    const pruned = pruneFeaturedMedals(featuredIds, result.medals);
    if (pruned.removed.length) {
      featuredIds = pruned.kept;
      const names = pruned.removed
        .map((id) => medalById(id)?.title || id).join(", ");
      featuredPrunedNote = `A medalha “${names}” saiu do destaque porque, `
        + "com a lista corrigida, ela ainda não foi conquistada. A vaga ficou livre. ✦";
      saveFeaturedMedalIds(featuredIds).catch(() => {});
    }
  }
  const featuredTitle = document.createElement("p");
  featuredTitle.className = "achievements__subtitle featured-medals__count";
  featuredTitle.textContent = `⭐ Medalhas em destaque (${featuredIds.length} de 3)`;
  box.appendChild(featuredTitle);
  box.appendChild(buildFeaturedMedalSlots(featuredIds, { own }));
  const featuredNote = document.createElement("p");
  featuredNote.className = "profile-box__note";
  featuredNote.textContent = featuredPrunedNote
    ? featuredPrunedNote
    : featuredMedalsPersisted()
    ? "São só essas 3 que as outras pessoas veem no seu perfil. Todas as suas medalhas, só você vê."
    : "São só essas 3 que as outras pessoas veem no seu perfil — todas as suas medalhas, só você vê. "
      + "Antes da atualização do banco (SQL v17), a escolha fica guardada só neste aparelho.";
  box.appendChild(featuredNote);

  // Medalhas recolhidas por padrão (v17, item 45) e, ao
  // expandir, em grade quadradinha (v29, item 130): menos
  // rolagem, tudo de uma vez na tela.
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "achievements__toggle";
  toggle.setAttribute("aria-expanded", String(achievementsPanelOpen));
  const toggleLabel = document.createElement("span");
  toggleLabel.textContent = result.earnedMedals.length
    ? `🏅 Todas as minhas medalhas (${result.earnedMedals.length} de ${result.medals.length})`
    : `🏅 Todas as minhas medalhas (0 de ${result.medals.length})`;
  const toggleHint = document.createElement("small");
  toggleHint.textContent = achievementsPanelOpen ? "esconder ▴" : "ver ▾";
  toggle.append(toggleLabel, toggleHint);
  const panel = document.createElement("div");
  panel.className = "achievements__medals";
  panel.hidden = !achievementsPanelOpen;
  toggle.addEventListener("click", () => {
    achievementsPanelOpen = !achievementsPanelOpen;
    panel.hidden = !achievementsPanelOpen;
    toggle.setAttribute("aria-expanded", String(achievementsPanelOpen));
    toggleHint.textContent = achievementsPanelOpen ? "esconder ▴" : "ver ▾";
  });
  box.append(toggle, panel);

  const earnedTitle = document.createElement("p");
  earnedTitle.className = "achievements__subtitle";
  earnedTitle.textContent = result.earnedMedals.length
    ? `Medalhas conquistadas (${result.earnedMedals.length} de ${result.medals.length}) — toque em “☆ Destaque” para exibir até 3 no perfil`
    : "Medalhas";
  panel.appendChild(earnedTitle);

  if (result.earnedMedals.length) {
    const grid = document.createElement("ul");
    grid.className = "medal-grid";
    result.earnedMedals.forEach((medal) => {
      const li = document.createElement("li");
      const active = featuredIds.includes(medal.id);
      li.className = `medal medal--earned${active ? " medal--featured" : ""}`;
      const medalIcon = document.createElement("span");
      medalIcon.className = "medal__icon";
      medalIcon.setAttribute("aria-hidden", "true");
      medalIcon.textContent = medal.icon;
      const medalTitle = document.createElement("span");
      medalTitle.className = "medal__title";
      medalTitle.textContent = medal.title;
      const medalDesc = document.createElement("span");
      medalDesc.className = "medal__desc";
      medalDesc.textContent = medal.desc;
      const pin = document.createElement("button");
      pin.type = "button";
      pin.className = `medal__pin${active ? " is-active" : ""}`;
      pin.dataset.featuredMedal = medal.id;
      pin.setAttribute("aria-pressed", String(active));
      pin.setAttribute("aria-label",
        `${active ? "Tirar" : "Colocar"} a medalha ${medal.title} ${active ? "do" : "em"} destaque no perfil`);
      pin.textContent = active ? "⭐ Em destaque" : "☆ Destaque";
      pin.addEventListener("click", () => toggleFeaturedMedal(medal, box));
      li.append(medalIcon, medalTitle, medalDesc, pin);
      grid.appendChild(li);
    });
    panel.appendChild(grid);
  } else {
    const note = document.createElement("p");
    note.className = "profile-box__note";
    note.textContent =
      "Nenhuma medalha ainda — conclua um título ou veja alguns episódios e a primeira aparece aqui. ✦";
    panel.appendChild(note);
  }

  if (result.nextMedals.length) {
    const nextTitle = document.createElement("p");
    nextTitle.className = "achievements__subtitle";
    nextTitle.textContent = "Próximas medalhas (quase lá!)";
    panel.appendChild(nextTitle);
    const list = document.createElement("ul");
    list.className = "medal-grid medal-grid--next";
    result.nextMedals.slice(0, 8).forEach((medal) => {
      const li = document.createElement("li");
      li.className = "medal medal--next";
      const medalIcon = document.createElement("span");
      medalIcon.className = "medal__icon";
      medalIcon.setAttribute("aria-hidden", "true");
      medalIcon.textContent = medal.icon;
      const medalTitle = document.createElement("span");
      medalTitle.className = "medal__title";
      medalTitle.textContent = medal.title;
      const medalDesc = document.createElement("span");
      medalDesc.className = "medal__desc";
      medalDesc.textContent = medal.desc;
      const progress = document.createElement("strong");
      progress.className = "medal__progress";
      progress.textContent = formatMedalCurrent(medal);
      li.append(medalIcon, medalTitle, medalDesc, progress);
      list.appendChild(li);
    });
    panel.appendChild(list);
  }

  const note = document.createElement("p");
  note.className = "profile-box__note";
  note.textContent =
    "O nível sobe com o tempo assistido estimado (episódios × duração média). "
    + "As medalhas contam títulos concluídos, horas, episódios, dias com tempo registrado, sequência de dias, notas dadas, filmes concluídos, tamanho da lista e anos de conta.";
  panel.appendChild(note);
  return box;
}

/* Conquistas no perfil dos outros (v29, itens 129/130):
   nível + SÓ as 3 medalhas escolhidas. Nenhum total, nenhuma
   contagem de medalhas, nenhuma lista completa — nem se o
   banco antigo ainda devolver os totais (eles são descartados
   em fetchAchievementsSummary). */
function buildPublicAchievementsBox(summary, profile) {
  const box = document.createElement("div");
  box.className = "profile-box achievements";
  const title = document.createElement("h3");
  title.className = "profile-box__title";
  title.textContent = "🏆 Conquistas";
  box.appendChild(title);
  const levelNumber = Number(summary?.levelNumber) || null;
  const level = levelNumber
    ? ACHIEVEMENT_LEVELS[Math.min(ACHIEVEMENT_LEVELS.length, Math.max(1, levelNumber)) - 1]
    : null;
  if (level) {
    const head = document.createElement("div");
    head.className = "achievements__head";
    const icon = document.createElement("span");
    icon.className = "achievements__level-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = level.icon;
    const levelName = document.createElement("p");
    levelName.className = "achievements__level";
    levelName.textContent = `Nível ${levelNumber} — ${level.name}`;
    head.append(icon, levelName);
    box.appendChild(head);
  }
  const featuredIds = normalizeFeaturedMedalIds(
    profile?.featured_medal_ids ?? summary?.featuredMedalIds);
  const featuredTitle = document.createElement("p");
  featuredTitle.className = "achievements__subtitle";
  featuredTitle.textContent = "⭐ Medalhas em destaque";
  box.appendChild(featuredTitle);
  box.appendChild(buildFeaturedMedalSlots(featuredIds));
  const note = document.createElement("p");
  note.className = "profile-box__note";
  note.textContent = featuredIds.length
    ? "Só as medalhas que esta pessoa escolheu exibir. Todas as medalhas dela, só ela vê. ✦"
    : "Esta pessoa ainda não escolheu medalhas para exibir. Todas as medalhas dela, só ela vê. ✦";
  box.appendChild(note);
  return box;
}

/* ---------- v28 itens 113/118: subir de nível e medalha ----------
   Na primeira vez neste aparelho, o nível/medalhas atuais
   viram a base em silêncio (nada de comemorar o passado).
   Depois, nível novo ganha chuva de estrelas + sininho, e
   medalha nova ganha aviso estilo conquista Steam + sininho.
   O sininho é gravado pela função notify_achievements do
   SQL v16 (só para si mesmo, sem duplicar); antes do SQL,
   a comemoração na tela funciona e o sininho espera. */
const ACHIEVEMENT_SEEN_KEY = "animstar.achievementsSeen.v1";
let achievementCheckTimer = null;
let achievementChecking = false;
let achievementCheckQueued = false;

function loadAchievementSeen() {
  try { return JSON.parse(localStorage.getItem(ACHIEVEMENT_SEEN_KEY) || "{}") || {}; }
  catch { return {}; }
}
function saveAchievementSeen(all) {
  try { localStorage.setItem(ACHIEVEMENT_SEEN_KEY, JSON.stringify(all)); }
  catch { /* sem localStorage: base só nesta visita */ }
}
function scheduleAchievementCheck(delay = 600) {
  if (!currentUser()) return;
  clearTimeout(achievementCheckTimer);
  achievementCheckTimer = setTimeout(() => {
    checkAchievements().catch(() => {});
  }, delay);
}
async function checkAchievements() {
  if (!currentUser() || !myItemsLoaded) return;
  if (achievementChecking) { achievementCheckQueued = true; return; }
  achievementChecking = true;
  try {
    const activities = await fetchActivities().catch(() => null);
    if (!currentUser()) return;
    // Sem atividades não dá p/ saber medalhas de dias seguidos:
    // não grava a base inicial agora (senão elas "chegariam"
    // depois como novas). Espera uma leitura completa.
    if (activities === null && !loadAchievementSeen()[currentUser().id]) return;
    const result = computeAchievements(achievementStatsFromItems(
      [...myItems.values()], activities || null,
      myProfile?.created_at || currentUser()?.created_at));
    const all = loadAchievementSeen();
    const userId = currentUser().id;
    const seen = all[userId];
    const earnedIds = result.earnedMedals.map((m) => m.id);
    if (!seen) {
      all[userId] = { level: result.level.number, medals: earnedIds };
      saveAchievementSeen(all);
      return;
    }
    const newLevel = result.level.number > (seen.level || 1)
      ? result.level : null;
    const seenMedals = new Set(seen.medals || []);
    const newMedals = result.earnedMedals.filter((m) => !seenMedals.has(m.id));
    all[userId] = {
      level: Math.max(seen.level || 1, result.level.number),
      medals: [...new Set([...(seen.medals || []), ...earnedIds])],
    };
    saveAchievementSeen(all);
    if (!newLevel && !newMedals.length) return;
    if (newLevel) celebrateLevelUp(newLevel);
    newMedals.forEach((medal) => queueMedalToast(medal));
    try {
      await restFetch("/rest/v1/rpc/notify_achievements", {
        method: "POST",
        body: {
          p_level_number: newLevel ? newLevel.number : null,
          p_level_name: newLevel ? newLevel.name : null,
          p_level_icon: newLevel ? newLevel.icon : null,
          p_medal_ids: newMedals.map((m) => m.id),
          p_medal_titles: newMedals.map((m) => m.title),
          p_medal_icons: newMedals.map((m) => m.icon),
        },
      });
      refreshNotifications().catch(() => {});
    } catch { /* pré-SQL v16: comemora na tela, sininho depois */ }
  } finally {
    achievementChecking = false;
    if (achievementCheckQueued) {
      achievementCheckQueued = false;
      scheduleAchievementCheck(400);
    }
  }
}
function celebrateLevelUp(level) {
  document.querySelector(".level-up-celebration")?.remove();
  const overlay = document.createElement("div");
  overlay.className = "level-up-celebration";
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "polite");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduced) {
    for (let i = 0; i < 42; i += 1) {
      const star = document.createElement("span");
      star.className = "level-up-star";
      star.textContent = i % 5 === 0 ? "★" : "✦";
      star.setAttribute("aria-hidden", "true");
      star.style.left = `${Math.random() * 100}%`;
      star.style.animationDelay = `${(Math.random() * 0.9).toFixed(2)}s`;
      star.style.fontSize = `${14 + Math.random() * 26}px`;
      overlay.appendChild(star);
    }
  }
  const card = document.createElement("div");
  card.className = "level-up-card";
  const icon = document.createElement("span");
  icon.className = "level-up-card__icon";
  icon.textContent = level.icon;
  icon.setAttribute("aria-hidden", "true");
  const title = document.createElement("strong");
  title.textContent = `Nível ${level.number} — ${level.name}!`;
  const note = document.createElement("span");
  note.textContent = "Você subiu de nível ✦";
  card.append(icon, title, note);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  setTimeout(() => overlay.remove(), 3800);
}
const medalToastQueue = [];
let medalToastShowing = false;
function queueMedalToast(medal) {
  medalToastQueue.push(medal);
  pumpMedalToastQueue();
}
function pumpMedalToastQueue() {
  if (medalToastShowing || !medalToastQueue.length) return;
  medalToastShowing = true;
  const medal = medalToastQueue.shift();
  const toast = document.createElement("button");
  toast.type = "button";
  toast.className = "achievement-toast";
  toast.setAttribute("aria-label",
    `Medalha conquistada: ${medal.title}. Abrir meu perfil.`);
  const icon = document.createElement("span");
  icon.className = "achievement-toast__icon";
  icon.textContent = medal.icon;
  icon.setAttribute("aria-hidden", "true");
  const texts = document.createElement("span");
  texts.className = "achievement-toast__texts";
  const eyebrow = document.createElement("small");
  eyebrow.textContent = "🏅 Medalha conquistada";
  const title = document.createElement("strong");
  title.textContent = medal.title;
  const desc = document.createElement("span");
  desc.textContent = medal.desc;
  texts.append(eyebrow, title, desc);
  toast.append(icon, texts);
  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    toast.classList.add("is-leaving");
    setTimeout(() => {
      toast.remove();
      medalToastShowing = false;
      pumpMedalToastQueue();
    }, 320);
  };
  toast.addEventListener("click", () => {
    dismiss();
    navigateTo({ name: "profile" });
  });
  document.body.appendChild(toast);
  setTimeout(dismiss, 5600);
}

/* ---------- Emoji do nível ao lado do nome (v17, item 46) ----------
   O nível vem do tempo assistido estimado. Para outra pessoa,
   usamos o resumo público das conquistas (SQL v17): só o
   número do nível, nunca totais nem títulos. Sem resumo,
   nenhum emoji é inventado:
   o espaço ao lado do nome simplesmente fica vazio. */
const levelSummaryCache = new Map(); // userId -> {icon,name,progress,nextName} | null
const levelSummaryPending = new Map(); // userId -> Promise

function levelInfoFromMinutes(minutes) {
  const result = computeAchievements({ minutes: Number(minutes) || 0 });
  return {
    icon: result.level.icon,
    name: result.level.name,
    number: result.level.number,
    progress: result.progress,
    nextName: result.nextLevel?.name || null,
    hoursToNext: result.hoursToNext,
  };
}

function levelInfoFromNumber(levelNumber) {
  const number = Math.min(ACHIEVEMENT_LEVELS.length,
    Math.max(1, Number(levelNumber) || 1));
  const level = ACHIEVEMENT_LEVELS[number - 1];
  const next = ACHIEVEMENT_LEVELS[number] || null;
  return {
    icon: level.icon, name: level.name, number,
    progress: null, nextName: next?.name || null, hoursToNext: null,
  };
}

function myLevelInfo() {
  // O nível é enfeite: se algo falhar aqui, o chip do topo e a
  // navegação continuam funcionando, só sem emoji/barrinha.
  try {
    if (!currentUser()) return null;
    if (myItemsLoaded) {
      const minutes = [...myItems.values()].reduce(
        (sum, item) => sum + (itemWatchMinutes(item) || 0), 0);
      return levelInfoFromMinutes(minutes);
    }
    return levelSummaryCache.get(currentUser().id) || null;
  } catch {
    return null;
  }
}

function createLevelEmoji(userId, knownInfo = null) {
  const span = document.createElement("span");
  span.className = "level-emoji";
  if (knownInfo) {
    span.textContent = knownInfo.icon;
    span.title = `Nível ${knownInfo.number} — ${knownInfo.name}`;
    span.setAttribute("aria-label", `nível ${knownInfo.name}`);
  } else if (userId) {
    span.dataset.levelFor = userId;
    const cached = levelSummaryCache.get(userId);
    if (cached) {
      span.textContent = cached.icon;
      span.title = `Nível ${cached.number} — ${cached.name}`;
      span.setAttribute("aria-label", `nível ${cached.name}`);
    }
  }
  return span;
}

function fillLevelEmojiPlaceholders() {
  document.querySelectorAll("[data-level-for]").forEach((span) => {
    const info = levelSummaryCache.get(span.dataset.levelFor);
    if (!info) return;
    span.textContent = info.icon;
    span.title = `Nível ${info.number} — ${info.name}`;
    span.setAttribute("aria-label", `nível ${info.name}`);
    delete span.dataset.levelFor;
  });
}

/* Busca o nível de várias pessoas de uma vez (SQL v9). Antes
   dele, cai para a função individual do SQL v7; se nenhuma
   existir, fica sem emoji — sem inventar dado de ninguém. */
async function ensureLevelInfos(userIds) {
  const wanted = [...new Set((userIds || []).filter(Boolean))]
    .filter((id) => !levelSummaryCache.has(id) && !levelSummaryPending.has(id));
  if (!wanted.length) { fillLevelEmojiPlaceholders(); return; }
  const job = (async () => {
   try {
    let summaries = null;
    try {
      const path = "/rest/v1/rpc/profile_achievements_summaries";
      const options = { method: "POST", body: { target_user_ids: wanted } };
      const data = currentUser()
        ? await restFetch(path, options)
        : await supabaseFetch(path, options);
      if (data && typeof data === "object" && !Array.isArray(data)) {
        summaries = data;
      }
    } catch { /* SQL v9 ainda não rodou: tenta o caminho do v7 */ }
    if (!summaries) {
      summaries = {};
      await Promise.all(wanted.map(async (id) => {
        const summary = await fetchAchievementsSummary(id).catch(() => null);
        if (summary) summaries[id] = summary;
      }));
    }
    wanted.forEach((id) => {
      const row = summaries[id];
      // SQL v17: só o número do nível. Banco antigo: minutos
      // (usados só para o nível e descartados em seguida).
      levelSummaryCache.set(id, row
        ? (row.level_number ?? row.levelNumber
          ? levelInfoFromNumber(row.level_number ?? row.levelNumber)
          : levelInfoFromMinutes(row.minutes))
        : null);
    });
    fillLevelEmojiPlaceholders();
   } catch {
    // Resumo indisponível: fica sem emoji, sem travar nada e
    // sem tentar de novo em loop (cache guarda o "não sei").
    wanted.forEach((id) => {
      if (!levelSummaryCache.has(id)) levelSummaryCache.set(id, null);
    });
   } finally {
    wanted.forEach((id) => levelSummaryPending.delete(id));
   }
  })();
  wanted.forEach((id) => levelSummaryPending.set(id, job));
  return job;
}

/* ---------- Ações de amizade ---------- */

async function performFriendAction(action, profile, button) {
  if (!currentUser() || !profile) return;
  const me = currentUser().id;
  const rel = relationshipState(profile.id);
  if ((action === "unfollow" || action === "unfriend")
      && !window.confirm(rel.isFriend
        ? `Deixar de seguir ${personDisplayName(profile)}? Vocês deixam de ser amigos e a lista "só amigos" fecha para essa pessoa.`
        : `Deixar de seguir ${personDisplayName(profile)}?`)) return;
  if (button) button.disabled = true;
  try {
    if (["follow", "accept", "send"].includes(action)) {
      if (followsAvailable === false) {
        // Pré-SQL v11/v14: caminho antigo de pedido de amizade.
        await restFetch("/rest/v1/friendships", {
          method: "POST",
          body: { requester_id: me, addressee_id: profile.id, status: "pending" },
          prefer: "return=representation",
        });
        showToast(`✦ Pedido enviado para @${profile.username}!`);
      } else {
        await restFetch("/rest/v1/follows", {
          method: "POST",
          body: { follower_id: me, following_id: profile.id },
          prefer: "return=representation",
        }).catch((error) => {
          if (!(error.status === 409 || String(error.code) === "23505")) throw error;
        });
        // Pedido antigo pendente vira amizade ao seguir de volta.
        if (rel.legacyRow?.status === "pending"
            && rel.legacyRow.addressee_id === me) {
          await restFetch(`/rest/v1/friendships?id=eq.${rel.legacyRow.id}`, {
            method: "PATCH", body: { status: "accepted" },
            prefer: "return=representation",
          }).catch(() => {});
        }
        showToast(rel.followsMe
          ? `✦ Agora você e @${profile.username} são amigos!`
          : `✦ Agora você segue @${profile.username}. Se seguir de volta, viram amigos!`);
      }
    } else if (["unfollow", "unfriend", "cancel"].includes(action)) {
      await restFetch(
        `/rest/v1/follows?follower_id=eq.${me}&following_id=eq.${profile.id}`,
        { method: "DELETE" }).catch(() => {});
      if (rel.legacyRow) {
        await restFetch(`/rest/v1/friendships?id=eq.${rel.legacyRow.id}`,
          { method: "DELETE" }).catch(() => {});
      }
      showToast(rel.isFriend ? "Você deixou de seguir; amizade desfeita." : "Você deixou de seguir.");
    } else if (action === "decline") {
      // Recusar tira o seguidor de verdade (follow + pedido antigo).
      try {
        await restFetch("/rest/v1/rpc/decline_follower", {
          method: "POST", body: { target_user_id: profile.id },
        });
      } catch (error) {
        if (rel.legacyRow) {
          await restFetch(`/rest/v1/friendships?id=eq.${rel.legacyRow.id}`, { method: "DELETE" });
        } else throw error;
      }
      showToast("Seguidor recusado.");
    }
    await loadFriendships(true);
    mySocialCounts = null;
    refreshFriendshipUI();
    if (currentView === "publicProfile" && publicProfileData?.profile?.id === profile.id) {
      showPublicProfileView(profile.username, { scroll: false });
    }
  } catch (error) {
    console.error("ANIMSTAR: falha na ação social", error);
    if (button) button.disabled = false;
    if (/bloque/i.test(error.message || "")) {
      showToast("Não dá para seguir essa pessoa agora. ✦");
    } else if (/limite/i.test(error.message || "")) {
      showToast("Você seguiu muita gente hoje. Espere até amanhã. ✦");
    } else if (isMissingTableError(error)) {
      showToast("Quase lá: falta rodar a atualização do banco (SQL v14).");
    } else {
      showToast("Não consegui fazer isso agora. Verifique sua internet e tente de novo.");
    }
  }
}

function buildFriendshipActions(profile) {
  const wrap = document.createElement("div");
  wrap.className = "person-row__actions";
  const me = currentUser()?.id;
  if (!me) {
    const login = document.createElement("button");
    login.type = "button";
    login.className = "btn btn--cyan btn--small";
    login.textContent = "Entrar para seguir";
    login.addEventListener("click", () => {
      pendingOpenFriends = true;
      openAuthModal("login", "Entre ou crie sua conta grátis para seguir pessoas.");
    });
    wrap.appendChild(login);
    return wrap;
  }
  if (blockedByMe.has(profile.id)) {
    const label = document.createElement("span");
    label.className = "person-row__state";
    label.textContent = "🚫 bloqueado por você";
    const undo = document.createElement("button");
    undo.type = "button";
    undo.className = "btn btn--ghost btn--small";
    undo.textContent = "Desbloquear";
    undo.addEventListener("click", () => toggleBlock(profile, undo));
    wrap.append(label, undo);
    return wrap;
  }
  const rel = relationshipState(profile.id);
  const addButton = (label, action, className = "btn btn--cyan btn--small") => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    button.addEventListener("click", () => performFriendAction(action, profile, button));
    wrap.appendChild(button);
    return button;
  };
  const addLabel = (text, cls = "person-row__state") => {
    const label = document.createElement("span");
    label.className = cls;
    label.textContent = text;
    wrap.appendChild(label);
  };
  if (rel.state === "self") addLabel("é você ✦");
  else if (rel.state === "friends") {
    addLabel("✓ Amigos", "person-row__state person-row__state--friends");
    addButton("Deixar de seguir", "unfollow", "btn btn--ghost btn--small");
  } else if (rel.state === "pending_sent") {
    addLabel("Solicitado");
    addButton("Cancelar", "cancel", "btn btn--ghost btn--small");
  } else if (rel.state === "pending_received") {
    addLabel("Segue você");
    addButton("Seguir de volta", "follow", "btn btn--cyan btn--small");
    if (rel.legacyRow?.status === "pending") {
      addButton("Recusar", "decline", "btn btn--ghost btn--small");
    }
  } else {
    addButton("+ Seguir", "follow");
  }
  return wrap;
}

function createPersonRow(profile, { showOnline = false } = {}) {
  const li = document.createElement("li");
  li.className = "person-row";
  const main = document.createElement("button");
  main.type = "button";
  main.className = "person-row__main";
  main.setAttribute("aria-label",
    `Ver perfil de ${personDisplayName(profile)} (@${profile.username})`);
  main.appendChild(createAvatarFor(profile, personDisplayName(profile), "avatar--small"));
  const texts = document.createElement("span");
  texts.className = "person-row__texts";
  const name = document.createElement("span");
  name.className = "person-row__name";
  name.textContent = personDisplayName(profile);
  name.appendChild(createLevelEmoji(profile.id));
  ensureLevelInfos([profile.id]).catch(() => {});
  const username = document.createElement("span");
  username.className = "person-row__username";
  username.textContent = `@${profile.username}`;
  texts.append(name, username);
  if (showOnline) {
    const online = onlineUserIds(presenceState).has(profile.id);
    const status = document.createElement("span");
    status.className = `person-row__online${online ? " is-online" : ""}`;
    status.textContent = online ? "● online agora" : "○ offline";
    texts.appendChild(status);
  }
  main.appendChild(texts);
  main.addEventListener("click", () => openPublicProfile(profile.username));
  li.append(main, buildFriendshipActions(profile));
  return li;
}

function refreshFriendshipUI() {
  if (currentView === "friends") updateFriendsSections();
  if (currentView === "publicProfile" && publicProfileData?.profile) {
    const actions = document.getElementById("pp-actions");
    if (actions) {
      actions.replaceChildren(
        ...buildPublicProfileActions(
          publicProfileData.profile,
          publicProfileData.followState,
          publicProfileData.socialCounts));
    }
    // Aceitar/desfazer amizade muda seguindo/seguidores dos
    // dois lados: busca os contadores fresquinhos.
    const profileId = publicProfileData.profile.id;
    fetchSocialCounts(profileId).then((counts) => {
      if (!counts || currentView !== "publicProfile"
          || publicProfileData?.profile?.id !== profileId) return;
      publicProfileData.socialCounts = counts;
      const socialBox = document.getElementById("pp-social");
      if (socialBox) {
        socialBox.replaceChildren(buildSocialCounters(counts, publicProfileData.profile));
      }
      const box = document.getElementById("pp-actions");
      if (box) {
        box.replaceChildren(...buildPublicProfileActions(
          publicProfileData.profile,
          publicProfileData.followState, counts));
      }
    }).catch(() => {});
  }
}

/* Ações do perfil público: Seguir (só para quem não é amigo,
   quando amizade já conta como seguir) + ações de amizade.
   Amigo vê "✓ Amigos · seguindo" e Desfazer — sem botão
   Seguir confuso. Se um dia desfizer a amizade e existir um
   seguir manual anterior, o botão volta como "✓ Seguindo". */
function buildPublicProfileActions(profile, followState, socialCounts) {
  const nodes = [];
  const rel = relationshipState(profile.id);
  if (rel.state === "self") {
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "btn btn--cyan btn--small";
    edit.textContent = "Editar meu perfil";
    edit.addEventListener("click", () => navigateTo({ name: "profile" }));
    const label = document.createElement("span");
    label.className = "person-row__state";
    label.textContent = "é você ✦ (assim os outros te veem)";
    nodes.push(label, edit);
    return nodes;
  }
  nodes.push(...buildFriendshipActions(profile).childNodes);
  if (currentUser() && !blockedByMe.has(profile.id)) {
    const block = document.createElement("button");
    block.type = "button";
    block.className = "btn btn--ghost btn--small";
    block.textContent = "🚫 Bloquear";
    block.addEventListener("click", () => toggleBlock(profile, block));
    nodes.push(block);
  }
  return nodes;
}

/* ---------- Tela Amigos ---------- */

function friendsNotice() {
  const box = document.getElementById("amigos-aviso");
  if (!box) return;
  if (friendshipsAvailable === false) {
    box.textContent =
      "✦ Quase lá! Falta rodar a atualização do banco (supabase-schema-v14.sql) no Supabase para o seguir/amizade unificado, notificações e bloqueio ligarem por completo.";
    box.hidden = false;
  } else {
    box.hidden = true;
    box.textContent = "";
  }
}

function friendsSection(boxId, titleText, profiles, emptyText, { showOnline = false } = {}) {
  const box = document.getElementById(boxId);
  if (!box) return;
  box.replaceChildren();
  const title = document.createElement("h3");
  title.className = "friends-subtitle";
  title.textContent = titleText;
  box.appendChild(title);
  if (!profiles.length) {
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent = emptyText;
    box.appendChild(note);
    return;
  }
  const list = document.createElement("ul");
  list.className = "person-list";
  profiles.forEach((profile) =>
    list.appendChild(createPersonRow(profile, { showOnline })));
  box.appendChild(list);
}

function updateFriendsSections() {
  friendsNotice();
  const me = currentUser()?.id;
  if (!me) return;
  const ids = new Set([
    ...myFollows.map((r) => r.follower_id === me ? r.following_id : r.follower_id),
    ...friendships.map((r) => r.requester_id === me ? r.addressee_id : r.requester_id),
  ]);
  const people = [...ids].map((id) => friendProfiles.get(id)).filter(Boolean)
    .filter((profile) => !blockedByMe.has(profile.id));
  const online = onlineUserIds(presenceState);
  const byName = (a, b) => (online.has(b.id) - online.has(a.id))
    || personDisplayName(a).localeCompare(personDisplayName(b), "pt-BR");
  const friends = people.filter((pr) => relationshipState(pr.id).isFriend).sort(byName);
  const followsMe = people.filter((pr) => relationshipState(pr.id).state === "pending_received").sort(byName);
  const iFollow = people.filter((pr) => relationshipState(pr.id).state === "pending_sent").sort(byName);
  const onlineCount = friends.filter((pr) => online.has(pr.id)).length;
  friendsSection("amigos-pedidos",
    `📩 Segue você${followsMe.length ? ` (${followsMe.length})` : ""}`,
    followsMe,
    "Ninguém esperando. Quando alguém te seguir, aparece aqui — siga de volta para virarem amigos.");
  friendsSection("amigos-lista",
    `⭐ Amigos${friends.length ? ` (${friends.length})` : ""}`
      + (onlineCount ? ` · ${onlineCount} online agora` : ""),
    friends,
    "Você ainda não tem amigos aqui. Busque pelo nome ou @ ali em cima e siga a pessoa; se ela seguir de volta, viram amigos! ✦",
    { showOnline: true });
  friendsSection("amigos-enviados",
    `✉️ Você segue${iFollow.length ? ` (${iFollow.length})` : ""}`,
    iFollow,
    "Nenhuma solicitação esperando. Quem você seguir e ainda não seguiu de volta aparece aqui.");
  const blocked = [...blockedByMe].map((id) => friendProfiles.get(id)).filter(Boolean);
  friendsSection("amigos-bloqueados",
    `🚫 Bloqueados${blocked.length ? ` (${blocked.length})` : ""}`,
    blocked,
    "Você não bloqueou ninguém.");
  if (friendsSearchResults) renderFriendsSearchResults();
}

function renderFriendsSearchResults() {
  const box = document.getElementById("amigos-resultados");
  if (!box) return;
  box.replaceChildren();
  if (!friendsSearchResults) return;
  const title = document.createElement("h3");
  title.className = "friends-subtitle";
  title.textContent = "🔎 Resultado da busca";
  box.appendChild(title);
  if (!friendsSearchResults.length) {
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent =
      "Ninguém encontrado com esse @ ou nome. Confira a escrita — o @ é o nome de usuário da pessoa no ANIMSTAR.";
    box.appendChild(note);
    return;
  }
  const list = document.createElement("ul");
  list.className = "person-list";
  friendsSearchResults.forEach((profile) =>
    list.appendChild(createPersonRow(profile, { showOnline: true })));
  box.appendChild(list);
}

async function searchPeople(term) {
  const clean = term.replace(/[%*(),\\"]/g, " ").trim();
  if (clean.length < 2) return [];
  try {
    const rows = await publicRestFetch("/rest/v1/rpc/search_people", {
      method: "POST", body: { search_term: clean },
    });
    if (Array.isArray(rows)) {
      rows.forEach((row) => friendProfiles.set(row.id, row));
      return rows.filter((row) => !blockedByMe.has(row.id));
    }
  } catch { /* pré-SQL v14: busca antiga abaixo */ }
  const encoded = encodeURIComponent(clean);
  const rows = await fetchProfilesQuery(
    `or=(username.ilike.*${encoded}*,display_name.ilike.*${encoded}*)`
    + "&order=username.asc&limit=20"
  );
  (rows || []).forEach((row) => friendProfiles.set(row.id, row));
  return (rows || []).filter((row) => !blockedByMe.has(row.id));
}

async function showFriendsView({ scroll = true } = {}) {
  hideAllViews();
  currentView = "friends";
  detailState = null;
  const section = document.getElementById("amigos");
  section.hidden = false;
  updateHelpButton();
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
  const invite = document.getElementById("amigos-convite");
  const app = document.getElementById("amigos-app");
  if (!currentUser()) {
    invite.hidden = false;
    app.hidden = true;
    return;
  }
  invite.hidden = true;
  app.hidden = false;
  const token = ++friendsToken;
  updateFriendsSections();
  await loadFriendships().catch(() => {});
  if (token !== friendsToken || currentView !== "friends") return;
  updateFriendsSections();
}

function setupFriends() {
  document.getElementById("amigos-voltar")
    .addEventListener("click", () => goBackOrHome());
  document.getElementById("amigos-entrar").addEventListener("click", () => {
    pendingOpenFriends = true;
    openAuthModal("login", "Entre ou crie sua conta grátis para ver seus amigos.");
  });
  document.getElementById("amigos-busca-form")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = document.getElementById("amigos-busca-input");
      const term = input.value.trim().replace(/^@/, "");
      if (term.length < 2) {
        showToast("Digite pelo menos 2 letras do @ ou do nome. ✦");
        return;
      }
      const box = document.getElementById("amigos-resultados");
      box.replaceChildren();
      const loading = document.createElement("p");
      loading.className = "comments__note";
      loading.textContent = "Buscando pessoas…";
      box.appendChild(loading);
      try {
        friendsSearchResults = await searchPeople(term);
        renderFriendsSearchResults();
      } catch (error) {
        console.error("ANIMSTAR: falha ao buscar pessoas", error);
        box.replaceChildren();
        const note = document.createElement("p");
        note.className = "comments__note";
        note.textContent = "Não consegui buscar agora. Verifique sua internet e tente de novo.";
        box.appendChild(note);
      }
    });
  document.getElementById("perfil-publico-voltar")
    .addEventListener("click", () => goBackOrHome());
}

/* Presença mudou: atualiza os "online agora" sem recarregar. */
function refreshOnlineIndicators() {
  if (currentView === "friends" && currentUser()) updateFriendsSections();
  if (currentView === "publicProfile" && publicProfileData?.profile) {
    const el = document.getElementById("pp-online");
    if (el) {
      const online = onlineUserIds(presenceState).has(publicProfileData.profile.id);
      el.textContent = online ? "● online agora" : "○ offline";
      el.className = `person-row__online${online ? " is-online" : ""}`;
    }
  }
}

/* ---------- Perfil público (#/perfil/@username) ---------- */

/* Resumo público das conquistas (v29): só o nível e as 3
   medalhas em destaque da pessoa — nunca os totais. */
async function fetchAchievementsSummary(userId) {
  try {
    const path = "/rest/v1/rpc/profile_achievements_summary";
    const options = { method: "POST", body: { target_user_id: userId } };
    const data = currentUser()
      ? await restFetch(path, options)
      : await supabaseFetch(path, options);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row !== "object") return null;
    // v29 itens 129/130: para outra pessoa, só nível + as 3
    // medalhas escolhidas. Se o banco ainda for o antigo e
    // devolver os totais (concluídos, horas, episódios…),
    // eles são DESCARTADOS aqui — a tela nunca mostra a
    // lista completa de medalhas de ninguém. A garantia no
    // banco vem com o SQL v17.
    const levelNumber = row.level_number ?? row.levelNumber
      ?? (row.minutes !== undefined && row.minutes !== null
        ? levelInfoFromMinutes(row.minutes).number
        : null);
    return {
      levelNumber: levelNumber ? Number(levelNumber) : null,
      featuredMedalIds: normalizeFeaturedMedalIds(
        row.featured_medal_ids ?? row.featuredMedalIds),
    };
  } catch {
    return null;
  }
}

function buildPublicListSection(profile, items, visible) {
  const box = document.createElement("div");
  box.className = "profile-box";
  const title = document.createElement("h3");
  title.className = "profile-box__title";
  title.textContent = `★ Lista de ${personDisplayName(profile)}`;
  box.appendChild(title);
  if (!visible) {
    const note = document.createElement("p");
    note.className = "profile-box__note";
    const mode = normalizeListVisibility(profile.list_visibility);
    note.textContent = mode === "private"
      ? "🔒 Esta lista é privada: só a própria pessoa vê os títulos dela. O nível e as medalhas continuam aqui em cima. ✦"
      : "🔒 Esta lista é só para amigos. Envie um pedido de amizade — quando a pessoa aceitar, os títulos aparecem aqui.";
    box.appendChild(note);
    return box;
  }
  if (!items.length) {
    const note = document.createElement("p");
    note.className = "profile-box__note";
    note.textContent = friendshipsAvailable === false
      && profile.id !== currentUser()?.id
      ? "A lista dos outros liga junto com a atualização do banco (SQL v7). Volte depois dela! ✦"
      : "A lista ainda está vazia por aqui.";
    box.appendChild(note);
    return box;
  }
  const counts = Object.keys(STATUS_LABELS).map((status) =>
    `${STATUS_LABELS[status]}: ${items.filter((i) => i.status === status && !(status === "dropped" && i.media_type === "movie")).length}`);
  const summary = document.createElement("p");
  summary.className = "profile-box__note";
  summary.textContent =
    `${items.length} ${items.length === 1 ? "título" : "títulos"} · ${counts.join(" · ")}`;
  box.appendChild(summary);

  const recent = [...items]
    .filter((item) => episodesWatched(item) > 0 || item.status === "completed")
    .sort((a, b) => String(b.finished_at || b.updated_at || "")
      .localeCompare(String(a.finished_at || a.updated_at || "")))
    .slice(0, 5);
  if (recent.length) {
    const recentTitle = document.createElement("p");
    recentTitle.className = "achievements__subtitle";
    recentTitle.textContent = "🕐 Assistidos recentemente";
    box.appendChild(recentTitle);
    const row = document.createElement("div");
    row.className = "recent-row";
    recent.forEach((item) => {
      const mediaType = MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime;
      const snapshot = snapshotFromListItem(item);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "recent-card";
      button.setAttribute("aria-label",
        `Ver detalhes de ${item.title_snapshot} (${mediaType.singular})`);
      const poster = createPosterWrap({
        title: item.title_snapshot,
        candidates: snapshot.posterCandidates,
        ageRating: snapshot.ageRating,
        refreshCandidates: posterRefreshFor(snapshot, mediaType),
      });
      const name = document.createElement("span");
      name.className = "recent-card__title";
      name.textContent = item.title_snapshot;
      const type = document.createElement("span");
      type.className = "recent-card__type";
      type.textContent = mediaType.singular;
      button.append(poster, name, type);
      button.addEventListener("click", () => openDetail(snapshot, mediaType));
      row.appendChild(button);
    });
    box.appendChild(row);
  }

  // Item 92: minimizado por padrão (celular/app instalado),
  // expande ao tocar — sem estourar a largura da tela.
  const listToggle = document.createElement("button");
  listToggle.type = "button";
  listToggle.className = "achievements__subtitle public-list-toggle";
  listToggle.setAttribute("aria-expanded", "false");
  listToggle.textContent = `Todos os títulos (${items.length}) ▾`;
  box.appendChild(listToggle);
  const list = document.createElement("ul");
  list.className = "public-list";
  list.hidden = true;
  listToggle.addEventListener("click", () => {
    list.hidden = !list.hidden;
    listToggle.setAttribute("aria-expanded", String(!list.hidden));
    listToggle.textContent = `Todos os títulos (${items.length}) ${list.hidden ? "▾" : "▴"}`;
  });
  // 3.6 item 163: mesma ordem A–Z da Minha lista.
  sortListItemsAlphabetical(items, (item) => item.title_snapshot, (item) => knownSortHintForItem(item))
    .slice(0, 50).forEach((item) => {
    const mediaType = MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime;
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "public-list__item";
    const name = document.createElement("span");
    name.className = "public-list__title";
    name.textContent = item.title_snapshot;
    const meta = document.createElement("span");
    meta.className = "public-list__meta";
    meta.textContent =
      `${mediaType.singular} · ${STATUS_LABELS[item.status] || item.status}`
      + (item.media_type !== "movie" && episodesWatched(item)
        ? ` · ${progressText(item).toLowerCase()}` : "")
      + (Number(item.rating) > 0
        ? ` · ★ ${Number(item.rating).toLocaleString("pt-BR")}` : "");
    button.append(name, meta);
    button.addEventListener("click", () =>
      openDetail(snapshotFromListItem(item), mediaType));
    li.appendChild(button);
    list.appendChild(li);
  });
  box.appendChild(list);
  if (items.length > 50) {
    const more = document.createElement("p");
    more.className = "profile-box__note";
    more.textContent = `…e mais ${items.length - 50} títulos na lista.`;
    more.hidden = true;
    listToggle.addEventListener("click", () => { more.hidden = list.hidden; });
    box.appendChild(more);
  }
  return box;
}

async function showPublicProfileView(username, { scroll = true } = {}) {
  hideAllViews();
  currentView = "publicProfile";
  detailState = null;
  const section = document.getElementById("perfil-publico");
  section.hidden = false;
  updateHelpButton();
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
  const content = document.getElementById("perfil-publico-conteudo");
  const token = ++publicProfileToken;
  const stillHere = () =>
    token === publicProfileToken && currentView === "publicProfile";
  content.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "comments__note";
  loading.textContent = "Carregando perfil…";
  content.appendChild(loading);

  let profile = null;
  try {
    const rows = await fetchProfilesQuery(
      `username=eq.${encodeURIComponent(String(username).toLowerCase())}&limit=1`
    );
    profile = rows?.[0] || null;
  } catch (error) {
    console.error("ANIMSTAR: falha ao abrir perfil público", error);
  }
  if (!stillHere()) return;
  if (!profile) {
    content.replaceChildren();
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent =
      `Não encontrei ninguém com o @${username}. Confira a escrita ou busque a pessoa na tela Amigos.`;
    const goFriends = document.createElement("button");
    goFriends.type = "button";
    goFriends.className = "btn btn--cyan btn--small";
    goFriends.textContent = "Ir para Amigos";
    goFriends.addEventListener("click", openFriends);
    content.append(note, goFriends);
    return;
  }
  friendProfiles.set(profile.id, profile);
  if (currentUser()) await loadFriendships().catch(() => {});
  if (!stillHere()) return;

  const me = currentUser()?.id;
  const rel = relationshipState(profile.id);
  const visible = !blockedByMe.has(profile.id) && canViewList({
    viewerId: me,
    ownerId: profile.id,
    visibility: profile.list_visibility,
    isFriend: rel.isFriend,
  });

  const [summary, favorites, socialCounts, followState, items] = await Promise.all([
    fetchAchievementsSummary(profile.id),
    fetchFavorites(profile.id),
    fetchSocialCounts(profile.id),
    fetchFollowState(profile.id),
    visible
      ? publicRestFetch(
          `/rest/v1/user_list_items?select=*&user_id=eq.${profile.id}`
          + "&order=updated_at.desc&limit=200"
        ).catch(() => [])
      : Promise.resolve([]),
  ]);
  if (!stillHere()) return;
  publicProfileData = { profile, items: items || [], summary, followState, socialCounts };

  content.replaceChildren();
  const card = document.createElement("div");
  card.className = "profile-card";
  const banner = document.createElement("div");
  banner.className = "profile-banner";
  banner.setAttribute("aria-hidden", "true");
  paintProfileBanner(banner, profile.banner_url);
  card.appendChild(banner);
  const head = document.createElement("div");
  head.className = "profile-head";
  const avatarBox = document.createElement("div");
  avatarBox.className = "profile-avatar";
  avatarBox.setAttribute("aria-hidden", "true");
  if (profile.avatar_url) {
    const img = document.createElement("img");
    img.src = profile.avatar_url;
    img.alt = "";
    img.addEventListener("error", () => {
      avatarBox.textContent = personDisplayName(profile).charAt(0).toUpperCase();
    }, { once: true });
    avatarBox.appendChild(img);
  } else {
    avatarBox.textContent = personDisplayName(profile).charAt(0).toUpperCase() || "✦";
  }
  const info = document.createElement("div");
  info.className = "profile-head__info";
  const name = document.createElement("p");
  name.className = "profile-head__name";
  name.textContent = personDisplayName(profile);
  if (summary?.levelNumber) {
    const info = levelInfoFromNumber(summary.levelNumber);
    levelSummaryCache.set(profile.id, info);
    name.appendChild(createLevelEmoji(profile.id, info));
  } else {
    name.appendChild(createLevelEmoji(profile.id));
    ensureLevelInfos([profile.id]).catch(() => {});
  }
  const seal = accountAnniversarySeal(profile.created_at);
  if (seal) name.appendChild(seal);
  const usernameEl = document.createElement("p");
  usernameEl.className = "profile-head__username";
  usernameEl.textContent = `@${profile.username}`;
  const onlineEl = document.createElement("p");
  onlineEl.id = "pp-online";
  const online = onlineUserIds(presenceState).has(profile.id);
  onlineEl.className = `person-row__online${online ? " is-online" : ""}`;
  onlineEl.textContent = online ? "● online agora" : "○ offline";
  info.append(name, usernameEl, onlineEl);
  const bioText = String(profile.bio || "").trim();
  const member = memberSinceLabelFor(profile);
  if (member) {
    const memberEl = document.createElement("p");
    memberEl.className = "profile-head__member";
    memberEl.textContent = member;
    info.appendChild(memberEl);
  }
  head.append(avatarBox, info);
  card.appendChild(head);

  const actions = document.createElement("div");
  actions.className = "person-row__actions pp-actions";
  actions.id = "pp-actions";
  actions.append(...buildPublicProfileActions(profile, followState, socialCounts));
  card.appendChild(actions);
  if (socialCounts) {
    const socialBox = document.createElement("div");
    socialBox.id = "pp-social";
    socialBox.appendChild(buildSocialCounters(socialCounts, profile));
    card.appendChild(socialBox);
  }
  // v29 itens 124/125: bio em caixinha de destaque entre os
  // contadores e os Favoritos, igual ao perfil próprio.
  const bioCard = buildBioCard(bioText);
  if (bioCard) card.appendChild(bioCard);

  if (favorites?.length && !blockedByMe.has(profile.id)) {
    card.appendChild(buildFavoritesBox(favorites));
  }

  // v29 itens 129/130: nível + só as 3 medalhas escolhidas.
  card.appendChild(buildPublicAchievementsBox(summary, profile));

  if (visible && items?.length) {
    card.appendChild(buildTopGenresBox(normalizedItemsOf(items), { limit: 3 }));
  }
  if (!stillHere()) return;
  card.appendChild(await buildMutualFriendsBox(profile));
  if (!stillHere()) return;
  // 3.3 item 147: compatibilidade de gosto (só com lista
  // visível para quem está olhando — privacidade igual à
  // comparação de estatísticas).
  const compatBox = await buildCompatibilityBox(profile, items || [], visible);
  if (compatBox) card.appendChild(compatBox);
  card.appendChild(buildCompareBox(profile, items || [], visible));
  if (isAdmin() && profile.id !== currentUser()?.id) {
    card.appendChild(buildAdminModerationBox(profile));
  }
  card.appendChild(buildPublicListSection(profile, items || [], visible));
  content.appendChild(card);
}



/* ---------- v26: amigos em comum e comparar ---------- */
function normalizedItemsOf(items) {
  return (items || []).map((item) => ({
    item, mediaType: item.media_type, title: item.title_snapshot,
    status: item.status, rating: item.rating,
    watched: episodesWatched(item), genres: itemGenres(item),
    lastAt: item.finished_at || item.updated_at || null,
  }));
}
function mutualFriendIds() {
  const me = currentUser()?.id;
  if (!me) return new Set();
  const iFollow = new Set(myFollows.filter((r) => r.follower_id === me).map((r) => r.following_id));
  return new Set(myFollows.filter((r) => r.following_id === me && iFollow.has(r.follower_id)).map((r) => r.follower_id));
}
async function buildMutualFriendsBox(profile) {
  const box = document.createElement("div");
  box.className = "profile-box"; box.id = "pp-mutual";
  const title = document.createElement("h3");
  title.className = "profile-box__title"; title.textContent = "👥 Amigos em comum";
  box.appendChild(title);
  const note = document.createElement("p");
  note.className = "profile-box__note"; note.textContent = "Procurando…";
  box.appendChild(note);
  if (!currentUser() || profile.id === currentUser().id) { box.hidden = true; return box; }
  try {
    const rows = await publicRestFetch(
      `/rest/v1/follows?select=follower_id,following_id&or=(follower_id.eq.${profile.id},following_id.eq.${profile.id})&limit=1000`);
    const theirFollow = new Set((rows||[]).filter(r=>r.follower_id===profile.id).map(r=>r.following_id));
    const theirFriends = new Set((rows||[]).filter(r=>r.following_id===profile.id && theirFollow.has(r.follower_id)).map(r=>r.follower_id));
    const mine = mutualFriendIds();
    const common = [...theirFriends].filter((id) => mine.has(id) && id !== profile.id && id !== currentUser().id);
    if (!common.length) { note.textContent = "Nenhum amigo em comum por aqui ainda."; return box; }
    const profiles = await fetchProfilesByIds(common);
    note.remove();
    const list = document.createElement("div"); list.className = "mutual-row";
    common.slice(0, 12).forEach((id) => {
      const person = profiles.get(id); if (!person) return;
      const btn = document.createElement("button");
      btn.type = "button"; btn.className = "btn btn--ghost btn--small";
      btn.textContent = `${personDisplayName(person)} @${person.username}`;
      btn.addEventListener("click", () => navigateTo({ name: "publicProfile", username: person.username }));
      list.appendChild(btn);
    });
    box.appendChild(list);
    if (common.length > 12) {
      const more = document.createElement("p"); more.className = "profile-box__note";
      more.textContent = `…e mais ${common.length - 12} em comum.`; box.appendChild(more);
    }
  } catch { note.textContent = "Amigos em comum ligam depois da atualização do banco (SQL v14)."; }
  return box;
}
function compareStatsRows(mine, theirs) {
  const count = (items, fn) => items.filter(fn).length;
  const avg = (items) => { const r = items.map(i=>Number(i.rating)).filter(v=>v>=1&&v<=10);
    return r.length ? `★ ${(r.reduce((a,b)=>a+b,0)/r.length).toLocaleString("pt-BR",{maximumFractionDigits:1})}` : "—"; };
  return [
    ["Títulos na lista", mine.length, theirs.length],
    ["Já assisti", count(mine,i=>i.status==="completed"), count(theirs,i=>i.status==="completed")],
    ["Assistindo", count(mine,i=>i.status==="watching"), count(theirs,i=>i.status==="watching")],
    ["Quero ver", count(mine,i=>i.status==="want"), count(theirs,i=>i.status==="want")],
    ["Episódios vistos", mine.reduce((a,i)=>a+episodesWatched(i),0), theirs.reduce((a,i)=>a+episodesWatched(i),0)],
    ["Nota média", avg(mine), avg(theirs)],
  ];
}

/* ============================================================
   3.3 item 147 — Compatibilidade de gosto no perfil do
   amigo: porcentagem de gosto parecido + títulos que os dois
   amam, ao lado da comparação de estatísticas que já existe.
   Conta só com o que já está visível para quem olha (a lista
   da pessoa só chega aqui quando a privacidade dela permite)
   e com a própria lista de quem olha. Lista privada, sem
   login, próprio perfil ou pouco título em comum: a caixinha
   simplesmente não aparece (sem número inventado).
   ============================================================ */
// COMPAT_PURE_START
function tasteCompatibility(mine, theirs) {
  const keyOf = (item) =>
    `${item.media_type}:${item.source}:${item.external_id}`;
  const myMap = new Map((mine || []).map((item) => [keyOf(item), item]));
  const theirMap = new Map((theirs || []).map((item) => [keyOf(item), item]));
  const common = [...theirMap.keys()].filter((key) => myMap.has(key));
  const rated = (item) => {
    const value = Number(item?.rating);
    return Number.isFinite(value) && value >= 1 && value <= 10 ? value : null;
  };
  // 1) Notas nos títulos em comum: quanto mais perto, melhor.
  let ratingScore = null;
  const bothRated = common.filter((key) =>
    rated(myMap.get(key)) !== null && rated(theirMap.get(key)) !== null);
  if (bothRated.length >= 2) {
    const closeness = bothRated.reduce((sum, key) =>
      sum + (1 - Math.abs(rated(myMap.get(key))
        - rated(theirMap.get(key))) / 9), 0) / bothRated.length;
    ratingScore = closeness;
  }
  // 2) Gêneros que cada um mais assiste/ama (mesma afinidade
  //    do "Me surpreenda"), comparados por semelhança.
  const genreScore = (() => {
    const normalize = (items) => (items || []).map((item) => ({
      mediaType: item.media_type,
      status: item.status,
      rating: item.rating,
      watched: item.watched ?? 0,
      genres: item.genres || [],
    }));
    const a = genreAffinity(normalize(mine), "anime");
    const b = genreAffinity(normalize(theirs), "anime");
    if (!a.size || !b.size) return null;
    let dot = 0; let normA = 0; let normB = 0;
    new Set([...a.keys(), ...b.keys()]).forEach((genre) => {
      const va = a.get(genre) || 0;
      const vb = b.get(genre) || 0;
      dot += va * vb; normA += va * va; normB += vb * vb;
    });
    if (!normA || !normB) return null;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  })();
  // 3) Títulos em comum: quantos da lista menor os dois têm.
  const smaller = Math.min(myMap.size, theirMap.size);
  const overlapScore = smaller >= 3
    ? Math.min(1, common.length / smaller) : null;
  const parts = [
    [ratingScore, 0.5], [genreScore, 0.3], [overlapScore, 0.2],
  ].filter(([score]) => score !== null);
  if (!parts.length) return null;
  // Sem nenhum título em comum e sem gênero comparável, não
  // há base honesta para número nenhum.
  if (!common.length && genreScore === null) return null;
  const totalWeight = parts.reduce((sum, [, w]) => sum + w, 0);
  const score = parts.reduce((sum, [value, w]) => sum + value * w, 0)
    / totalWeight;
  const loved = common
    .map((key) => ({ mine: myMap.get(key), theirs: theirMap.get(key) }))
    .filter(({ mine: a, theirs: b }) =>
      rated(a) !== null && rated(b) !== null
      && Math.min(rated(a), rated(b)) >= 8)
    .sort((x, y) => Math.min(rated(y.mine), rated(y.theirs))
      - Math.min(rated(x.mine), rated(x.theirs)))
    .slice(0, 3);
  const lovedFallback = loved.length ? loved : common
    .map((key) => ({ mine: myMap.get(key), theirs: theirMap.get(key) }))
    .filter(({ mine: a, theirs: b }) =>
      rated(a) !== null && rated(b) !== null
      && Math.min(rated(a), rated(b)) >= 7)
    .sort((x, y) => Math.min(rated(y.mine), rated(y.theirs))
      - Math.min(rated(x.mine), rated(x.theirs)))
    .slice(0, 3);
  const sharedGenres = (() => {
    const countGenres = (items) => {
      const counts = new Map();
      (items || []).forEach((item) => {
        [...new Set(item.genres || [])].forEach((genre) =>
          counts.set(genre, (counts.get(genre) || 0) + 1));
      });
      return counts;
    };
    const a = countGenres(mine);
    const b = countGenres(theirs);
    return [...a.keys()]
      .filter((genre) => b.has(genre))
      .sort((x, y) =>
        Math.min(b.get(y), a.get(y)) - Math.min(b.get(x), a.get(x)))
      .slice(0, 3);
  })();
  return {
    percent: Math.max(1, Math.min(99, Math.round(score * 100))),
    commonCount: common.length,
    loved: lovedFallback,
    sharedGenres,
  };
}
// COMPAT_PURE_END
async function buildCompatibilityBox(profile, theirItems, visible) {
  if (!currentUser() || profile.id === currentUser().id || !visible) {
    return null;
  }
  try {
    if (!myItemsLoaded) await loadMyItems();
  } catch { return null; }
  const mine = normalizedItemsOf([...myItems.values()])
    .map((entry) => ({ ...entry.item, genres: entry.genres,
      watched: entry.watched }));
  const theirs = normalizedItemsOf(theirItems || [])
    .map((entry) => ({ ...entry.item, genres: entry.genres,
      watched: entry.watched }));
  const result = tasteCompatibility(mine, theirs);
  if (!result) return null;
  const box = document.createElement("div");
  box.className = "profile-box";
  box.id = "pp-compat";
  const title = document.createElement("h3");
  title.className = "profile-box__title";
  title.textContent = "💞 Compatibilidade de gosto";
  box.appendChild(title);
  const wrap = document.createElement("div");
  wrap.className = "compat";
  const ring = document.createElement("div");
  ring.className = "compat__ring";
  ring.style.setProperty("--compat-pct", `${result.percent}%`);
  ring.setAttribute("aria-label",
    `${result.percent}% de gosto parecido com ${personDisplayName(profile)}`);
  const ringText = document.createElement("i");
  ringText.textContent = `${result.percent}%`;
  ring.appendChild(ringText);
  const body = document.createElement("div");
  body.className = "compat__body";
  const headline = document.createElement("p");
  headline.className = "compat__title";
  headline.textContent = result.percent >= 80
    ? "Gosto quase gêmeo! ✨"
    : result.percent >= 60 ? "Vocês combinam bastante! ✨"
    : result.percent >= 40 ? "Um bom tanto em comum ✨"
    : "Gostos bem diferentes — e tudo bem ✨";
  const text = document.createElement("p");
  text.className = "compat__text";
  const bits = [];
  if (result.commonCount) {
    bits.push(`${result.commonCount} ${result.commonCount === 1
      ? "título em comum" : "títulos em comum"}`);
  }
  if (result.sharedGenres.length) {
    bits.push(`vocês dois curtem ${result.sharedGenres.join(", ")}`);
  }
  text.textContent = bits.length
    ? `Você e ${personDisplayName(profile)}: ${bits.join(" · ")}.`
    : `Comparando as listas de você e ${personDisplayName(profile)}.`;
  body.append(headline, text);
  if (result.loved.length) {
    const label = document.createElement("p");
    label.className = "compat__loved-label";
    label.textContent = "⭐ Vocês dois amam";
    const lovedRow = document.createElement("div");
    lovedRow.className = "compat__loved";
    result.loved.forEach(({ mine: item }) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "compat__loved-btn";
      btn.textContent = item.title_snapshot;
      btn.setAttribute("aria-label",
        `Ver detalhes de ${item.title_snapshot}`);
      btn.addEventListener("click", () => {
        const mediaType = MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime;
        openDetail(snapshotFromListItem(item), mediaType);
      });
      lovedRow.appendChild(btn);
    });
    body.append(label, lovedRow);
  }
  wrap.append(ring, body);
  box.appendChild(wrap);
  return box;
}
function buildCompareBox(profile, theirItems, visible) {
  const box = document.createElement("div");
  box.className = "profile-box"; box.id = "pp-compare";
  const title = document.createElement("h3");
  title.className = "profile-box__title"; title.textContent = "📊 Comparar estatísticas";
  box.appendChild(title);
  if (!currentUser() || profile.id === currentUser().id) { box.hidden = true; return box; }
  if (!visible) {
    const note = document.createElement("p"); note.className = "profile-box__note";
    note.textContent = "A comparação aparece quando a lista desta pessoa estiver visível para você (amigos que se seguem dos dois lados, ou lista pública).";
    box.appendChild(note); return box;
  }
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "btn btn--cyan btn--small";
  btn.textContent = `Comparar com ${personDisplayName(profile)}`;
  const area = document.createElement("div");
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      if (!myItemsLoaded) await loadMyItems();
      const rows = compareStatsRows([...myItems.values()], theirItems || []);
      const table = document.createElement("table"); table.className = "compare-table";
      const head = document.createElement("tr");
      ["", "Você", personDisplayName(profile)].forEach((t) => {
        const th = document.createElement("th"); th.textContent = t; head.appendChild(th);
      });
      table.appendChild(head);
      rows.forEach(([label, a, b]) => {
        const tr = document.createElement("tr");
        [label, a, b].forEach((v) => { const td = document.createElement("td"); td.textContent = String(v); tr.appendChild(td); });
        table.appendChild(tr);
      });
      area.replaceChildren(table);
    } catch { showToast("Não consegui comparar agora. Tente de novo."); }
    btn.disabled = false;
  });
  box.append(btn, area);
  return box;
}
/* Quem também assistiu (amigos mútuos, respeitando a RLS da
   lista de cada um — só aparece quem deixou a lista visível). */
async function renderWhoWatched() {
  const area = document.getElementById("detalhes-quem-assistiu");
  if (!area || !detailState || !currentUser()) { if (area) area.hidden = true; return; }
  const { snapshot, mediaType } = detailState;
  const friends = mutualFriendIds();
  if (!friends.size) { area.hidden = true; return; }
  try {
    const rows = await publicRestFetch(
      `/rest/v1/user_list_items?select=user_id,status,rating&media_type=eq.${mediaType.id}`
      + `&source=eq.${mediaType.source}&external_id=eq.${encodeURIComponent(String(snapshot.externalId))}&limit=100`);
    const hits = (rows || []).filter((r) => friends.has(r.user_id));
    if (!hits.length || !detailState || detailState.snapshot.externalId !== snapshot.externalId) {
      area.hidden = true; return;
    }
    const profiles = await fetchProfilesByIds(hits.map((h) => h.user_id));
    area.replaceChildren();
    const title = document.createElement("h3");
    title.className = "comments__title"; title.textContent = "👥 Amigos que também têm este título";
    area.appendChild(title);
    const row = document.createElement("div"); row.className = "mutual-row";
    hits.forEach((hit) => {
      const person = profiles.get(hit.user_id); if (!person) return;
      const btn = document.createElement("button");
      btn.type = "button"; btn.className = "btn btn--ghost btn--small";
      btn.textContent = `${personDisplayName(person)} · ${STATUS_LABELS[hit.status] || hit.status}${hit.rating ? ` · ★ ${hit.rating}` : ""}`;
      btn.addEventListener("click", () => navigateTo({ name: "publicProfile", username: person.username }));
      row.appendChild(btn);
    });
    area.appendChild(row);
    area.hidden = false;
  } catch { area.hidden = true; }
}


/* Moderação do dono (admin): apagar conteúdo, remover
   capa/bio/foto ofensivas e suspender conta abusiva.
   Privacidade: admin NÃO vê lista privada, e-mail, senha nem
   notificações de ninguém — o banco não deixa (RLS sem
   exceção para admin nessas tabelas). */
function buildAdminModerationBox(profile) {
  const box = document.createElement("div");
  box.className = "profile-box profile-box--danger";
  box.id = "pp-admin";
  const title = document.createElement("h3");
  title.className = "profile-box__title";
  title.textContent = "🛡️ Moderação (só você, admin)";
  const note = document.createElement("p");
  note.className = "profile-box__note";
  note.textContent = "Você pode apagar comentários, remover capa, bio e foto ofensivas e suspender a conta. Você não vê lista privada, e-mail, senha nem notificações desta pessoa — o banco bloqueia isso até para o admin.";
  box.append(title, note);
  const actions = document.createElement("div");
  actions.className = "profile-box__actions";
  const run = async (action, confirmText, doneText) => {
    if (!window.confirm(confirmText)) return;
    try {
      const result = await restFetch("/rest/v1/rpc/admin_moderate_profile", {
        method: "POST", body: { target_user_id: profile.id, action },
      });
      showToast(result ? doneText : "Não consegui moderar agora.");
      if (result) showPublicProfileView(profile.username, { scroll: false });
    } catch (error) {
      showToast(isMissingTableError(error)
        ? "A moderação completa liga depois do SQL v14."
        : "Não consegui moderar agora.");
    }
  };
  const mk = (label, action, confirmText, doneText) => {
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "btn btn--ghost btn--small";
    btn.textContent = label;
    btn.addEventListener("click", () => run(action, confirmText, doneText));
    return btn;
  };
  actions.append(
    mk("Remover capa", "clear_banner", "Remover a capa desta pessoa?", "Capa removida."),
    mk("Remover bio", "clear_bio", "Remover a bio desta pessoa?", "Bio removida."),
    mk("Remover foto", "clear_avatar", "Remover a foto desta pessoa?", "Foto removida."),
    mk("⏸️ Suspender conta", "suspend", "Suspender esta conta? A pessoa não consegue comentar nem seguir ninguém até você reativar.", "Conta suspensa."),
    mk("▶️ Reativar conta", "unsuspend", "Reativar esta conta?", "Conta reativada."),
  );
  box.appendChild(actions);
  return box;
}

/* ---------- Ajuda contextual "?" ---------- */
const HELP_CONTENT = {
  home: {
    title: "Como funciona o ANIMSTAR",
    items: [
      ["Três abas, uma lista só",
        "Animes, Séries e Filmes têm páginas iniciais próprias, mas a sua lista é uma só: na Minha lista você filtra por Tudo, Animes, Séries ou Filmes."],
      ["🎭 Atores e atrizes",
        "Enquanto você digita na busca, aparece uma prévia agrupada com títulos e pessoas de nome parecido — toque para abrir a página. Nos resultados, as pessoas também aparecem, e no elenco de um filme ou série, tocar na foto abre a página da pessoa."],
      ["Busca em tudo",
        "A busca procura em animes, séries, filmes e pessoas de uma vez, com os resultados agrupados por tipo. Dá para filtrar rápido por ano, nota mínima e “Só minha lista”. Animação ocidental (ex.: Homem-Aranha no Aranhaverso) é filme; anime é o que está no catálogo de animes. Tocar na logo ANIMSTAR volta para a inicial e recarrega as informações."],
      ["De onde vêm os dados",
        "Animes vêm da Kitsu; séries e filmes, da TMDB, já com sinopse em português. Toque numa capa para ver detalhes, adicionar à lista e comentar."],
      ["Menu lateral e catálogo completo",
        "Início, Catálogo, Minha lista, Jogos e Perfil ficam sempre visíveis (embaixo no celular, no topo no computador). O botão ☰ guarda o resto: catálogos, Temporada, Gêneros, Amigos, Calendário e Configurações. Animes, Séries e Filmes do menu abrem o catálogo completo daquele tipo — todos os títulos da fonte, do mais popular ao menos popular, reordenáveis por nota, nome ou data e filtráveis por gênero. A página inicial continua sendo a vitrine."],
      ["Mais populares e selo de idade",
        "Tocando em “Mais populares” (ou nas seções de séries e filmes) você cai no catálogo completo já ordenado por popularidade. O selinho no canto de cada capa é a classificação indicativa da fonte — sem dado na fonte, sem selo inventado."],
      ["🕐 Buscas recentes e 📲 instalar o app",
        "Suas 4 buscas mais recentes ficam embaixo da caixa de busca, num toque para repetir — guardadas só neste aparelho, com botão para limpar. Busca nova empurra a mais antiga para fora, e repetir uma busca traz ela de volta para o começo. No celular, o cartão “ANIMSTAR na tela inicial” instala o aplicativo (no iPhone: Compartilhar → Adicionar à Tela de Início); o × esconde o convite por 30 dias."],
      ["🎲 Me surpreenda",
        "O botão abaixo da busca sorteia um título da aba aberta. Se você estiver logado, o sorteio pesa para os gêneros que você mais assiste e avalia bem — e nunca joga um título que já está na sua lista. O sorteio respeita a ordem das temporadas: 1ª temporada para quem ainda não assistiu, 2ª só depois de concluir a 1ª, e assim por diante — nunca pula temporada. Visitante sorteia por popularidade e nota, só começo de história."],
      ["🏆 Ranking ANIMSTAR",
        "Na página inicial fica o top 5 em tempo assistido — mas só entra quem ligou “Aparecer no ranking” no próprio perfil. Ninguém aparece sem escolher. Se você ligou, embaixo do top 5 aparece a sua colocação, mesmo fora dos cinco primeiros. Toque numa pessoa para abrir o perfil dela."],
      ["🎮 Jogos e ⭐ Calçada da Fama",
        "A aba Jogos junta os joguinhos: o Crossover — feche a corrente de um ator até outro escolhendo títulos e atores do elenco, no menor caminho, no modo Diário (um par por dia) ou no Infinito (toda hora), valendo pontos — e as Palavras Cruzadas, uma grade nova todo dia para cada tema (Anime, Série e Filme), só pela diversão, sem pontos. Do lado fica a Calçada da Fama, com os recordistas de séries, filmes, animes e do Crossover (só quem ligou “Aparecer no ranking”)."],
      ["✨ Pra você e 📅 Calendário da semana",
        "Logado, a home mostra “Pra você”: só temporadas de fato já lançadas dos gêneros que você mais assiste e avalia bem — mini-temporada, especial e temporada que ainda nem lançou ficam fora; se você terminou a 1ª temporada, a 2ª pode aparecer como continuação — e a 2ª nunca aparece ao lado da 1ª para quem ainda não assistiu a 1ª: continuação só depois de assistir a anterior. Sem repetir o que já está na sua lista. No menu ☰, o Calendário da semana mostra, de segunda a domingo, os episódios novos dos títulos em Assistindo, Quero ver e Dropado — anime com dia/horário do MyAnimeList em horário de Brasília, série pela TMDB. Quem só volta depois fica em “Voltam depois”. Sem data na fonte, sem data inventada. A nota dos animes é a do MyAnimeList; a de séries e filmes, a da TMDB — a fonte aparece do lado da nota."],
      ["🔔 Notificações",
        "O sininho no topo avisa dentro do app: novo seguidor, amizade formada, resposta e curtida nos seus comentários, desafio de Crossover, episódio novo de título da sua lista, indicação de amigo (você decide se coloca no Quero ver), subida de nível e medalha nova. Toque numa notificação para ir direto ao lugar."],
      ["🎲 Roleta do Quero ver",
        "Não sabe o que assistir? A roleta gira entre os títulos guardados em “Quero ver” e cai em um. É diferente do “Me surpreenda” da página inicial, que sorteia do catálogo inteiro."],
      ["⏳ Tempo do Quero ver",
        "No topo da Minha lista, o selinho dourado soma quanto tempo de maratona te espera no Quero ver: episódios × duração de cada título (filme conta a duração dele). Título sem duração ou sem total de episódios na fonte fica fora da conta e aparece como “+N sem duração conhecida” — nada é inventado."],
      ["Voltar do celular",
        "O botão voltar do aparelho volta para a tela anterior dentro do ANIMSTAR. Na página inicial, ele sai do site normalmente."],
    ],
  },
  stats: {
    title: "Como funcionam as Estatísticas",
    items: [
      ["O que conta em cada período",
        "Quando você avança de 1 a 3 episódios de uma vez, esse tempo conta no dia em que você marcou. É assim que Hoje, Semana (segunda a domingo), Mês e Ano são calculados."],
      ["Marquei a temporada inteira e não contou no Hoje. Por quê?",
        "Porque o sistema registra quando você marca. Se você marcar 12 episódios de uma vez, não dá para saber em quais dias assistiu — então esse tempo entra como registro “em bloco” e, sem datas, aparece só no Total geral, como “sem data”."],
      ["Como fazer o bloco cair nos dias certos",
        "Na Minha lista (em “+ mais informações”) ou na página do anime, informe “Comecei em” e “Terminei em”. O tempo do bloco é dividido igualmente entre esses dias e passa a contar nos períodos certos."],
      ["Gráfico do mês",
        "Logo abaixo dos cartões, cada barra é um dia do mês atual com o tempo registrado naquele dia. Tempo sem data não entra no gráfico."],
      ["Tudo junto e separado por tipo",
        "Os cartões grandes somam animes, séries e filmes. Logo abaixo, a tabela “Tempo por tipo” mostra cada um separado — Hoje, Semana, Mês, Ano e Total."],
      ["Pastas, notas e gêneros",
        "Em “Títulos por pasta”, toque numa pasta para ver os títulos com capas. As médias de avaliação são separadas por tipo e clicáveis: abrem o quadro com a distribuição das notas de 1 a 10. “Gêneros mais assistidos” conta cada título começado/terminado uma vez por gênero dele."],
      ["“Assisti agora” × “já assisti faz tempo”",
        "Ao marcar um título como assistido, você escolhe: “Assisti agora” conta o tempo no Hoje. “Já assisti faz tempo” nunca conta como hoje — com as datas de início e fim, o tempo se distribui entre elas; sem datas, entra só no Total geral, como “sem data”. Vale para anime, série e filme, adicionando ou concluindo pela lista."],
      ["Filmes e séries",
        "Série conta episódios × duração média do episódio. Avançar de 1 a 3 episódios conta no dia da marcação; salto grande de uma vez vira registro em bloco, como nos animes."],
      ["Títulos antigos, de antes desta função",
        "Eles entram no Total geral pelo progresso atual, como tempo “sem data registrada”. O ANIMSTAR nunca inventa datas para eles — mas você pode informar o início e o fim para distribuir."],
      ["O tempo é uma estimativa",
        "Episódios vistos × duração média de cada episódio, como no MyAnimeList. Título sem duração informada pela fonte fica fora da soma, com aviso na tela."],
    ],
  },
  list: {
    title: "Como funciona a Minha lista",
    items: [
      ["Card limpo, edição escondida",
        "Toque em “+ mais informações” para mudar de pasta, episódio, nota, datas e remover. Toque de novo para recolher — ou só continue rolando: quando o card sai da tela, ele fecha sozinho."],
      ["🔤 Ordem alfabética",
        "A lista fica em ordem alfabética pelo título que aparece no card (original ou traduzido, conforme sua escolha nas Configurações), em todas as pastas e filtros. As temporadas da mesma obra ficam lado a lado em ordem cronológica — inclusive as com subtítulo em vez de número, pela cadeia de temporadas e pela data de lançamento."],
      ["🔎 Possíveis duplicados",
        "A mesma obra pode existir como anime e como série/filme, com nomes diferentes (ex.: Tenpai: Item no Chikara e Overgeared). Se o ANIMSTAR desconfiar de um duplicado na sua lista, ele mostra os dois lado a lado no topo da Minha lista. “Juntar os dois” mantém o anime, com a pasta mais avançada, o maior progresso, sua nota, datas e etiquetas dos dois — e só apaga o outro depois que você confirmar. “Não é duplicado” faz o aviso sumir daquele par. Importar lista e adicionar título novo também conferem isso antes, para não duplicar. Medalhas, nível e estatísticas recalculam sozinhos depois da junção."],
      ["Episódio digitável",
        "Você pode escrever o número do episódio direto (ótimo para animes longos, tipo One Piece) e confirmar com Enter. Os botões − e + são atalhos de um em um. Ao lado aparece o total, quando a fonte informa."],
      ["Séries: temporada + episódio",
        "Na série, você marca a temporada e o episódio dentro dela (ex.: T2, episódio 5 de 13). O + atravessa para a próxima temporada sozinho quando a atual acaba."],
      ["Filmes: quero ver ou já assisti",
        "Filme não tem episódio: é “Quero ver” ou “Já assisti”, com sua nota. Marcou como assistido, o tempo do filme entra nas Estatísticas."],
      ["🏷️ Minhas etiquetas",
        "Em “+ mais informações” de cada título, você cria as etiquetas que quiser — texto livre, inventado por você, tipo “pra ver com a Bianca” ou “maratona de domingo” (até 10 por título). Elas aparecem no card e, no topo da lista, viram filtro: toque numa etiqueta para ver só os títulos dela. Etiqueta é assunto só seu: ninguém mais vê, nem se a sua lista for pública — nem amigo, nem o moderador."],
      ["Pastas e filtros",
        "Assistindo, Quero ver, Já assisti e Dropado. No topo dá para buscar dentro da sua lista; o botão Filtros abre tipo, pasta, nota mínima (ou sem nota), gênero e etiquetas, com contagem em cada botão. O modo Compacto deixa a lista rapidinha de varrer. Ao concluir um título, o ANIMSTAR pergunta se você assistiu agora (conta no Hoje das Estatísticas) ou faz tempo (não conta hoje; dá para informar as datas)."],
      ["Datas de início e fim",
        "Em “+ mais informações” dá para informar quando você começou e terminou cada título. Isso ajuda as Estatísticas a colocarem o tempo nos períodos certos, principalmente quando você marca muitos episódios de uma vez."],
      ["🎲 Roleta do Quero ver",
        "Não sabe o que assistir? A roleta gira entre os títulos guardados em “Quero ver” e cai em um. É diferente do “Me surpreenda” da página inicial, que sorteia do catálogo inteiro."],
      ["Voltar do celular",
        "O botão voltar do aparelho volta para a tela anterior dentro do ANIMSTAR. Na página inicial, ele sai do site normalmente."],
    ],
  },
  detail: {
    title: "Como funciona a página do título",
    items: [
      ["Temporadas e episódios (séries)",
        "Na página de uma série, expanda uma temporada para marcar episódio por episódio, ou use “Marcar temporada” para a temporada inteira. As temporadas são independentes: viu só a 6ª temporada? Marque só ela — o tempo conta só o que foi marcado. Episódio marcado um por um conta no “Hoje” das Estatísticas; temporada inteira de uma vez não conta no Hoje (informe as datas em “+ mais informações” para distribuir)."],
      ["Informações da obra",
        "Anime: lançamento, episódios, nota, criador, estúdio e gêneros vêm da Kitsu. Série e filme: ano, duração, nota, criação/direção, elenco e gêneros vêm da TMDB. Dado que a fonte não tem aparece como “Não informado”."],
      ["Sinopse em português",
        "Série e filme já têm sinopse em português na TMDB. Anime vem em inglês da Kitsu, então o ANIMSTAR traduz automaticamente (serviço gratuito MyMemory) e guarda a tradução para as próximas pessoas. Toque em “Ver original (inglês)” para comparar. Se a TMDB não tiver a sinopse em português de algum título, acontece o mesmo: traduzimos a versão em inglês e avisamos na tela."],
      ["Gêneros no topo",
        "Logo abaixo do título ficam os gêneros da obra. Toque num gênero para abrir o catálogo dele, ordenável e com “carregar mais”."],
      ["Classificação indicativa: o que significam as siglas",
        "Na página ela aparece enxuta, ex.: “13+ (PG)” ou “17+ (R)”. Nos animes, a classificação vem da Kitsu: G = livre para todas as idades; PG = orientação dos pais recomendada (quando a Kitsu indica adolescentes, mostramos 13+; sem idade informada, fica só PG); R = restrito, 17+; R18 = somente adultos, 18+. Não é a classificação brasileira, porque a Kitsu não publica a do Brasil para animes. Em séries e filmes, usamos a classificação brasileira da TMDB quando ela tem (L, 10, 12, 14, 16, 18); se as fontes divergem, mostramos as duas, ex.: “16 / 18 (Brasil)”, e o selo da capa usa a maior. Sem brasileira, mostramos a dos EUA avisando, ex.: “PG-13 (EUA)”."],
      ["⚑ Denúncia e bloqueio",
        "Comentário ofensivo? Use “Denunciar” para a moderação olhar, ou “Bloquear autor”: vocês deixam de se seguir e o conteúdo da pessoa some para você."],
      ["Importar do Letterboxd",
        "Em Configurações → Importar minha lista → Letterboxd, escolha o zip exportado do Letterboxd (Settings → Data → Export your data, pelo computador) ou os CSVs. Assistidos viram Já assisti, watchlist vira Quero ver, nota de 5 estrelas vira nota de 10 e a data assistida vem junto. Você confere o resumo antes, e nada que já está na sua lista é apagado ou trocado."],
      ["Na minha lista",
        "Aqui você adiciona o título e muda pasta, progresso (episódio do anime; temporada + episódio da série; já assisti do filme), nota e datas de início/fim — tudo sincronizado com a Minha lista. Ao marcar como assistido, escolha “Assisti agora” (conta no Hoje) ou “Já assisti faz tempo” (não conta hoje; datas opcionais)."],
      ["Temporada anterior e próxima",
        "Se o anime tiver outras temporadas, os botões “Temporada anterior” e “Próxima temporada” levam direto para a página delas, sem precisar pesquisar — dá para ir da primeira até a última e voltar. Cada temporada é um item próprio na sua lista. Especiais, filmes, OVAs e histórias paralelas não entram nessa cadeia: eles aparecem em “Relacionados”."],
      ["Comentários e spoiler",
        "Quem está logado pode comentar, dar like (tocar de novo tira o like) e responder comentários — a resposta fica embaixo da original. Se tiver spoiler, marque a caixinha: aparece borrado e só revela quando a pessoa toca. O emoji ao lado do nome é o nível da pessoa. Tocando no nome, você abre o perfil público dela."],
      ["Voltar",
        "O botão Voltar e o voltar do celular retornam para onde você estava, mantendo sua posição na tela anterior."],
    ],
  },
  profile: {
    title: "Como funciona o perfil",
    items: [
      ["Perfil limpo, edição em Configurações",
        "O perfil fica como as outras pessoas veem — com uma exceção: a bio, que você vê e edita aqui mesmo, na caixinha de destaque entre os contadores e os Favoritos. Foto, capa, nome, @, privacidade, ranking, backup e excluir conta moram em ⚙️ Configurações, no menu ☰. O botão “Ver minhas estatísticas” continua aqui no perfil."],
      ["Capa do perfil e gêneros",
        "Em Configurações você pode escolher uma capa (imagem larga de fundo do perfil), ver a prévia enquanto escolhe e ajustar a posição antes de salvar; depois de salvar, a prévia recolhe. O perfil mostra o top 3 dos seus gêneros mais assistidos; nas Estatísticas é top 5, com botão para expandir e ver todos. Quem vê seus gêneros segue a privacidade da sua lista. A cada ano de conta você ganha o selo 🎂 e uma medalha de aniversário (1 a 5 anos)."],
      ["Estatísticas",
        "O tempo assistido mora na tela de Estatísticas: Hoje, Semana, Mês, Ano e Total geral. Toque no botão azul para abrir."],
      ["Conquistas: nível e medalhas",
        "Seu nível espacial (Cadete 0h, Explorador 25h, Viajante Estelar 75h, Navegador 150h, Capitão 300h, Comandante 600h, Almirante Estelar 1.200h, Guardião da Galáxia 2.500h, Mestre das Constelações 5.000h e Lenda do ANIMSTAR 10.000h) sobe com o tempo assistido estimado. O emoji do nível aparece ao lado do seu nome e a barrinha no topo mostra o progresso. São 50 medalhas — elas ficam recolhidas no perfil e, ao expandir, aparecem em grade quadradinha. Você escolhe até 3 para exibir em destaque (toque em “☆ Destaque” numa medalha conquistada): são só essas 3 que as outras pessoas veem; todas as suas medalhas, só você vê."],
      ["Quem pode ver minha lista",
        "Você escolhe em Configurações: lista pública (qualquer pessoa), só amigos (padrão — só quem você aceitou) ou só você. Nome, foto, @, bio, nível e as 3 medalhas em destaque aparecem no seu perfil público para todo mundo; todas as suas medalhas, só você vê; os títulos da lista, só para quem você escolher. Seu e-mail nunca aparece."],
      ["⭐ Favoritos e 🏆 ranking",
        "Escolha 5 capas favoritas (anime, série ou filme misturados) para expor no seu perfil em escadinha — o nº 1 é o maior, diminuindo até o nº 5. Toque numa vaga vazia, escolha da sua lista ou busque no catálogo, e use as setinhas para ordenar. Quem vê os favoritos segue a privacidade da sua lista. E se quiser disputar o top 5 de tempo assistido da página inicial, ligue “Aparecer no ranking” em Configurações: ele vem desligado e ninguém entra sem escolher."],
      ["Bio, seguindo e seguidores",
        "Entre os contadores e os Favoritos, na caixinha de destaque, aparece a sua bio — toque em “Editar bio” aqui mesmo no perfil (até 160 caracteres; ela não fica mais nas Configurações). Os contadores mostram quantas pessoas você segue, quantas te seguem e quantos comentários você fez. Seguir de volta quem te segue vira amizade e libera a lista “só amigos”."],
      ["🛡️ Moderação e privacidade",
        "Só o dono do site é o moderador — ninguém mais. No perfil dele fica a aba de moderação, com denúncias e comentários públicos para apagar, além de remover capa, bio ou foto ofensiva e suspender conta abusiva. Mas o moderador NÃO vê sua lista privada, seu e-mail, sua senha nem suas notificações — o banco bloqueia isso até para ele."],
      ["Amigos, backup e excluir conta",
        "Na tela Amigos (menu ☰) você busca pessoas pelo nome ou @, segue e segue de volta e vê quem está online. Em Configurações dá para baixar um backup da sua lista (JSON/CSV) e, se um dia quiser, excluir a conta para sempre — com senha e confirmação, apagando perfil, lista, comentários, favoritos e pontos. Ao subir de nível, chovem estrelas na tela; medalha nova aparece como conquista no canto — e os dois caem também no sininho."],
      ["🃏 Card do perfil",
        "O botão “Compartilhar meu card” gera uma imagem bonita com sua foto, @, nível, horas assistidas, medalhas e favoritos — para mandar no WhatsApp ou baixar. Só entra no card o que já é público no seu perfil."],
    ],
  },
  settings: {
    title: "Como funcionam as Configurações",
    items: [
      ["Toda a edição da conta aqui",
        "Foto, capa, nome de exibição, @, quem pode ver sua lista, aparecer no ranking, backup e excluir conta. A bio não fica aqui: ela se edita no próprio perfil, na caixinha de destaque. O perfil em si fica limpo, como as outras pessoas veem — só o botão de estatísticas continua lá."],
      ["Capa do perfil",
        "Escolha uma imagem larga, confira a prévia e ajuste a posição. Depois de salvar, a prévia recolhe e fica só a capa no perfil."],
      ["Privacidade",
        "Seu e-mail aparece só aqui, para você. Nome, foto, @, bio, nível e as 3 medalhas em destaque são públicos; todas as suas medalhas, só você vê; os títulos da lista seguem a sua escolha de privacidade."],
      ["🔑 Trocar senha",
        "Confirme a senha atual e escolha a nova (pelo menos 6 caracteres). Você continua logado neste aparelho; nos outros, entre com a senha nova."],
      ["🌐 Título original ou traduzido",
        "Escolha como os títulos aparecem: traduzido (Attack on Titan) ou original (Shingeki no Kyojin). Vale para cards, busca, Minha lista e página do título, onde a fonte tem os dois nomes. A preferência fica guardada neste aparelho."],
      ["📥 Importar lista do MyAnimeList/AniList",
        "MyAnimeList: digite seu usuário (lista pública) ou escolha o arquivo XML exportado de lá. AniList: baixe o gdpr_data.json em Settings → Account → GDPR Data Download e escolha o arquivo aqui — ele é lido só no seu aparelho. Antes de gravar, você confere o resumo: o que já está na sua lista fica como está, nada é apagado ou trocado, e título não encontrado no catálogo fica de fora."],
    ],
  },
  search: {
    title: "Como funciona a busca",
    items: [
      ["🎭 Atores e atrizes",
        "Digite o nome de um ator ou atriz (ex.: Denzel Washington): enquanto escreve, uma prévia mostra nomes parecidos, e nos resultados aparece a seção “Atores e atrizes”. Toque numa pessoa para ver a página dela, com detalhes e os filmes e séries de que participou. Apertar Enter busca em tudo, agrupado por tipo."],
      ["Buscas recentes",
        "Embaixo da caixa de busca ficam as suas 4 buscas mais recentes, num toque para repetir na aba certa. Busca nova empurra a mais antiga para fora; repetir uma busca traz ela para o começo, sem duplicar. Elas ficam guardadas só neste aparelho — toque em “Limpar” para apagar tudo. E os atores/atrizes da prévia e dos resultados aparecem de 3 em 3, rolando dentro da própria caixinha, para a página não esticar."],
      ["Filtro rápido",
        "Nos resultados, filtre por ano, nota mínima e “Só minha lista” sem buscar de novo. A nota do filtro é a da fonte do card."],
      ["Anime × animação ocidental",
        "Tudo que está no catálogo de animes é anime. Animação norte-americana/ocidental, como Homem-Aranha no Aranhaverso, entra como filme — sem aviso."],
      ["Temporada no card",
        "Card de anime mostra “1ª temporada”, “2ª temporada” etc. quando dá para saber pela cadeia de temporadas da fonte — mini-temporada e especial não contam como temporada. Sem certeza na fonte, nenhum número é inventado."],
    ],
  },
  friends: {
    title: "Como funcionam os Amigos",
    items: [
      ["Buscar e seguir",
        "Busque pelo nome ou pelo @ da pessoa (com ou sem acento) e toque em “+ Seguir”. Se ela seguir de volta, vocês viram amigos automaticamente — é um sistema só. Quem te segue aparece em “Segue você”, esperando você seguir de volta."],
      ["Quem está online",
        "Amigo com “● online agora” está com o ANIMSTAR aberto neste momento. A lista se atualiza sozinha, sem recarregar a página. Visitante sem login nunca aparece pelo nome — ele só conta no contador do rodapé."],
      ["Perfil público",
        "Toque numa pessoa para abrir o perfil dela: foto, nome, @, desde quando é membro, nível, medalhas e — conforme a privacidade que ela escolheu — a lista dela. O endereço é do tipo #/perfil/@username e dá para compartilhar."],
      ["Seguir = amizade quando é mútuo",
        "Um botão só: você segue a pessoa; se ela te segue de volta, viram amigos e a lista “só amigos” abre para os dois. Quem só te segue (sem você seguir de volta) vê só o básico do seu perfil: foto, nome, bio, favoritos e contadores. Deixar de seguir desfaz a amizade. Bloquear alguém corta tudo: vocês deixam de se seguir e o conteúdo da pessoa some para você."],
      ["Privacidade da sua lista",
        "No seu perfil você escolhe quem vê sua lista: pública, só amigos (padrão) ou só você. Ninguém vê seu e-mail."],
    ],
  },
  publicProfile: {
    title: "Como funciona o perfil público",
    items: [
      ["O que aparece para todo mundo",
        "Capa, foto, nome, @, bio na caixinha de destaque, desde quando a pessoa é membro, se ela está online agora, o nível, as 3 medalhas que ela escolheu exibir, os contadores, os favoritos em escadinha, o top 3 de gêneros (conforme a privacidade), amigos em comum e a comparação de estatísticas. Um botão só: seguir de volta quem te segue vira amizade e libera a lista “só amigos”."],
      ["A lista depende da privacidade",
        "Cada pessoa escolhe quem vê a própria lista: pública, só amigos (padrão — quem se segue dos dois lados) ou só ela mesma. Nem o admin do site vê lista privada, e-mail ou notificações de ninguém."],
      ["Conquistas",
        "O nível sobe com o tempo assistido estimado. Das medalhas, você só vê as 3 que a pessoa escolheu exibir em destaque — todas as medalhas dela, só ela vê. Lista escondida continua escondida."],
      ["💞 Compatibilidade de gosto",
        "Logado e com a lista da pessoa visível para você, o perfil mostra a porcentagem de gosto parecido entre vocês — notas nos títulos em comum, gêneros que os dois curtem e quantos títulos vocês dividem — e os títulos que os dois amam (nota alta dos dois lados). Lista privada não entra na conta: sem visibilidade, sem porcentagem."],
    ],
  },
  season: {
    title: "Como funciona a Temporada",
    items: [
      ["Animes: temporada completa",
        "Na aba Animes, esta tela mostra todos os formatos cadastrados na Kitsu para a temporada: TV, filme, OVA, ONA, especial e música. Use “Carregar mais animes” até o fim da lista e viaje com as setas Anterior/Próxima ou estação + ano."],
      ["Filmes e séries: por data de lançamento",
        "Nas abas Filmes e Séries, a Temporada mostra lançamentos recentes e próximos por data: filmes pela janela de estreia no Brasil (TMDB) e séries pela data da primeira exibição. A data no card é a de lançamento original — em relançamento de filme, ela pode ser antiga mesmo com estreia nova no Brasil."],
      ["Filtrar e ordenar",
        "Dá para filtrar por gênero e, nos animes, marcar vários formatos ao mesmo tempo (TV + filme + OVA, por exemplo; nenhum marcado = todos) e ordenar por popularidade, nota, nome ou data. O endereço da tela guarda suas escolhas, então dá para compartilhar o link."],
      ["Selo de classificação",
        "O selinho no canto da capa é a classificação indicativa: nos animes, da Kitsu (L, PG, 13+, 17+, 18+); em séries e filmes, a brasileira da TMDB quando ela tem (L, 10, 12, 14, 16, 18). Sem classificação na fonte, não aparece selo — nada é inventado."],
    ],
  },
  genres: {
    title: "Como funciona navegar por gêneros",
    items: [
      ["Escolha o tipo e o gênero",
        "Animes, séries e filmes têm listas de gêneros próprias (Kitsu para animes, TMDB para séries e filmes). Toque num gênero para abrir o catálogo dele, no mesmo formato de cards da página inicial."],
      ["Menu lateral",
        "O botão ☰ ao lado da logo abre o menu com busca rápida e toda a navegação: início, animes, séries, filmes, temporada, gêneros, minha lista, estatísticas e perfil."],
    ],
  },
  catalog: {
    title: "Como funciona o catálogo",
    items: [
      ["Todos os títulos, no ranking",
        "Animes, Séries e Filmes do menu abrem o catálogo completo: tudo o que a fonte tem cadastrado (Kitsu para animes, TMDB para séries e filmes), abrindo do mais popular ao menos popular. “Carregar mais” continua descendo o ranking — se tiver paciência de rolar. A TMDB não informa o total exato quando ele é muito grande e limita quantas páginas dá para carregar."],
      ["Ordenar e filtrar",
        "Filtre por gênero no seletor (ou “Todos os gêneros”) e ordene por popularidade, nota, nome (A–Z) ou data de lançamento/estreia. Nome ordena entre os títulos carregados; as outras ordens valem para o catálogo inteiro da fonte."],
      ["Nota com votos mínimos",
        "Em séries e filmes, ordenar por nota considera só títulos com votos suficientes na TMDB, para não aparecer nota 10 de título quase sem voto."],
      ["Selo de classificação",
        "O selinho no canto da capa é a classificação indicativa da fonte (Kitsu nos animes; brasileira da TMDB em séries e filmes, quando existe). Toque num card para ver a classificação completa na página do título."],
    ],
  },
  crossover: {
    title: "Como funciona o Crossover",
    items: [
      ["A corrente de atores",
        "Você recebe um ator de partida e um de chegada — só atores contemporâneos e conhecidos, nada de ator dos anos 30. Escolha um título (filme ou série) em que o ator atual trabalhou, depois um ator do elenco desse título, depois um título desse ator… até escolher o ator de chegada e fechar a corrente. Não tem limite de títulos: o normal é fechar em 2, mas pode usar quantos precisar — só rende menos pontos."],
      ["📅 Modo Diário (igual ao Termo/Contexto)",
        "Um par por dia, o mesmo para todo mundo, virando à meia-noite de Brasília. O par de hoje vale 300 pontos. Perdeu um dia? Em “Dias anteriores” você escolhe a data e joga o par daquele dia, valendo 100 pontos. Dia futuro não dá para jogar."],
      ["♾️ Modo Infinito",
        "Jogue toda hora, quantas partidas quiser: cada vitória vale 100 pontos, com par novo sorteado a cada vez."],
      ["Pontos e descontos",
        "Passar de 2 títulos e pedir dica tiram pontos: no Diário de hoje, −30 por título extra e −45 por dica (mínimo de 30 ao vencer); no Infinito e em data passada, −10 e −15 (mínimo de 10). Os pontos de cada dia do Diário contam uma vez só: rejogar um dia já terminado é treino, sem pontos novos. Tudo que você ganha soma nos seus pontos acumulados. Na nova temporada (19/12/2026) a pontuação zerou para todo mundo e o Diário recomeçou do par nº 1."],
      ["Dica, desfazer e desistir",
        "“Pedir dica” mostra um título que continua um caminho curto até a chegada. “Desfazer” volta um passo. “Desistir” revela um caminho possível — mas aí a partida não vale pontos e, no Diário, o dia fica registrado com 0."],
      ["🎭 Página do ator (só depois de terminar)",
        "Quando a partida termina, tocar na foto do ator de partida ou de chegada abre a página dele, com os filmes e séries de que participou. Durante o jogo as fotos não são clicáveis, para a filmografia não entregar a resposta. Dia do Diário já terminado mostra o selo “Concluído”; rejogar é treino, sem pontos novos."],
      ["🛤️ Menores caminhos e compartilhar (só depois de vencer)",
        "Venceu? O botão “Ver menores caminhos” revela até 3 caminhos mais curtos possíveis entre os dois atores, conferidos no elenco de verdade — toque num título do caminho para abrir a página dele aqui no ANIMSTAR, e voltar retorna ao jogo terminado. Durante o jogo esse botão não existe, e olhar os caminhos não muda ponto nenhum. “Compartilhar resultado” copia um textinho estilo Termo, sem spoiler (sem nome dos atores), para colar no WhatsApp."],
      ["Entre amigos",
        "“Desafiar um amigo” pode enviar o desafio pelo @: a pessoa recebe no sininho de notificações. Ou copie o link com o mesmo par (no Diário, o mesmo dia) e mande por fora — cada um joga no seu tempo."],
      ["Pontos acumulados e Calçada da Fama",
        "Logado, seus pontos acumulados ficam guardados na conta e podem entrar na Calçada da Fama, se você ligou “Aparecer no ranking” no perfil — inclusive o ranking “Crossover da semana”, com os pontos ganhos de segunda a domingo. Visitante guarda só neste aparelho. Os elencos vêm da TMDB: título sem elenco cadastrado lá não entra na corrente."],
    ],
  },
  games: {
    title: "Como funciona a aba Jogos",
    items: [
      ["Dois jogos, um de cada jeito",
        "O Crossover é a corrente de atores: Diário (um par por dia) e Infinito (toda hora), valendo pontos que somam nos seus pontos acumulados e podem entrar na Calçada da Fama. As Palavras Cruzadas são uma grade nova todo dia para cada tema — Anime, Série e Filme, as três jogáveis no mesmo dia — só pela diversão: sem pontos e fora da Calçada."],
      ["Resultado sem spoiler",
        "Nos dois jogos, ao terminar dá para compartilhar o resultado num textinho estilo Termo, sem entregar resposta nenhuma, para colar no WhatsApp e chamar a galera."],
      ["🔥 Sequência dos jogos diários",
        "A chamazinha conta os dias seguidos em que você completou um jogo do dia: terminar o Crossover Diário ou completar uma cruzadinha. Não vale pontos nem entra em ranking — é só para não quebrar a sequência. Ela fica guardada neste aparelho."],
    ],
  },
  crossword: {
    title: "Como funcionam as Palavras Cruzadas",
    items: [
      ["Uma grade por tema, todo dia",
        "Anime, Série e Filme têm grade própria, nova todo dia à meia-noite de Brasília — a mesma grade para todo mundo naquele dia, e dá para jogar as três. Só conteúdo conhecido da galera, dificuldade leve. Sem pontos e fora da Calçada da Fama: é só pela diversão."],
      ["Letra escrita não muda",
        "Toque numa casinha (ou numa dica) e digite. As palavras se cruzam: quando uma palavra passa por uma letra que você já escreveu, aquela letra fica — o cursor pula as casinhas preenchidas e o apagar, digitando, nunca apaga a letra do cruzamento. Para corrigir de propósito, toque na casinha e apague. Tocar de novo numa casinha de cruzamento troca entre horizontal e vertical."],
      ["Conferir e progresso salvo",
        "“Conferir” pinta de verde o que está certo e de vermelho o que é para repensar. Seu progresso fica salvo neste aparelho, por dia e tema: pode sair e voltar que a grade continua como você deixou. Completou? Compartilhe o resultado sem spoiler pelo botão — e amanhã tem grade nova."],
    ],
  },
  person: {
    title: "Como funciona a página do ator/atriz",
    items: [
      ["Detalhes e títulos",
        "Foto, área de atuação, nascimento, local de nascimento e biografia — e os filmes e séries de que a pessoa participou, do mais recente ao mais antigo, com o personagem ou a função em cada um. “Conhecido(a) por” mostra os títulos mais votados. Toque numa capa para abrir o título e colocar na sua lista."],
      ["De onde vêm os dados",
        "Tudo vem da TMDB, a mesma fonte de séries e filmes. Biografia sem versão em português aparece traduzida automaticamente, com aviso e botão para ver o original. Sem dado na fonte, a tela diz honestamente — nada é inventado."],
    ],
  },
  hall: {
    title: "Como funciona a Calçada da Fama",
    items: [
      ["Recordistas por tipo",
        "Séries conta episódios assistidos, Filmes conta quantidade de filmes, Animes conta episódios assistidos e Crossover conta o total de pontos acumulados no joguinho (Diário + Infinito). O 01, 02 e 03 de cada categoria ganham dourado, prata e bronze."],
      ["Só quem escolheu aparecer",
        "Igual ao ranking da página inicial: só entra quem ligou “Aparecer no ranking” no próprio perfil. Ninguém vira recordista sem escolher, e nenhum título da lista de ninguém aparece aqui."],
      ["Sua colocação",
        "Na página inicial, embaixo do top 5 de tempo assistido, você vê a sua colocação no ranking — mesmo fora dos cinco primeiros — se tiver ligado a opção no perfil."],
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
  // v14 (item 37): o contador aparece SÓ no rodapé da página.
  // Saiu da tela de perfil — a lógica de presença continua a
  // mesma, só a exibição no perfil foi removida.
  const text = presenceCount === null
    ? ""
    : presenceCount === 1
      ? "✦ 1 pessoa online agora"
      : `✦ ${presenceCount.toLocaleString("pt-BR")} pessoas online agora`;
  const el = document.getElementById("online-count");
  if (el) {
    el.textContent = text;
    el.hidden = presenceCount === null;
  }
  // v15: amigos online na tela Amigos / perfil público.
  if (typeof refreshOnlineIndicators === "function") refreshOnlineIndicators();
  // 184: botão/contador do dono acompanham a presença.
  if (typeof syncOwnerOnlineButton === "function") syncOwnerOnlineButton();
  if (typeof ownerOnlineOpen !== "undefined" && ownerOnlineOpen) renderOwnerOnline();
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
              // v15: id de quem está logado, p/ mostrar amigos
              // online. Visitante vai sem id (anônimo).
              user_id: currentUser()?.id || null,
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

/* Correção 29 — "assisti agora" × "já assisti faz tempo".
   completion = { when: "now" } registra como progresso de
   hoje (conta no Hoje), mesmo sendo a obra inteira de uma
   vez: foi a pessoa quem disse que terminou agora.
   completion = { when: "past", startedAt, finishedAt }
   registra em bloco: com datas, distribui entre elas; sem
   datas, fica "sem data" e NUNCA conta como hoje — nem filme,
   nem 1 episódio só. Sem completion, vale a regra antiga
   (avanço pequeno conta no dia; salto grande vira bloco;
   filme com datas informadas conta nas datas). */
function resolveActivityKind(item, delta, completion = null, forceKind = null) {
  // Item 60: marcar a temporada inteira de uma vez NUNCA conta
  // no "Hoje" (forceKind "bulk", mesmo temporada de 1–3 eps);
  // episódio marcado um por um conta no dia ("progress").
  if (forceKind === "bulk" || forceKind === "progress") return forceKind;
  if (completion?.when === "now") return "progress";
  if (completion?.when === "past") return "bulk";
  if (item?.media_type === "movie" && item.started_at && item.finished_at) {
    return "bulk";
  }
  return classifyEpisodeDelta(delta);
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
   { key, mediaType, watched, episodes, durationMinutes,
   status, rating } e registros { key, mediaType,
   episodes_delta, minutes, kind, activity_date,
   period_start, period_end }. Devolve o tempo TUDO JUNTO
   (animes + séries + filmes) e também SEPARADO por tipo em
   byType — pedido do Sizau ao abrir séries e filmes. */
function computeWatchStats(items, activities, now = new Date()) {
  const ranges = periodRanges(now);
  const newBucket = () => ({
    byDate: {}, undated: 0, total: 0, unknownDurationItems: 0,
    totalEpisodes: 0, moviesWatched: 0, items: 0,
    ratedCount: 0, ratingSum: 0, byStatus: {},
  });
  const combined = newBucket();
  const byType = { anime: newBucket(), series: newBucket(), movie: newBucket() };

  const activitiesByKey = new Map();
  (activities || []).forEach((row) => {
    if (!activitiesByKey.has(row.key)) activitiesByKey.set(row.key, []);
    activitiesByKey.get(row.key).push(row);
  });

  (items || []).forEach((item) => {
    const bucket = byType[item.mediaType] || byType.anime;
    [combined, bucket].forEach((target) => {
      target.items += 1;
      target.byStatus[item.status] = (target.byStatus[item.status] || 0) + 1;
      target.totalEpisodes += item.episodes || 0;
      if (item.mediaType === "movie" && (item.watched || 0) > 0) target.moviesWatched += 1;
      if (item.rating !== null && item.rating !== undefined) {
        target.ratedCount += 1;
        target.ratingSum += Number(item.rating);
      }
    });
    const rows = activitiesByKey.get(item.key) || [];
    const rowMinutes = (row) => {
      if (row.minutes !== null && row.minutes !== undefined) return Number(row.minutes) || 0;
      return item.durationMinutes ? (row.episodes_delta || 0) * item.durationMinutes : 0;
    };
    const activityMinutes = rows.reduce((sum, row) => sum + rowMinutes(row), 0);
    const itemTotal = item.durationMinutes
      ? (item.watched || 0) * item.durationMinutes
      : null;
    if (itemTotal === null && (item.watched || 0) > 0) {
      combined.unknownDurationItems += 1;
      bucket.unknownDurationItems += 1;
    }

    // Total geral: progresso atual × duração. Se a duração é
    // desconhecida mas há registros com minutos, eles contam.
    const contribution = itemTotal === null ? activityMinutes : itemTotal;
    combined.total += contribution;
    bucket.total += contribution;

    // Se os registros somam mais que o progresso atual (ex.:
    // duração média mudou), escala proporcionalmente para os
    // períodos nunca passarem do total.
    const scale = activityMinutes > 0 && contribution < activityMinutes
      ? contribution / activityMinutes
      : 1;
    let datedOrUndatedFromRows = 0;
    const addDated = (date, minutes) => {
      combined.byDate[date] = (combined.byDate[date] || 0) + minutes;
      bucket.byDate[date] = (bucket.byDate[date] || 0) + minutes;
    };
    const addUndated = (minutes) => {
      combined.undated += minutes;
      bucket.undated += minutes;
    };
    rows.forEach((row) => {
      const minutes = rowMinutes(row) * scale;
      datedOrUndatedFromRows += minutes;
      if (row.kind === "bulk") {
        const spread = distributeBulkMinutes(minutes, row.period_start, row.period_end);
        Object.entries(spread.byDate).forEach(([date, value]) => addDated(date, value));
        addUndated(spread.undated);
      } else if (row.activity_date) {
        addDated(row.activity_date, minutes);
      } else {
        addUndated(minutes);
      }
    });
    // Diferença sem registro (item antigo): só Total, sem data.
    addUndated(Math.max(0, contribution - datedOrUndatedFromRows));
  });

  const finish = (bucket) => {
    const sumRange = ({ start, end }) => Object.entries(bucket.byDate)
      .filter(([date]) => date >= start && date <= end)
      .reduce((sum, [, value]) => sum + value, 0);
    // v28 item 119: uma barra por dia do mês atual, com o
    // tempo registrado naquele dia (sem data fica de fora).
    const monthByDay = [];
    for (let date = ranges.month.start;
         date && date <= ranges.month.end;
         date = addDaysToKey(date, 1)) {
      monthByDay.push({
        date,
        day: Number(date.slice(8, 10)),
        minutes: Math.max(0, bucket.byDate[date] || 0),
      });
    }
    return {
      monthByDay,
      today: Math.max(0, sumRange(ranges.today)),
      week: Math.max(0, sumRange(ranges.week)),
      month: Math.max(0, sumRange(ranges.month)),
      year: Math.max(0, sumRange(ranges.year)),
      total: bucket.total,
      undated: bucket.undated,
      unknownDurationItems: bucket.unknownDurationItems,
      totalEpisodes: bucket.totalEpisodes,
      moviesWatched: bucket.moviesWatched,
      items: bucket.items,
      ratedCount: bucket.ratedCount,
      averageRating: bucket.ratedCount ? bucket.ratingSum / bucket.ratedCount : null,
      byStatus: bucket.byStatus,
    };
  };

  return {
    ...finish(combined),
    byType: {
      anime: finish(byType.anime),
      series: finish(byType.series),
      movie: finish(byType.movie),
    },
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
      `/rest/v1/watch_activity?select=*&user_id=eq.${currentUser().id}&order=created_at.desc&limit=10000`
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

function activityPayload(item, episodes, kind, completion = null) {
  const duration = itemDurationMinutes(item);
  // "Faz tempo" manda nas datas do bloco (podem ser vazias =
  // sem data); nos outros casos valem as datas do item.
  const periodStart = completion?.when === "past"
    ? (completion.startedAt || null)
    : (item.started_at || null);
  const periodEnd = completion?.when === "past"
    ? (completion.finishedAt || null)
    : (item.finished_at || null);
  const hasDates = Boolean(periodStart && periodEnd);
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
    period_start: kind === "bulk" && hasDates ? periodStart : null,
    period_end: kind === "bulk" && hasDates ? periodEnd : null,
  };
}

/* Registra um avanço (ou correção) de episódios. Best-effort:
   nunca quebra o salvamento do item. */
async function recordEpisodeDelta(item, delta, completion = null, forceKind = null) {
  if (!currentUser() || !item?.id || !delta) return;
  if (activityTableAvailable === false) {
    maybeBulkToast(item, delta, completion, forceKind);
    return;
  }
  if (delta < 0) {
    await reduceActivity(item, -delta).catch(() => {});
    return;
  }
  await ensureItemDurations([item]).catch(() => {});
  const kind = resolveActivityKind(item, delta, completion, forceKind);
  try {
    const rows = await restFetch("/rest/v1/watch_activity", {
      method: "POST",
      body: activityPayload(item, delta, kind, completion),
      prefer: "return=representation",
    });
    activityTableAvailable = true;
    if (myActivities && Array.isArray(rows) && rows[0]) myActivities.unshift(rows[0]);
  } catch (error) {
    if (isMissingTableError(error)) activityTableAvailable = false;
    else console.warn("ANIMSTAR: não registrei a atividade", error);
  }
  maybeBulkToast(item, delta, completion, forceKind);
}

/* Salto grande / "faz tempo": avisa e já deixa as datas à mão.
   "Assisti agora" não avisa nada: contou no Hoje, como pedido. */
function maybeBulkToast(item, delta, completion = null, forceKind = null) {
  if (completion?.when === "now") return;
  if (completion?.when === "past") {
    // Quem chamou já mostra o aviso curto ("✓ Já assisti faz
    // tempo."). Sem datas, só abre "+ mais informações" para a
    // pessoa poder informar depois, sem texto gigante (item 117).
    if (!(completion.startedAt && completion.finishedAt)) {
      const key = itemKey(item.media_type, item.source, item.external_id);
      expandedItems.add(key);
      if (currentView === "list") renderMyList();
      if (detailState) renderDetailListArea();
    }
    return;
  }
  if (forceKind === "progress") return;
  if (forceKind !== "bulk" && classifyEpisodeDelta(delta) !== "bulk") return;
  const key = itemKey(item.media_type, item.source, item.external_id);
  expandedItems.add(key);
  if (currentView === "list") renderMyList();
  if (detailState) renderDetailListArea();
  if (item.media_type === "movie") return; // filme não é salto
  showToast(`✓ ${delta} episódios registrados.`);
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
  } catch (error) {
    if (error?.status === 401) { expireSessionAndAskLogin(); return; }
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
      mediaType: item.media_type,
      watched: episodesWatched(item),
      episodes: item.media_type === "movie" ? 0 : episodesWatched(item),
      durationMinutes: itemDurationMinutes(item),
      status: item.status,
      rating: item.rating,
    })),
    activities.map((row) => ({
      key: row.list_item_id,
      mediaType: row.media_type,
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
      `animes + séries + filmes · ${stats.totalEpisodes.toLocaleString("pt-BR")} ${stats.totalEpisodes === 1 ? "episódio" : "episódios"}` +
      (stats.moviesWatched ? ` · ${stats.moviesWatched} ${stats.moviesWatched === 1 ? "filme" : "filmes"}` : "")],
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

  // Gráfico do mês (v28 item 119): barras por dia.
  const monthBox = document.createElement("div");
  monthBox.className = "stats-box stats-month";
  const monthTitle = document.createElement("h3");
  monthTitle.className = "stats-box__title";
  monthTitle.textContent = `📊 ${monthName} dia a dia`;
  monthBox.appendChild(monthTitle);
  if (tableMissing) {
    const note = document.createElement("p");
    note.className = "profile-box__note";
    note.textContent = "O gráfico liga depois da atualização do banco (SQL v3).";
    monthBox.appendChild(note);
  } else {
    const days = stats.monthByDay || [];
    const maxMinutes = Math.max(0, ...days.map((d) => d.minutes));
    const todayKey = localDateKey(now);
    const chart = document.createElement("div");
    chart.className = "month-chart";
    chart.setAttribute("role", "img");
    chart.setAttribute("aria-label",
      `Gráfico de barras de ${monthName}: ${formatWatchTime(stats.month)} registrados no mês`
      + (maxMinutes
        ? `; dia mais forte com ${formatWatchTime(maxMinutes)}.`
        : "; nenhum tempo registrado ainda neste mês."));
    days.forEach(({ date, day, minutes }) => {
      const col = document.createElement("div");
      col.className = `month-chart__col${date === todayKey ? " is-today" : ""}`;
      col.title = `${day} de ${monthName}: ${minutes ? formatWatchTime(minutes) : "sem registro"}`;
      const bar = document.createElement("span");
      bar.className = "month-chart__bar";
      bar.style.height = minutes && maxMinutes
        ? `${Math.max(4, Math.round((minutes / maxMinutes) * 100))}%`
        : "2px";
      const label = document.createElement("span");
      label.className = "month-chart__day";
      label.textContent = String(day);
      col.append(bar, label);
      chart.appendChild(col);
    });
    monthBox.appendChild(chart);
    const note = document.createElement("p");
    note.className = "profile-box__note";
    note.textContent = maxMinutes
      ? `Cada barra é um dia de ${monthName}. Tempo sem data registrada não entra no gráfico.`
      : `Nenhum tempo registrado em ${monthName} ainda. Marque episódios ou um filme e as barras aparecem.`;
    monthBox.appendChild(note);
  }
  content.appendChild(monthBox);

  // Sua constelação em números (v26, item 70): saiu do perfil
  // e mora só aqui — total, por tipo e por pasta.
  const constellation = document.createElement("div");
  constellation.className = "stats-box";
  const constellationTitle = document.createElement("h3");
  constellationTitle.className = "stats-box__title";
  constellationTitle.textContent = "✦ Sua constelação";
  const constellationText = document.createElement("p");
  constellationText.className = "stats-constellation";
  const byTypeCounts = Object.values(MEDIA_TYPES).map(
    (type) => `${type.label}: ${all.filter((i) => i.media_type === type.id).length}`);
  const byStatusCounts = Object.keys(STATUS_LABELS).map(
    (status) => `${STATUS_LABELS[status]}: ${all.filter((i) => i.status === status && !(status === "dropped" && i.media_type === "movie")).length}`);
  constellationText.textContent = all.length
    ? `${all.length} ${all.length === 1 ? "item" : "itens"} na sua constelação · ${byTypeCounts.join(" · ")} · ${byStatusCounts.join(" · ")}`
    : "Sua constelação ainda está vazia — adicione um anime, série ou filme para estrear.";
  constellation.append(constellationTitle, constellationText);
  content.appendChild(constellation);

  // Tempo separado por tipo (animes / séries / filmes), nos
  // mesmos períodos dos cartões — tudo junto acima, separado aqui.
  const byTypeBox = document.createElement("div");
  byTypeBox.className = "stats-box stats-by-type";
  const byTypeTitle = document.createElement("h3");
  byTypeTitle.className = "stats-box__title";
  byTypeTitle.textContent = "Tempo por tipo";
  byTypeBox.appendChild(byTypeTitle);
  const scroll = document.createElement("div");
  scroll.className = "stats-by-type__scroll";
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  ["", "Hoje", "Semana", "Mês", "Ano", "Total"].forEach((label) => {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = document.createElement("tbody");
  const periodCell = (minutes) => (tableMissing ? "—" : formatWatchTime(minutes));
  [
    ["Animes", stats.byType.anime, false],
    ["Séries", stats.byType.series, false],
    ["Filmes", stats.byType.movie, false],
    ["Tudo junto", stats, true],
  ].forEach(([label, values, isTotal]) => {
    const row = document.createElement("tr");
    if (isTotal) row.className = "is-total";
    const th = document.createElement("th");
    th.scope = "row";
    th.textContent = label;
    row.appendChild(th);
    [periodCell(values.today), periodCell(values.week), periodCell(values.month),
     periodCell(values.year), formatWatchTime(values.total)].forEach((value) => {
      const td = document.createElement("td");
      td.textContent = value;
      row.appendChild(td);
    });
    tbody.appendChild(row);
  });
  table.appendChild(tbody);
  scroll.appendChild(table);
  byTypeBox.appendChild(scroll);
  content.appendChild(byTypeBox);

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
      "Para distribuir, informe “Comecei em” e “Terminei em” no título (em “+ mais informações”). Toque no “?” para entender."
    );
  }
  if (stats.unknownDurationItems > 0) {
    notes.push(
      `${stats.unknownDurationItems} ${stats.unknownDurationItems === 1 ? "título ficou" : "títulos ficaram"} fora da soma de tempo porque a fonte não informa a duração do episódio.`
    );
  }
  if (!all.length) {
    notes.push("Sua lista ainda está vazia — adicione um anime, série ou filme e marque o progresso para as estatísticas ganharem vida. ✦");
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
  byStatusTitle.textContent = "Títulos por pasta";
  byStatusBox.appendChild(byStatusTitle);
  const folderHint = document.createElement("p");
  folderHint.className = "profile-box__note";
  folderHint.textContent = "Toque numa pasta para ver os títulos dela.";
  byStatusBox.appendChild(folderHint);
  Object.entries(STATUS_LABELS).forEach(([status, label]) => {
    const folderItems = sortListItemsAlphabetical(
      all.filter((item) => item.status === status && !(status === "dropped" && item.media_type === "movie")),
      (item) => displayTitleForItem(item), (item) => knownSortHintForItem(item)); // A–Z + cronologia
    const button = document.createElement("button");
    button.type = "button";
    button.className = "stats-folder-btn";
    button.setAttribute("aria-expanded", "false");
    const name = document.createElement("span");
    name.textContent = label;
    const count = document.createElement("strong");
    count.textContent = `${folderItems.length} ${folderItems.length === 1 ? "título" : "títulos"} ▾`;
    button.append(name, count);
    const panel = document.createElement("div");
    panel.className = "stats-folder-panel";
    panel.hidden = true;
    if (!folderItems.length) {
      const empty = document.createElement("p");
      empty.className = "profile-box__note";
      empty.textContent = "Nenhum título nesta pasta ainda.";
      panel.appendChild(empty);
    } else {
      const row = document.createElement("div");
      row.className = "recent-row recent-row--wrap";
      folderItems.forEach((item) => {
        const mediaType = MEDIA_TYPES[item.media_type] || MEDIA_TYPES.anime;
        const snapshot = snapshotFromListItem(item);
        const card = document.createElement("button");
        card.type = "button";
        card.className = "recent-card";
        card.setAttribute("aria-label",
          `Ver detalhes de ${item.title_snapshot} (${mediaType.singular})`);
        const poster = createPosterWrap({
          title: item.title_snapshot,
          candidates: snapshot.posterCandidates,
          ageRating: snapshot.ageRating,
          refreshCandidates: posterRefreshFor(snapshot, mediaType),
        });
        lazyAgeBadge(poster, snapshot, mediaType);
        const titleEl = document.createElement("span");
        titleEl.className = "recent-card__title";
        titleEl.textContent = item.title_snapshot;
        const typeEl = document.createElement("span");
        typeEl.className = "recent-card__type";
        typeEl.textContent = mediaType.singular
          + (item.rating !== null && item.rating !== undefined
            ? ` · ★ ${Number(item.rating).toLocaleString("pt-BR")}` : "");
        card.append(poster, titleEl, typeEl);
        card.addEventListener("click", () => openDetail(snapshot, mediaType));
        row.appendChild(card);
      });
      panel.appendChild(row);
      const openList = document.createElement("button");
      openList.type = "button";
      openList.className = "btn btn--ghost btn--small";
      openList.textContent = `Abrir Minha lista em “${label}” →`;
      openList.addEventListener("click", () => {
        listFilter = status;
        listTypeFilter = "all";
        document.querySelectorAll("[data-status-filter]").forEach((other) => {
          const isActive = other.dataset.statusFilter === status;
          other.classList.toggle("is-active", isActive);
          other.setAttribute("aria-pressed", String(isActive));
        });
        document.querySelectorAll("[data-type-filter]").forEach((other) => {
          const isActive = other.dataset.typeFilter === "all";
          other.classList.toggle("is-active", isActive);
          other.setAttribute("aria-pressed", String(isActive));
        });
        navigateTo({ name: "list" });
      });
      panel.appendChild(openList);
    }
    button.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      button.setAttribute("aria-expanded", String(!panel.hidden));
      count.textContent = `${folderItems.length} ${folderItems.length === 1 ? "título" : "títulos"} ${panel.hidden ? "▾" : "▴"}`;
    });
    byStatusBox.append(button, panel);
  });
  const summaryBox = document.createElement("div");
  summaryBox.className = "stats-box";
  const summaryTitle = document.createElement("h3");
  summaryTitle.className = "stats-box__title";
  summaryTitle.textContent = "Resumo da constelação";
  summaryBox.appendChild(summaryTitle);
  const summaryLines = [
    ["Na lista", `${all.length} (${stats.byType.anime.items} animes · ${stats.byType.series.items} séries · ${stats.byType.movie.items} filmes)`],
    ["Episódios vistos", stats.totalEpisodes.toLocaleString("pt-BR")],
    ["Filmes assistidos", String(stats.moviesWatched)],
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

  // Avaliações separadas por tipo (clicáveis) + gêneros.
  const normalized = normalizedMyItems(activities);
  const ratingsGenres = document.createElement("div");
  ratingsGenres.className = "stats-extras";
  ratingsGenres.append(buildRatingAveragesBox(normalized),
    buildTopGenresBox(normalized, { limit: 5, expandable: true }));
  content.appendChild(ratingsGenres);

  // Tempo por anime (o bloco que morava no perfil).
  const watchBox = document.createElement("div");
  watchBox.className = "watch-time stats-watch";
  content.appendChild(watchBox);
  renderWatchTime(watchBox);
  applyPendingScroll();
}


/* ============================================================
   v22 — Ranking top 5, favoritos e temporadas marcáveis
   (itens 57–60; item 59 foi tirar o Zoro que atravessava)
   ============================================================ */

/* ---------- 57. Ranking de tempo assistido (top 5) ----------
   Só entra quem ligou "Aparecer no ranking" no perfil
   (profiles.show_in_ranking, padrão desligado). Quem filtra é
   o banco: a função watch_time_ranking (SQL v10) só devolve
   quem optou, já ordenado — o site nunca enumera usuários nem
   expõe o tempo de quem não quis aparecer. Antes do SQL v10,
   a seção simplesmente não aparece na home. */
let rankingLoaded = false;
let rankingLoading = false;


/* Conquista da semana (v27, item 107): medalha temporária de
   quem mais assistiu na semana passada (segunda a domingo),
   só entre quem ligou "Aparecer no ranking". O banco apura e
   avisa o vencedor no sininho; antes do SQL v15, nada aparece. */
async function appendWeeklyChampion(content) {
  try {
    const path = "/rest/v1/rpc/ensure_weekly_champion";
    const options = { method: "POST", body: {} };
    const data = currentUser()
      ? await restFetch(path, options)
      : await supabaseFetch(path, options);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.champion_username || !content.isConnected) return;
    const line = document.createElement("p");
    line.className = "weekly-champion";
    const isMe = currentUser() && row.champion_user_id === currentUser().id;
    line.textContent = `🏅 Estrela da semana passada: `
      + `${row.champion_display_name || row.champion_username} `
      + `(@${row.champion_username})${isMe ? " — é você!" : ""} `
      + `· ${formatWatchTime(Number(row.champion_minutes) || 0)} na semana`;
    content.appendChild(line);
  } catch { /* pré-SQL v15: sem linha, sem erro na home */ }
}

async function loadRanking() {
  const section = document.getElementById("ranking");
  const content = document.getElementById("ranking-conteudo");
  if (!section || !content || rankingLoaded || rankingLoading) return;
  rankingLoading = true;
  try {
    const path = "/rest/v1/rpc/watch_time_ranking";
    const options = { method: "POST", body: {} };
    const data = currentUser()
      ? await restFetch(path, options)
      : await supabaseFetch(path, options);
    const rows = Array.isArray(data) ? data : [];
    // Item 61: a própria colocação, mesmo fora do top 5.
    // Antes do SQL v11 a função não existe: myPosition fica
    // null e o top 5 segue igual, sem aviso feio.
    let myPosition = null;
    if (currentUser()) {
      try {
        myPosition = await restFetch("/rest/v1/rpc/my_ranking_position", {
          method: "POST", body: {},
        });
      } catch { myPosition = null; }
    }
    rankingLoaded = true;
    content.replaceChildren();
    if (!rows.length) {
      const box = document.createElement("div");
      box.className = "state__box ranking-empty";
      const text = document.createElement("p");
      text.textContent =
        "Ninguém entrou no ranking ainda. Quer ser a primeira estrela? "
        + "Ligue “Aparecer no ranking” no seu perfil — só entra quem escolher.";
      box.appendChild(text);
      if (currentUser()) {
        const go = document.createElement("button");
        go.type = "button";
        go.className = "btn btn--ghost btn--small";
        go.textContent = "Ir para o meu perfil";
        go.addEventListener("click", openProfile);
        box.appendChild(go);
      }
      content.appendChild(box);
      content.appendChild(buildRankingActions());
      appendWeeklyChampion(content);
      return;
    }
    const medals = ["🥇", "🥈", "🥉"];
    const list = document.createElement("ol");
    list.className = "ranking-list";
    rows.slice(0, 5).forEach((row, index) => {
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      const isMe = currentUser() && row.user_id === currentUser().id;
      button.className = `ranking-row ranking-row--${index + 1}${isMe ? " is-me" : ""}`;
      const profile = {
        id: row.user_id,
        username: row.username,
        display_name: row.display_name,
        avatar_url: row.avatar_url,
      };
      const name = personDisplayName(profile);
      const minutes = Number(row.minutes) || 0;
      button.setAttribute("aria-label",
        `${index + 1}º lugar: ${name} (@${row.username}), ${formatWatchTime(minutes)} assistidos.${isMe ? " É você." : ""} Ver perfil.`);
      const pos = document.createElement("span");
      pos.className = "ranking-row__pos";
      pos.textContent = medals[index] || `${index + 1}º`;
      const texts = document.createElement("span");
      texts.className = "ranking-row__texts";
      const nameEl = document.createElement("span");
      nameEl.className = "ranking-row__name";
      nameEl.textContent = name;
      nameEl.appendChild(createLevelEmoji(row.user_id, levelInfoFromMinutes(minutes)));
      const usernameEl = document.createElement("span");
      usernameEl.className = "ranking-row__username";
      usernameEl.textContent = `@${row.username}`;
      texts.append(nameEl, usernameEl);
      const time = document.createElement("span");
      time.className = "ranking-row__time";
      const strong = document.createElement("strong");
      strong.textContent = formatWatchTime(minutes);
      const sub = document.createElement("span");
      const hours = Math.floor(minutes / 60);
      sub.textContent = hours >= 24
        ? `${hours.toLocaleString("pt-BR")} horas de tela`
        : "tempo assistido";
      time.append(strong, sub);
      button.append(pos, createAvatarFor(profile, name, "avatar--small"), texts);
      if (isMe) {
        const badge = document.createElement("span");
        badge.className = "ranking-me-badge";
        badge.textContent = "você";
        button.appendChild(badge);
      }
      button.appendChild(time);
      button.addEventListener("click", () => openPublicProfile(row.username));
      li.appendChild(button);
      list.appendChild(li);
    });
    content.appendChild(list);
    const myLine = buildMyRankingPosition(myPosition);
    if (myLine) content.appendChild(myLine);
    const note = document.createElement("p");
    note.className = "profile-box__note";
    note.textContent =
      "Só aparece aqui quem ligou “Aparecer no ranking” no próprio perfil. "
      + "O tempo é a estimativa das Estatísticas (episódios × duração média).";
    content.appendChild(note);
    content.appendChild(buildRankingActions());
    appendWeeklyChampion(content);
  } catch {
    // SQL v10 ainda não rodado (ou rede falhou): sem ranking por
    // enquanto, sem aviso feio na home e sem inventar lista.
    section.hidden = true;
  } finally {
    rankingLoading = false;
  }
}

/* Item 61: linha com a colocação da própria pessoa.
   - optou e tem posição: "Você está em 12º lugar de 34…"
     (também quando está no top 5, reforçando a conquista);
   - optou mas ainda não tem tempo: explica que entra quando
     marcar algo como assistido;
   - não optou: convite discreto para ligar no perfil;
   - visitante ou pré-SQL v11: nada (sem inventar número). */
function buildMyRankingPosition(myPosition) {
  if (!currentUser() || !myPosition || typeof myPosition !== "object") {
    return null;
  }
  const box = document.createElement("div");
  box.className = "ranking-my-position";
  if (!myPosition.opted_in) {
    const text = document.createElement("span");
    text.textContent =
      "Você ainda não está no ranking. Ligue “Aparecer no ranking” "
      + "no seu perfil para disputar e ver sua colocação.";
    const go = document.createElement("button");
    go.type = "button";
    go.className = "btn btn--ghost btn--small";
    go.textContent = "Ir para o meu perfil";
    go.addEventListener("click", openProfile);
    box.append(text, go);
    return box;
  }
  const position = Number(myPosition.position);
  const total = Number(myPosition.total_participants) || 0;
  if (!Number.isInteger(position) || position < 1) {
    box.textContent =
      "Você ligou “Aparecer no ranking” ✦ Marque algo como assistido "
      + "e sua colocação aparece aqui.";
    return box;
  }
  const strong = document.createElement("strong");
  strong.textContent = `${position.toLocaleString("pt-BR")}º lugar`;
  box.append(
    position <= 5 ? "🏆 Você está no top 5: " : "🏆 Sua colocação: ",
    strong,
    total > position
      ? ` de ${total.toLocaleString("pt-BR")} pessoas no ranking.`
      : " no ranking."
  );
  return box;
}

/* Atalhos para o Crossover e a Calçada da Fama, junto do
   ranking da página inicial (também estão no menu ☰). */
function buildRankingActions() {
  const actions = document.createElement("div");
  actions.className = "ranking-actions";
  const game = document.createElement("button");
  game.type = "button";
  game.className = "btn btn--cyan btn--small";
  game.textContent = "🎮 Jogar Crossover";
  game.addEventListener("click", () => navigateTo({ name: "crossover" }));
  const hall = document.createElement("button");
  hall.type = "button";
  hall.className = "btn btn--ghost btn--small";
  hall.textContent = "⭐ Calçada da Fama";
  hall.addEventListener("click", () => navigateTo({ name: "hall" }));
  actions.append(game, hall);
  return actions;
}

/* ---------- 58. Favoritos do perfil (5 vagas) ----------
   Estilo Letterboxd: 5 capas em destaque no perfil, qualquer
   tipo misturado. Guardados em profile_favorites (SQL v10)
   com snapshot de título/capa, para aparecerem mesmo se o
   título sair da lista. A leitura segue a privacidade da
   lista (quem garante é o RLS): lista pública = favoritos
   públicos; só amigos = só amigos; privada = só a pessoa. */
let myFavorites = null; // null = ainda não buscou; [] = buscou
let favoritesAvailable = null; // null = não sabemos; false = sem SQL v10
let favoritePickerSlot = null;

function favoriteSnapshot(favorite) {
  return {
    externalId: String(favorite.external_id),
    title: favorite.title_snapshot,
    poster: favorite.poster_url || null,
    posterCandidates: favorite.poster_url ? [favorite.poster_url] : [],
    metaLoaded: false,
  };
}

async function fetchFavorites(userId) {
  try {
    const rows = await publicRestFetch(
      `/rest/v1/profile_favorites?select=*&user_id=eq.${userId}&order=slot.asc`
    );
    favoritesAvailable = true;
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    if (isMissingTableError(error)) favoritesAvailable = false;
    return null;
  }
}

function buildFavoritesBox(favorites, { own = false } = {}) {
  const box = document.createElement("div");
  box.className = "profile-box";
  const title = document.createElement("h3");
  title.className = "profile-box__title";
  title.textContent = "⭐ Favoritos";
  box.appendChild(title);

  if (favorites === null) {
    const note = document.createElement("p");
    note.className = "profile-box__note";
    note.textContent = favoritesAvailable === false
      ? (own
        ? "✦ Os favoritos estão quase lá! Eles ligam depois da atualização do banco (SQL v10) — aí você escolhe suas 5 capas em destaque."
        : "Os favoritos aparecem depois da atualização do banco (SQL v10).")
      : "Não consegui carregar os favoritos agora. Verifique sua internet e abra o perfil de novo.";
    box.appendChild(note);
    return box;
  }

  const bySlot = new Map(favorites.map((fav) => [Number(fav.slot), fav]));
  if (!own && !bySlot.size) {
    const note = document.createElement("p");
    note.className = "profile-box__note";
    note.textContent = "Nenhum favorito em destaque por aqui ainda.";
    box.appendChild(note);
    return box;
  }

  const row = document.createElement("div");
  row.className = "favorites-row";
  // v29 item 128: escadinha — o nº 1 é o maior e vai
  // diminuindo até o nº 5 (larguras no CSS, sem estourar
  // a tela do celular).
  for (let slot = 1; slot <= 5; slot += 1) {
    const favorite = bySlot.get(slot);
    const cell = document.createElement("div");
    cell.className = `favorite-slot favorite-slot--${slot}`;
    cell.dataset.slot = String(slot);
    const rank = document.createElement("span");
    rank.className = "favorite-slot__rank";
    rank.textContent = `nº ${slot}`;
    cell.appendChild(rank);
    if (favorite) {
      const mediaType = MEDIA_TYPES[favorite.media_type] || MEDIA_TYPES.anime;
      const snapshot = favoriteSnapshot(favorite);
      const card = document.createElement("button");
      card.type = "button";
      card.className = "favorite-slot__card recent-card";
      card.setAttribute("aria-label",
        `Ver detalhes de ${favorite.title_snapshot} (${mediaType.singular})`);
      const poster = createPosterWrap({
        title: favorite.title_snapshot,
        candidates: snapshot.posterCandidates,
        refreshCandidates: posterRefreshFor(snapshot, mediaType),
      });
      const name = document.createElement("span");
      name.className = "recent-card__title";
      name.textContent = favorite.title_snapshot;
      const type = document.createElement("span");
      type.className = "recent-card__type";
      type.textContent = mediaType.singular;
      card.append(poster, name, type);
      card.addEventListener("click", () => openDetail(snapshot, mediaType));
      cell.appendChild(card);
      if (own) {
        const actions = document.createElement("div");
        actions.className = "favorite-slot__actions";
        const makeBtn = (label, aria, handler, disabled = false) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = label;
          btn.setAttribute("aria-label", aria);
          btn.disabled = disabled;
          btn.addEventListener("click", handler);
          return btn;
        };
        actions.append(
          makeBtn("←", `Mover ${favorite.title_snapshot} para a vaga anterior`,
            () => moveFavorite(slot, slot - 1), slot === 1),
          makeBtn("→", `Mover ${favorite.title_snapshot} para a próxima vaga`,
            () => moveFavorite(slot, slot + 1), slot === 5),
          makeBtn("Trocar", `Trocar o favorito da vaga ${slot}`,
            () => openFavoritePicker(slot)),
          makeBtn("Remover", `Remover ${favorite.title_snapshot} dos favoritos`,
            () => removeFavorite(slot)),
        );
        cell.appendChild(actions);
      }
    } else if (own) {
      const empty = document.createElement("button");
      empty.type = "button";
      empty.className = "favorite-slot__empty";
      empty.textContent = "＋ Escolher favorito";
      empty.setAttribute("aria-label", `Escolher o favorito da vaga ${slot}`);
      empty.addEventListener("click", () => openFavoritePicker(slot));
      cell.appendChild(empty);
    }
    row.appendChild(cell);
  }
  box.appendChild(row);
  const note = document.createElement("p");
  note.className = "profile-box__note";
  note.textContent = own
    ? "Suas 5 capas em destaque em escadinha: o nº 1 é o maior. Misture anime, série e filme; use as setinhas para ordenar. Quem vê segue a privacidade da sua lista."
    : "As 5 capas favoritas desta pessoa em escadinha: o nº 1 é o maior, misturando anime, série e filme.";
  box.appendChild(note);
  return box;
}

async function renderOwnFavorites() {
  const box = document.getElementById("perfil-favoritos");
  if (!box || !currentUser()) return;
  if (myFavorites === null) {
    myFavorites = await fetchFavorites(currentUser().id);
    if (currentView !== "profile") return;
  }
  box.replaceChildren(buildFavoritesBox(myFavorites, { own: true }));
}

function favoritePayload(slot, candidate) {
  return {
    user_id: currentUser().id,
    slot,
    media_type: candidate.mediaTypeId,
    source: MEDIA_TYPES[candidate.mediaTypeId].source,
    external_id: String(candidate.snapshot.externalId),
    title_snapshot: String(candidate.snapshot.title || "").slice(0, 500),
    // O banco só aceita capa https:// nos favoritos; uma capa
    // http:// rara vira vaga sem capa em vez de erro ao salvar.
    poster_url: isStableImageUrl(candidate.snapshot.poster)
      && candidate.snapshot.poster.startsWith("https://")
      && candidate.snapshot.poster.length <= 2000
      ? candidate.snapshot.poster : null,
  };
}

async function saveFavorite(slot, candidate) {
  // A função do banco troca a vaga e move o título de outra vaga
  // numa transação só: um título nunca ocupa duas vagas e uma
  // falha no meio não apaga o favorito que já estava lá.
  const payload = favoritePayload(slot, candidate);
  const row = await restFetch("/rest/v1/rpc/set_profile_favorite", {
    method: "POST",
    body: {
      p_slot: payload.slot,
      p_media_type: payload.media_type,
      p_source: payload.source,
      p_external_id: payload.external_id,
      p_title_snapshot: payload.title_snapshot,
      p_poster_url: payload.poster_url,
    },
  });
  favoritesAvailable = true;
  return Array.isArray(row) ? row[0] : row;
}

async function refreshMyFavorites() {
  myFavorites = await fetchFavorites(currentUser().id);
  if (currentView === "profile") renderOwnFavorites();
}

async function removeFavorite(slot) {
  try {
    await restFetch(
      `/rest/v1/profile_favorites?user_id=eq.${currentUser().id}&slot=eq.${slot}`,
      { method: "DELETE" }
    );
    await refreshMyFavorites();
    showToast("✓ Favorito removido.");
  } catch (error) {
    console.error("ANIMSTAR: falha ao remover favorito", error);
    showToast("Não consegui remover agora. Verifique sua internet e tente de novo.");
  }
}

async function moveFavorite(fromSlot, toSlot) {
  if (toSlot < 1 || toSlot > 5) return;
  const from = (myFavorites || []).find((fav) => Number(fav.slot) === fromSlot);
  if (!from) return;
  try {
    // Troca de vagas numa transação só no banco (SQL v10): se algo
    // falhar no meio, nenhuma das duas capas some.
    await restFetch("/rest/v1/rpc/move_profile_favorite", {
      method: "POST",
      body: { p_from_slot: fromSlot, p_to_slot: toSlot },
    });
    favoritesAvailable = true;
    await refreshMyFavorites();
  } catch (error) {
    console.error("ANIMSTAR: falha ao mover favorito", error);
    await refreshMyFavorites().catch(() => {});
    showToast("Não consegui mover agora. Verifique sua internet e tente de novo.");
  }
}

/* Seletor de favorito: da própria lista (busca filtra) ou do
   catálogo (Kitsu/TMDB), para a vaga escolhida. */
function openFavoritePicker(slot) {
  favoritePickerSlot = slot;
  document.getElementById("favorites-title").textContent =
    `Escolher favorito · vaga ${slot} de 5`;
  document.getElementById("favorites-search").value = "";
  renderFavoriteCandidates("");
  openModal("favorites");
  setTimeout(() =>
    document.getElementById("favorites-search").focus({ preventScroll: true }), 50);
}

function closeFavoritePicker() {
  favoritePickerSlot = null;
  closeModal("favorites");
}

function favoriteCandidateCard(candidate) {
  const mediaType = MEDIA_TYPES[candidate.mediaTypeId];
  const button = document.createElement("button");
  button.type = "button";
  button.className = "recent-card";
  button.setAttribute("aria-label",
    `Colocar ${candidate.snapshot.title} (${mediaType.singular}) na vaga ${favoritePickerSlot}`);
  const poster = createPosterWrap({
    title: candidate.snapshot.title,
    candidates: candidate.snapshot.posterCandidates
      || (candidate.snapshot.poster ? [candidate.snapshot.poster] : []),
    refreshCandidates: posterRefreshFor(candidate.snapshot, mediaType),
  });
  const name = document.createElement("span");
  name.className = "recent-card__title";
  name.textContent = candidate.snapshot.title;
  const type = document.createElement("span");
  type.className = "recent-card__type";
  type.textContent = mediaType.singular;
  button.append(poster, name, type);
  button.addEventListener("click", async () => {
    const slot = favoritePickerSlot;
    button.disabled = true;
    try {
      await saveFavorite(slot, candidate);
      closeFavoritePicker();
      await refreshMyFavorites();
      showToast(`⭐ “${candidate.snapshot.title}” entrou nos seus favoritos!`);
    } catch (error) {
      console.error("ANIMSTAR: falha ao salvar favorito", error);
      button.disabled = false;
      showToast(isMissingTableError(error)
        ? "✦ Os favoritos ligam depois da atualização do banco (SQL v10)."
        : "Não consegui salvar o favorito agora. Tente de novo.");
    }
  });
  return button;
}

function renderFavoriteCandidates(term, catalogCandidates = null) {
  const content = document.getElementById("favorites-content");
  const note = document.getElementById("favorites-note");
  content.replaceChildren();
  const clean = String(term || "").trim().toLowerCase();
  let candidates;
  if (catalogCandidates) {
    candidates = catalogCandidates;
    note.textContent = candidates.length
      ? "Resultados do catálogo — toque para colocar na vaga."
      : "Nada encontrado no catálogo com esse nome. Confira a escrita ou troque o tipo.";
  } else {
    candidates = [...myItems.values()]
      .filter((item) => !clean
        || item.title_snapshot.toLowerCase().includes(clean))
      .sort((a, b) => a.title_snapshot.localeCompare(b.title_snapshot, "pt-BR"))
      .slice(0, 60)
      .map((item) => ({
        mediaTypeId: item.media_type,
        snapshot: snapshotFromListItem(item),
      }));
    note.textContent = myItems.size
      ? "Da sua lista — toque para colocar na vaga. Para um título que ainda não está na lista, busque no catálogo."
      : "Sua lista está vazia: busque um título no catálogo aqui em cima para estrear os favoritos.";
    if (clean && !candidates.length) {
      note.textContent =
        "Nada na sua lista com esse nome. Toque em “Buscar no catálogo” para procurar fora dela.";
    }
  }
  if (!candidates.length) return;
  const grid = document.createElement("div");
  grid.className = "favorites-picker__grid";
  candidates.forEach((candidate) =>
    grid.appendChild(favoriteCandidateCard(candidate)));
  content.appendChild(grid);
}

async function searchFavoriteCatalog() {
  const term = document.getElementById("favorites-search").value.trim();
  const typeId = document.getElementById("favorites-type").value;
  const mediaType = MEDIA_TYPES[typeId] || MEDIA_TYPES.anime;
  const content = document.getElementById("favorites-content");
  if (!term) {
    showToast("Digite o nome do título para buscar no catálogo.");
    return;
  }
  content.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "comments__note";
  loading.textContent = `Buscando “${term}” em ${mediaType.label.toLowerCase()}…`;
  content.appendChild(loading);
  try {
    const entries = await mediaType.fetchItems(mediaType.buildSearchParams(term));
    renderFavoriteCandidates(term,
      (entries || []).slice(0, 24).map((entry) => ({
        mediaTypeId: mediaType.id,
        snapshot: entrySnapshot(entry, mediaType),
      })));
  } catch (error) {
    console.error("ANIMSTAR: falha na busca do seletor de favoritos", error);
    renderFavoriteCandidates(term, []);
  }
}

function setupFavorites() {
  document.getElementById("people-close")
    .addEventListener("click", () => closeModal("people"));
  document.getElementById("people-modal")
    .addEventListener("click", (event) => {
      if (event.target.id === "people-modal") closeModal("people");
    });
  document.getElementById("favorites-close")
    .addEventListener("click", closeFavoritePicker);
  document.getElementById("favorites-modal")
    .addEventListener("click", (event) => {
      if (event.target.id === "favorites-modal") closeFavoritePicker();
    });
  document.getElementById("favorites-search")
    .addEventListener("input", (event) => renderFavoriteCandidates(event.target.value));
  document.getElementById("favorites-search")
    .addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        searchFavoriteCatalog();
      }
    });
  document.getElementById("favorites-catalog-btn")
    .addEventListener("click", searchFavoriteCatalog);
}

/* ---------- 60. Temporadas e episódios marcáveis ----------
   Na página da série, cada temporada expande com os episódios
   (TMDB) para marcar um por um, e tem botão para marcar a
   temporada inteira. Temporadas independentes: marcar a 6ª
   sem a 1ª conta só a 6ª no tempo/estatísticas/conquistas.
   Regra do Sizau: temporada inteira de uma vez NÃO conta no
   "Hoje" (forceKind "bulk"); episódio um por um conta no dia
   (forceKind "progress"). */
const expandedSeasons = new Set(); // "externalId:temporada"
const seasonEpisodesCache = new Map(); // "externalId:temporada" → episódios
let seasonMarkBusy = false;
let watchedEpisodesProbePromise = null;

/* Descobre se a coluna watched_episodes já existe (SQL v10)
   mesmo quando a lista está vazia e select=* não trouxe linha
   nenhuma para olhar. Sem isto, marcar o primeiro episódio
   antes do SQL adicionaria a série à lista e só depois falharia. */
async function probeWatchedEpisodesColumn() {
  if (watchedEpisodesColumnAvailable !== null) {
    return watchedEpisodesColumnAvailable;
  }
  if (!currentUser()) return null;
  if (!watchedEpisodesProbePromise) {
    watchedEpisodesProbePromise = (async () => {
      try {
        await restFetch(
          `/rest/v1/user_list_items?select=watched_episodes&user_id=eq.${currentUser().id}&limit=1`
        );
        watchedEpisodesColumnAvailable = true;
      } catch (error) {
        if (isMissingColumnError(error)) {
          watchedEpisodesColumnAvailable = false;
        }
      } finally {
        watchedEpisodesProbePromise = null;
      }
      return watchedEpisodesColumnAvailable;
    })();
  }
  return watchedEpisodesProbePromise;
}

async function ensureSeasonMarkingAvailable() {
  if (!currentUser()) return true; // visitante cai no convite de login
  const available = await probeWatchedEpisodesColumn();
  if (available === false) {
    renderDetailSeasons();
    showToast("✦ Marcar por temporada liga após o SQL v10.");
    return false;
  }
  return true;
}

function detailSeriesItem() {
  if (!detailState || detailState.mediaType.id !== "series") return null;
  return myItems.get(itemKey("series", "tmdb", detailState.snapshot.externalId)) || null;
}

async function fetchSeasonEpisodes(externalId, seasonNumber) {
  const key = `${externalId}:${seasonNumber}`;
  if (seasonEpisodesCache.has(key)) return seasonEpisodesCache.get(key);
  const data = await tmdbFetch(
    `tv/${encodeURIComponent(externalId)}/season/${seasonNumber}`);
  const episodes = (data.episodes || []).map((episode) => ({
    number: Number(episode.episode_number),
    name: episode.name || `Episódio ${episode.episode_number}`,
    runtime: Number(episode.runtime) > 0 ? Number(episode.runtime) : null,
    airDate: episode.air_date || null,
  })).filter((episode) => Number.isInteger(episode.number) && episode.number >= 1)
    .sort((a, b) => a.number - b.number);
  seasonEpisodesCache.set(key, episodes);
  return episodes;
}

/* Aplica um novo mapa de episódios marcados ao item: status,
   temporada/episódio atuais e datas acompanham, sem dupla
   contagem (episodesWatched lê o mapa). */
async function applyWatchedMap(item, map, forceKind, detail) {
  const counts = detail?.seasonCounts?.length
    ? detail.seasonCounts : itemSeasonCounts(item);
  const clean = normalizeWatchedMap(map, counts);
  const marked = countWatchedMap(clean);
  const total = detail?.totalEpisodes || item.total_episodes
    || (counts?.length ? counts.reduce((sum, n) => sum + (Number(n) || 0), 0) : null);
  const furthest = furthestFromMap(clean);
  const beforeMarked = episodesWatched(item);
  const increasing = marked > beforeMarked;
  const patch = {
    watched_episodes: clean,
    current_season: furthest.season,
    current_episode: furthest.episode,
  };
  if (counts?.length && !item.season_counts) patch.season_counts = counts;
  if (detail?.totalSeasons && !item.total_seasons) {
    patch.total_seasons = detail.totalSeasons;
  }
  if (detail?.totalEpisodes && !item.total_episodes) {
    patch.total_episodes = detail.totalEpisodes;
  }
  if (total && marked >= total) {
    patch.status = "completed";
    // Só o episódio marcado um por um data o término como hoje.
    // Temporada inteira em bloco não inventa data (regra do Hoje).
    if (item.status !== "completed" && forceKind === "progress") {
      patch.finished_at = localDateKey(new Date());
    }
  } else if (marked > 0) {
    // Marcar algo novo volta para Assistindo; só desmarcar não
    // ressuscita série dropada nem muda Quero ver à toa.
    patch.status = increasing || item.status === "completed"
      ? "watching" : item.status;
    if (item.status === "completed") patch.finished_at = null;
  } else {
    patch.status = "want";
    if (item.status === "completed") patch.finished_at = null;
  }
  return updateListItem(item, patch, { forceKind, requireWatchedMap: true });
}

async function ensureDetailSeriesItem() {
  const existing = detailSeriesItem();
  if (existing) return existing;
  if (!currentUser()) {
    openAuthModal("login",
      "Entre ou crie sua conta grátis para marcar episódios e guardar seu progresso.");
    return null;
  }
  const { snapshot, mediaType } = detailState;
  const saved = await addSnapshotToList(snapshot, mediaType, "watching");
  showToast("✓ Na lista: Assistindo.");
  return saved;
}

async function markSeasonEpisode(seasonNumber, episodeNumber) {
  if (seasonMarkBusy || !detailState) return;
  seasonMarkBusy = true;
  try {
    if (!(await ensureSeasonMarkingAvailable())) return;
    const item = await ensureDetailSeriesItem();
    if (!item) return;
    const map = toggleEpisodeInMap(itemWatchedMap(item), seasonNumber, episodeNumber);
    const wasMarked = (itemWatchedMap(item)[String(seasonNumber)] || [])
      .includes(episodeNumber);
    const ok = await applyWatchedMap(item, map, "progress", detailState.detail);
    if (ok) {
      showToast(wasMarked
        ? `Episódio ${episodeNumber} da temporada ${seasonNumber} desmarcado.`
        : `✓ T${seasonNumber} E${episodeNumber} assistido.`);
    }
  } catch (error) {
    console.error("ANIMSTAR: falha ao marcar episódio", error);
    showToast("Não consegui marcar agora. Verifique sua internet e tente de novo.");
  } finally {
    seasonMarkBusy = false;
    renderDetailSeasons();
  }
}

async function markWholeSeason(season) {
  if (seasonMarkBusy || !detailState) return;
  seasonMarkBusy = true;
  try {
    if (!(await ensureSeasonMarkingAvailable())) return;
    const item = await ensureDetailSeriesItem();
    if (!item) return;
    const current = itemWatchedMap(item);
    const markedHere = (current[String(season.number)] || []).length;
    const allWatched = season.episodeCount > 0
      && markedHere >= season.episodeCount;
    const map = setSeasonInMap(
      current, season.number, season.episodeCount, !allWatched);
    // Temporada inteira de uma vez: bloco, nunca "Hoje".
    const ok = await applyWatchedMap(item, map, "bulk", detailState.detail);
    if (ok && !allWatched) {
      showToast(`✓ ${season.name} marcada como assistida.`);
    } else if (ok) {
      showToast(`${season.name} desmarcada.`);
    }
  } catch (error) {
    console.error("ANIMSTAR: falha ao marcar temporada", error);
    showToast("Não consegui marcar agora. Verifique sua internet e tente de novo.");
  } finally {
    seasonMarkBusy = false;
    renderDetailSeasons();
  }
}

function renderDetailSeasons() {
  const box = document.getElementById("detalhes-temporadas");
  if (!box || !detailState || detailState.mediaType.id !== "series") return;
  const detail = detailState.detail;
  if (!detail?.seasons?.length) return;
  const item = detailSeriesItem();
  const map = item ? itemWatchedMap(item) : {};
  const preSql = watchedEpisodesColumnAvailable === false;

  box.replaceChildren();
  const title = document.createElement("h3");
  title.className = "detail__subtitle";
  title.textContent = "Temporadas";
  box.appendChild(title);
  const hint = document.createElement("p");
  hint.className = "detail__source-note";
  hint.textContent = preSql
    ? "✦ Marcar episódios por temporada liga depois da atualização do banco (SQL v10). Por enquanto, dá para expandir e ver os episódios."
    : "Expanda uma temporada para marcar episódio por episódio, ou marque a temporada inteira de uma vez. "
      + "As temporadas são independentes — viu só a 6ª? Marque só ela. "
      + "Temporada marcada de uma vez não conta no “Hoje” das Estatísticas.";
  box.appendChild(hint);
  if (!item && currentUser() && !preSql) {
    const note = document.createElement("p");
    note.className = "detail__source-note";
    note.textContent = "Marcar um episódio ou temporada adiciona a série à sua lista como Assistindo.";
    box.appendChild(note);
  }

  detail.seasons.forEach((season) => {
    const key = `${detailState.snapshot.externalId}:${season.number}`;
    const markedHere = (map[String(season.number)] || []).length;
    const allWatched = season.episodeCount > 0
      && markedHere >= season.episodeCount;
    const block = document.createElement("div");
    block.className = "season-block";
    if (expandedSeasons.has(key)) block.classList.add("is-open");

    const head = document.createElement("div");
    head.className = "season-block__head";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "season-block__toggle";
    toggle.setAttribute("aria-expanded", String(expandedSeasons.has(key)));
    toggle.setAttribute("aria-label",
      `${expandedSeasons.has(key) ? "Recolher" : "Expandir"} ${season.name} para ver os episódios`);
    const chevron = document.createElement("span");
    chevron.className = "season-block__chevron";
    chevron.textContent = "›";
    chevron.setAttribute("aria-hidden", "true");
    const name = document.createElement("span");
    name.className = "season-block__name";
    name.textContent = season.name
      + (season.airDate ? ` · ${season.airDate.slice(0, 4)}` : "");
    const meta = document.createElement("span");
    meta.className = "season-block__meta";
    meta.textContent = markedHere
      ? `${markedHere}/${season.episodeCount} eps`
      : `${season.episodeCount} ${season.episodeCount === 1 ? "episódio" : "episódios"}`;
    toggle.append(chevron, name, meta);
    toggle.addEventListener("click", () => {
      if (expandedSeasons.has(key)) expandedSeasons.delete(key);
      else expandedSeasons.add(key);
      renderDetailSeasons();
    });

    const mark = document.createElement("button");
    mark.type = "button";
    mark.className = `season-block__mark${allWatched ? " is-done" : ""}`;
    mark.textContent = allWatched ? "✓ Assistida" : "Marcar temporada";
    mark.disabled = preSql || !season.episodeCount;
    mark.setAttribute("aria-label", allWatched
      ? `Desmarcar a ${season.name} inteira`
      : `Marcar a ${season.name} inteira como assistida`);
    mark.addEventListener("click", () => markWholeSeason(season));
    head.append(toggle, mark);
    block.appendChild(head);

    if (season.episodeCount > 0 && markedHere > 0) {
      const bar = document.createElement("div");
      bar.className = "season-block__bar";
      bar.setAttribute("aria-hidden", "true");
      const fill = document.createElement("span");
      fill.style.width =
        `${Math.min(100, Math.round((markedHere / season.episodeCount) * 100))}%`;
      bar.appendChild(fill);
      block.appendChild(bar);
    }

    if (expandedSeasons.has(key)) {
      const list = document.createElement("ul");
      list.className = "season-episodes";
      const loading = document.createElement("li");
      loading.className = "season-episodes__note";
      loading.textContent = "Buscando os episódios…";
      list.appendChild(loading);
      block.appendChild(list);
      fetchSeasonEpisodes(detailState.snapshot.externalId, season.number)
        .then((episodes) => {
          if (!list.isConnected) return;
          list.replaceChildren();
          if (!episodes.length) {
            const note = document.createElement("li");
            note.className = "season-episodes__note";
            note.textContent =
              "A TMDB ainda não listou os episódios desta temporada.";
            list.appendChild(note);
            return;
          }
          const markedSet = new Set(map[String(season.number)] || []);
          episodes
            .filter((episode) => !season.episodeCount
              || episode.number <= season.episodeCount)
            .forEach((episode) => {
            const li = document.createElement("li");
            const button = document.createElement("button");
            button.type = "button";
            const watched = markedSet.has(episode.number);
            button.className = `season-episode${watched ? " is-watched" : ""}`;
            button.disabled = preSql;
            button.setAttribute("aria-pressed", String(watched));
            button.setAttribute("aria-label",
              `${watched ? "Desmarcar" : "Marcar como assistido"}: `
              + `temporada ${season.number}, episódio ${episode.number}, ${episode.name}`);
            const check = document.createElement("span");
            check.className = "season-episode__check";
            check.textContent = "✓";
            check.setAttribute("aria-hidden", "true");
            const texts = document.createElement("span");
            texts.className = "season-episode__texts";
            const epName = document.createElement("span");
            epName.className = "season-episode__name";
            epName.textContent = `${episode.number}. ${episode.name}`;
            texts.appendChild(epName);
            const parts = [];
            if (episode.runtime) parts.push(`${episode.runtime} min`);
            if (episode.airDate) parts.push(formatDate(episode.airDate));
            if (parts.length) {
              const epMeta = document.createElement("span");
              epMeta.className = "season-episode__meta";
              epMeta.textContent = parts.join(" · ");
              texts.appendChild(epMeta);
            }
            button.append(check, texts);
            button.addEventListener("click", () =>
              markSeasonEpisode(season.number, episode.number));
            li.appendChild(button);
            list.appendChild(li);
          });
        })
        .catch(() => {
          if (!list.isConnected) return;
          list.replaceChildren();
          const note = document.createElement("li");
          note.className = "season-episodes__note";
          note.textContent =
            "Não consegui buscar os episódios agora. Recolha e expanda de novo para tentar outra vez.";
          list.appendChild(note);
          seasonEpisodesCache.delete(key);
        });
    }
    box.appendChild(block);
  });

  if (detail.hasSpecials) {
    const note = document.createElement("p");
    note.className = "detail__source-note";
    note.textContent =
      "Episódios especiais não entram no progresso nem no tempo assistido.";
    box.appendChild(note);
  }
}



/* ============================================================
   v23 — Colocação no ranking, Crossover, Calçada da Fama e
   perfil social (itens 61–64; item 65 retirado pelo Sizau)
   ============================================================ */

/* ---------- 64. Perfil social: bio, seguir e contadores ----------
   "Seguir" é uma via só: botão no perfil de quem não é amigo.
   Amizade continua pedido + aceite (é ela que libera lista
   "só amigos") e, desde a v24/SQL v12, amizade aceita já
   conta como seguindo nos dois lados nos contadores — união
   sem duplicar quem também apertou Seguir; desfazer a
   amizade remove só o automático, o seguir manual fica.
   Antes do SQL v11, contadores/bio/botão simplesmente não
   aparecem — nada é inventado. */
let mySocialCounts = null;
let followsAvailable = null; // null = não sabemos; false = sem SQL v11
// v24 (SQL v12): amizade aceita já entra nos contadores
// seguindo/seguidores. O banco avisa com friends_counted;
// antes disso, o site não finge que já conta.
let friendsCountAsFollowing = false;

async function fetchSocialCounts(userId) {
  try {
    const data = await publicRestFetch("/rest/v1/rpc/profile_social_counts", {
      method: "POST",
      body: { target_user_id: userId },
    });
    if (!data || typeof data !== "object") return null;
    if (data.friends_counted === true) friendsCountAsFollowing = true;
    return {
      following: Number(data.following) || 0,
      followers: Number(data.followers) || 0,
      comments: Number(data.comments) || 0,
      friendsCounted: data.friends_counted === true,
    };
  } catch {
    return null; // pré-SQL v11 ou rede: sem contadores, sem quebrar
  }
}

function buildSocialCounters(counts, profile = null) {
  const wrap = document.createElement("div");
  wrap.className = "social-counters";
  wrap.setAttribute("aria-label",
    `${counts.following} seguindo, ${counts.followers} seguidores, `
    + `${counts.comments} comentários`);
  [
    [counts.following, "seguindo", "following"],
    [counts.followers, counts.followers === 1 ? "seguidor" : "seguidores", "followers"],
    [counts.comments, counts.comments === 1 ? "comentário" : "comentários", null],
  ].forEach(([value, label, kind]) => {
    // Item 91: seguindo/seguidores são botões que abrem a lista.
    const cell = document.createElement(kind && profile?.id ? "button" : "div");
    cell.className = "social-counter" + (kind && profile?.id ? " social-counter--button" : "");
    if (kind && profile?.id) {
      cell.type = "button";
      cell.setAttribute("aria-label", `Ver quem ${kind === "following" ? "segue" : "segue esta pessoa"} (${value})`);
      cell.addEventListener("click", () => openPeopleList(profile, kind));
    }
    const strong = document.createElement("strong");
    strong.textContent = value.toLocaleString("pt-BR");
    const span = document.createElement("span");
    span.textContent = label;
    cell.append(strong, span);
    wrap.appendChild(cell);
  });
  return wrap;
}

/* Item 91: lista de seguindo/seguidores, cada pessoa clicável.
   Quem eu bloqueei não aparece; a lista de follows é pública
   por desenho (contadores também), sem dado privado. */
async function openPeopleList(profile, kind) {
  const title = document.getElementById("people-title");
  const content = document.getElementById("people-content");
  if (!title || !content || !profile?.id) return;
  const mine = currentUser()?.id === profile.id;
  title.textContent = kind === "following"
    ? (mine ? "Você segue" : `${personDisplayName(profile)} segue`)
    : (mine ? "Seus seguidores" : `Seguidores de ${personDisplayName(profile)}`);
  content.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "comments__note";
  loading.textContent = "Carregando pessoas…";
  content.appendChild(loading);
  openModal("people");
  try {
    const query = kind === "following"
      ? `/rest/v1/follows?select=following_id&follower_id=eq.${profile.id}&limit=200`
      : `/rest/v1/follows?select=follower_id&following_id=eq.${profile.id}&limit=200`;
    const rows = await publicRestFetch(query);
    const ids = (rows || []).map((r) => kind === "following" ? r.following_id : r.follower_id)
      .filter((id) => id && !blockedByMe.has(id));
    await fetchProfilesByIds(ids).catch(() => {});
    const people = ids.map((id) => friendProfiles.get(id)).filter(Boolean)
      .sort((x, y) => personDisplayName(x).localeCompare(personDisplayName(y), "pt-BR"));
    content.replaceChildren();
    if (!people.length) {
      const note = document.createElement("p");
      note.className = "comments__note";
      note.textContent = kind === "following"
        ? "Ainda não segue ninguém por aqui."
        : "Ainda sem seguidores por aqui.";
      content.appendChild(note);
      return;
    }
    const list = document.createElement("ul");
    list.className = "people-list";
    people.forEach((person) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "person-row__main people-list__item";
      btn.setAttribute("aria-label", `Ver perfil de ${personDisplayName(person)} (@${person.username})`);
      btn.appendChild(createAvatarFor(person, personDisplayName(person), "avatar--small"));
      const texts = document.createElement("span");
      texts.className = "person-row__texts";
      const name = document.createElement("span");
      name.className = "person-row__name";
      name.textContent = personDisplayName(person);
      const username = document.createElement("span");
      username.className = "person-row__username";
      username.textContent = `@${person.username}`;
      texts.append(name, username);
      btn.appendChild(texts);
      btn.addEventListener("click", () => {
        closeModal("people");
        setTimeout(() => openPublicProfile(person.username), 60);
      });
      li.appendChild(btn);
      list.appendChild(li);
    });
    content.appendChild(list);
  } catch (error) {
    console.error("ANIMSTAR: falha ao listar pessoas", error);
    content.replaceChildren();
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent = "Não consegui carregar a lista agora. Verifique sua internet e tente de novo.";
    content.appendChild(note);
  }
}

async function renderOwnSocialCounters() {
  const box = document.getElementById("perfil-social");
  if (!box || !currentUser()) return;
  if (mySocialCounts === null) {
    mySocialCounts = await fetchSocialCounts(currentUser().id);
    if (currentView !== "profile") return;
  }
  box.replaceChildren();
  if (mySocialCounts) box.appendChild(buildSocialCounters(mySocialCounts, myProfile || { id: currentUser().id }));
}

/* Estado de "eu sigo esta pessoa?": true/false, ou null quando
   não dá para saber (visitante ou pré-SQL v11) — aí o botão
   nem aparece, em vez de fingir que funciona. */
async function fetchFollowState(profileId) {
  if (!currentUser() || currentUser().id === profileId) return null;
  try {
    const rows = await restFetch(
      `/rest/v1/follows?select=following_id`
      + `&follower_id=eq.${currentUser().id}&following_id=eq.${profileId}`
    );
    followsAvailable = true;
    return Array.isArray(rows) && rows.length > 0;
  } catch (error) {
    if (isMissingTableError(error)) followsAvailable = false;
    return null;
  }
}

function buildFollowButton(profile, initialFollowing, socialCounts) {
  let following = initialFollowing === true;
  const button = document.createElement("button");
  button.type = "button";
  const paint = () => {
    button.className = `btn btn--small follow-btn${following ? " is-following" : " btn--cyan"}`;
    if (!following) button.classList.add("btn--cyan");
    button.textContent = following ? "✓ Seguindo" : "+ Seguir";
    button.setAttribute("aria-pressed", String(following));
    button.setAttribute("aria-label", following
      ? `Deixar de seguir ${personDisplayName(profile)}`
      : `Seguir ${personDisplayName(profile)}`);
  };
  paint();
  button.addEventListener("click", async () => {
    if (!currentUser()) return;
    button.disabled = true;
    try {
      if (following) {
        await restFetch(
          `/rest/v1/follows?follower_id=eq.${currentUser().id}`
          + `&following_id=eq.${profile.id}`,
          { method: "DELETE" }
        );
        following = false;
        if (socialCounts) socialCounts.followers = Math.max(0, socialCounts.followers - 1);
        showToast(`Você deixou de seguir @${profile.username}.`);
      } else {
        await restFetch("/rest/v1/follows", {
          method: "POST",
          body: { follower_id: currentUser().id, following_id: profile.id },
          prefer: "return=representation",
        });
        following = true;
        if (socialCounts) socialCounts.followers += 1;
        showToast(`✦ Agora você segue @${profile.username}!`);
      }
      mySocialCounts = null; // meu contador "seguindo" mudou
      paint();
      const socialBox = document.getElementById("pp-social");
      if (socialBox && socialCounts) {
        socialBox.replaceChildren(buildSocialCounters(socialCounts, profile));
      }
    } catch (error) {
      console.error("ANIMSTAR: falha ao seguir/deixar de seguir", error);
      if (/limite/i.test(error.message || "")) {
        showToast("Você seguiu muita gente hoje. Espere até amanhã para seguir mais. ✦");
      } else if (error.status === 409 || String(error.code) === "23505") {
        following = true;
        paint();
      } else {
        showToast("Não consegui fazer isso agora. Verifique sua internet e tente de novo.");
      }
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

/* ---------- 63. Calçada da Fama ----------
   Recordistas por tipo, tapete vermelho e holofotes. Mesma
   privacidade do ranking: só quem ligou "Aparecer no ranking"
   (quem filtra é o banco, função hall_of_fame do SQL v11).
   Séries e animes contam episódios assistidos; filmes contam
   quantidade de filmes; Crossover, o total de pontos acumulados. */
const HALL_CATEGORIES = [
  { id: "series", title: "📺 Séries", unit: "episódios" },
  { id: "movies", title: "🎬 Filmes", unit: "filmes" },
  { id: "anime", title: "✦ Animes", unit: "episódios" },
  { id: "crossover", title: "🎮 Crossover", unit: "pontos" },
  { id: "crossover_weekly", title: "🔥 Crossover da semana", unit: "pontos na semana" },
];
let hallToken = 0;

function showHallView({ scroll = true } = {}) {
  hideAllViews();
  currentView = "hall";
  detailState = null;
  const section = document.getElementById("calcada");
  section.hidden = false;
  updateHelpButton();
  updateDrawerActive();
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
  loadHallOfFame();
}

async function loadHallOfFame() {
  const content = document.getElementById("calcada-conteudo");
  if (!content) return;
  const token = ++hallToken;
  content.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "comments__note";
  loading.textContent = "Acendendo os holofotes…";
  content.appendChild(loading);
  let rows = null;
  let missing = false;
  try {
    const data = await publicRestFetch("/rest/v1/rpc/hall_of_fame", {
      method: "POST", body: {},
    });
    rows = Array.isArray(data) ? data : [];
  } catch (error) {
    missing = isMissingTableError(error);
    console.error("ANIMSTAR: falha ao carregar a Calçada da Fama", error);
  }
  if (token !== hallToken || currentView !== "hall") return;
  content.replaceChildren();

  if (rows === null) {
    const box = document.createElement("div");
    box.className = "state__box hall-empty";
    const text = document.createElement("p");
    text.textContent = missing
      ? "✦ A Calçada da Fama está quase lá! Ela liga depois da atualização "
        + "do banco (SQL v11) — aí os recordistas aparecem aqui, com tapete vermelho."
      : "Não consegui carregar os recordistas agora. Verifique sua internet e tente de novo.";
    box.appendChild(text);
    if (!missing) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn btn--cyan btn--small";
      retry.textContent = "Tentar de novo";
      retry.addEventListener("click", loadHallOfFame);
      box.appendChild(retry);
    }
    content.appendChild(box);
    return;
  }

  if (!rows.length) {
    const box = document.createElement("div");
    box.className = "state__box hall-empty";
    const text = document.createElement("p");
    text.textContent =
      "O tapete vermelho ainda está vazio: ninguém ligou “Aparecer no ranking” "
      + "no perfil ainda. Quer ser a primeira estrela da Calçada da Fama?";
    box.appendChild(text);
    if (currentUser()) {
      const go = document.createElement("button");
      go.type = "button";
      go.className = "btn btn--ghost btn--small";
      go.textContent = "Ir para o meu perfil";
      go.addEventListener("click", openProfile);
      box.appendChild(go);
    }
    content.appendChild(box);
    return;
  }

  HALL_CATEGORIES.forEach((category) => {
    const categoryRows = rows.filter((row) => row.category === category.id);
    const block = document.createElement("div");
    block.className = "hall-category";
    const title = document.createElement("h3");
    title.className = "hall-category__title";
    title.textContent = category.title;
    block.appendChild(title);
    if (!categoryRows.length) {
      const note = document.createElement("p");
      note.className = "profile-box__note";
      note.textContent = category.id === "crossover"
        ? "Ninguém pontuou no Crossover ainda — jogue e estreie no tapete! 🎮"
        : "Nenhum recordista nesta categoria ainda.";
      block.appendChild(note);
      content.appendChild(block);
      return;
    }
    const list = document.createElement("ol");
    list.className = "hall-list";
    categoryRows.slice(0, 3).forEach((row, index) => {
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = `hall-row hall-row--${index + 1}`;
      const profile = {
        id: row.user_id,
        username: row.username,
        display_name: row.display_name,
        avatar_url: row.avatar_url,
      };
      const name = personDisplayName(profile);
      const value = Number(row.value) || 0;
      button.setAttribute("aria-label",
        `${index + 1}º lugar em ${category.title}: ${name} (@${row.username}), `
        + `${value.toLocaleString("pt-BR")} ${category.unit}. Ver perfil.`);
      const pos = document.createElement("span");
      pos.className = "hall-row__pos";
      const star = document.createElement("span");
      star.className = "hall-row__star";
      star.textContent = "★";
      const num = document.createElement("span");
      num.className = "hall-row__num";
      num.textContent = String(index + 1).padStart(2, "0");
      pos.append(star, num);
      const texts = document.createElement("span");
      texts.className = "hall-row__texts";
      const usernameEl = document.createElement("span");
      usernameEl.className = "hall-row__username";
      usernameEl.textContent = `@${row.username}`;
      const nameEl = document.createElement("span");
      nameEl.className = "hall-row__name";
      nameEl.textContent = name;
      texts.append(usernameEl, nameEl);
      const valueBox = document.createElement("span");
      valueBox.className = "hall-row__value";
      const strong = document.createElement("strong");
      strong.textContent = value.toLocaleString("pt-BR");
      const unit = document.createElement("span");
      unit.textContent = category.unit;
      valueBox.append(strong, unit);
      button.append(pos, createAvatarFor(profile, name, "avatar--small"),
        texts, valueBox);
      button.addEventListener("click", () => openPublicProfile(row.username));
      li.appendChild(button);
      list.appendChild(li);
    });
    block.appendChild(list);
    content.appendChild(block);
  });

  const note = document.createElement("p");
  note.className = "profile-box__note";
  note.textContent =
    "Só entra quem ligou “Aparecer no ranking” no próprio perfil. "
    + "Séries e animes contam episódios assistidos; filmes, quantidade de filmes; "
    + "Crossover, o total de pontos acumulados no joguinho (Diário + Infinito).";
  content.appendChild(note);
}

function setupHall() {
  document.getElementById("calcada-voltar")
    .addEventListener("click", () => goBackOrHome());
}


/* ============================================================
   3.3 item 143 — Aba Jogos + Palavras Cruzadas diárias.
   A antiga aba Crossover virou Jogos: a tela de escolha leva
   ao Crossover de sempre (Diário/Infinito, pontos e Calçada
   da Fama, sem mudar nada) ou às Palavras Cruzadas, uma
   grade nova por dia para cada tema (Anime, Série, Filme —
   as três jogáveis no mesmo dia). Cruzadinha NÃO vale pontos
   nem entra na Calçada: é só pela diversão (decisão dele).
   A grade do dia é a mesma para todo mundo (semente = data +
   tema, gerada no aparelho, sem banco). O progresso fica
   salvo neste aparelho, por dia e tema.
   Regra que ele pediu testando a prévia: letra já escrita NÃO
   muda quando a palavra que cruza passa por ela — o cursor
   pula as casinhas preenchidas e o apagar, digitando, nunca
   apaga a letra do cruzamento. Para corrigir de propósito:
   tocar na casinha e apagar.
   ============================================================ */

/* Versão do banco/algoritmo. Entra na semente: se um dia o banco
   mudar, trocar a versão muda as grades de propósito (fazer isso
   só numa virada de versão do site, nunca no meio de um dia). */
const CW_VERSION = "cw1";
const CW_THEMES = { anime: "Anime", serie: "Série", filme: "Filme" };
const CW_TARGET_WORDS = 6;      // palavras por grade (prévia tinha 5; 6 rende mais jogo)
const CW_MAX_DIM = 9;           // teto absoluto da grade (celular)
const CW_PREFERRED_DIM = 8;     // tenta caber em 8x8 antes de aceitar 9
const CW_MAX_RESTARTS = 240;    // teto de tentativas (nunca trava a página)

/* Banco curado: [resposta, dica]. Resposta: 3–8 letras, maiúsculas,
   sem acento/espaço/hífen. Dica em PT-BR, direta e justa, só com
   conteúdo que a galera jovem conhece (popular/recente ou clássico
   que todo mundo viu). 72 entradas por tema. */
const CW_BANKS = {
  anime: [
    // 3 letras
    ["ASH", "Treinador de Pokémon da cidade de Pallet"],
    ["GON", "Menino que vira caçador em Hunter x Hunter"],
    ["YOR", "Assassina e mãe de mentira em Spy x Family"],
    ["REM", "Empregada de cabelo azul em Re:Zero"],
    ["MOB", "Psíquico tímido que trabalha com o Reigen"],
    ["REI", "Piloto de cabelo azul em Evangelion"],
    // 4 letras
    ["EREN", "Ele vira titã em Attack on Titan"],
    ["GOKU", "Saiyajin de Dragon Ball"],
    ["ZORO", "Espadachim de três espadas dos Chapéus de Palha"],
    ["NAMI", "Navegadora dos Chapéus de Palha"],
    ["LEVI", "Capitão mais forte da Tropa de Exploração"],
    ["DEKU", "Apelido do Midoriya, de My Hero Academia"],
    ["YUJI", "Garoto que engoliu o dedo do Sukuna"],
    ["GOJO", "Professor de olhos vendados de Jujutsu Kaisen"],
    ["ANYA", "Menininha que lê mentes em Spy x Family"],
    ["FERN", "Maga aprendiz da Frieren"],
    ["HAKU", "Garoto-dragão de A Viagem de Chihiro"],
    ["KIKI", "Bruxinha entregadora do Studio Ghibli"],
    ["RYUK", "Shinigami viciado em maçã, de Death Note"],
    ["ASTA", "Garoto sem magia de Black Clover"],
    // 5 letras
    ["LUFFY", "Capitão dos Chapéus de Palha"],
    ["SANJI", "Cozinheiro dos Chapéus de Palha"],
    ["GOHAN", "Filho mais velho do Goku"],
    ["BULMA", "Inventora amiga do Goku desde criança"],
    ["RUKIA", "Shinigami que dá poderes ao Ichigo"],
    ["MUZAN", "Rei dos demônios em Demon Slayer"],
    ["DENJI", "Garoto-motosserra de Chainsaw Man"],
    ["POWER", "Demônia do sangue em Chainsaw Man"],
    ["ARMIN", "Amigo estrategista do Eren"],
    ["TENMA", "Médico protagonista de Monster"],
    ["JOHAN", "Vilão loiro e assustador de Monster"],
    ["PLUTO", "Robô detetive do anime do autor de Monster"],
    ["GENOS", "Ciborgue discípulo do Saitama"],
    ["NATSU", "Mago do fogo de Fairy Tail"],
    ["ASUNA", "Espadachim de Sword Art Online"],
    ["SENKU", "Cientista que acorda no mundo de pedra, em Dr. Stone"],
    // 6 letras
    ["NARUTO", "Ninja de Konoha que quer ser Hokage"],
    ["SASUKE", "Rival de olhos vermelhos do Naruto"],
    ["SAKURA", "Ninja médica do Time 7"],
    ["ITACHI", "Irmão mais velho do Sasuke"],
    ["VEGETA", "Príncipe dos saiyajins"],
    ["KILLUA", "Amigo assassino de cabelo branco do Gon"],
    ["JINWOO", "Caçador que sobe de nível em Solo Leveling"],
    ["ICHIGO", "Protagonista de cabelo laranja de Bleach"],
    ["BAKUGO", "Rival explosivo do Deku"],
    ["NEZUKO", "Irmã demônia do Tanjiro"],
    ["MAKIMA", "Chefe misteriosa do Denji"],
    ["MIKASA", "Ela usa um cachecol vermelho em Attack on Titan"],
    ["TOTORO", "Espírito grandão e fofo da floresta, do Ghibli"],
    ["MEWTWO", "Pokémon lendário criado em laboratório"],
    ["REIGEN", "Chefe trambiqueiro do Mob"],
    ["SHINJI", "Garoto que pilota o Eva roxo"],
    ["MAOMAO", "Provadora de venenos dos Diários de uma Apotecária"],
    ["SUBARU", "Ele volta no tempo ao morrer, em Re:Zero"],
    // 7 letras
    ["MONSTER", "Anime sombrio do Dr. Tenma"],
    ["KAKASHI", "Professor mascarado do Time 7"],
    ["PICCOLO", "Namekuseijin verde de Dragon Ball"],
    ["CHOPPER", "Reninha médica dos Chapéus de Palha"],
    ["TANJIRO", "Caçador de demônios de brinco hanafuda"],
    ["ZENITSU", "Caçador medroso que luta dormindo"],
    ["INOSUKE", "Caçador com cabeça de javali"],
    ["POCHITA", "Cachorrinho-motosserra do Denji"],
    ["FRIEREN", "Maga elfa que vive por mil anos"],
    ["PIKACHU", "Pokémon amarelo de bochechas vermelhas"],
    ["SAITAMA", "Herói careca que vence com um soco só"],
    ["CHIHIRO", "Menina que trabalha na casa de banhos dos espíritos"],
    // 8 letras
    ["TODOROKI", "Herói metade gelo, metade fogo"],
    ["ALPHONSE", "Irmão de armadura em Fullmetal Alchemist"],
    ["YORUICHI", "Shinigami rapidíssima de Bleach"],
    ["INUYASHA", "Meio-demônio de orelhas de cachorro"],
    ["DANDADAN", "Anime da Momo e do Okarun contra aliens e espíritos"],
    ["SAKAMOTO", "Ex-assassino lendário que virou dono de lojinha"],
  ],
  serie: [
    // 3 letras
    ["MAX", "Garota skatista de Stranger Things"],
    ["GUS", "Dono do Los Pollos Hermanos"],
    ["TED", "Conta pros filhos como conheceu a mãe deles"],
    ["PAM", "Recepcionista de The Office"],
    ["RUE", "Protagonista de Euphoria"],
    ["JOE", "Livreiro stalker da série Você"],
    // 4 letras
    ["ARYA", "Stark de Game of Thrones que tem uma lista"],
    ["JOEL", "Ele atravessa o país com a Ellie, em The Last of Us"],
    ["ELLIE", "Garota imune de The Last of Us"],
    ["SAUL", "Advogado trambiqueiro de Breaking Bad"],
    ["CIRI", "Princesa de cabelo branco de The Witcher"],
    ["LOKI", "Deus da trapaça da Marvel"],
    ["ROSS", "Paleontólogo de Friends"],
    ["JAKE", "Detetive engraçadão de Brooklyn Nine-Nine"],
    ["OTIS", "Protagonista de Sex Education"],
    ["IVAR", "Filho sem ossos do Ragnar, em Vikings"],
    ["RICK", "Xerife de The Walking Dead"],
    ["DEAN", "Caçador de monstros de Supernatural"],
    ["JINX", "Garota de cabelo azul de Arcane"],
    ["ENID", "Amiga lobisomem da Wandinha"],
    // 5 letras
    ["STEVE", "O de Stranger Things, com o taco de pregos"],
    ["VECNA", "Vilão do Mundo Invertido"],
    ["SANSA", "Stark que vira rainha do Norte"],
    ["JESSE", "Parceiro do Walter em Breaking Bad"],
    ["ROBIN", "Amiga do Steve em Stranger Things"],
    ["EDDIE", "Metaleiro do Clube Hellfire"],
    ["EMILY", "Ela se muda pra Paris a trabalho"],
    ["SIMON", "Duque de Bridgerton"],
    ["MAEVE", "Garota esperta de Sex Education"],
    ["JULES", "Amiga da Rue em Euphoria"],
    ["SARAH", "Garota rica de Outer Banks"],
    ["DARYL", "Caçador de besta de The Walking Dead"],
    ["NEGAN", "Vilão do taco enrolado em arame farpado"],
    ["GIHUN", "Jogador 456 de Round 6 (sem hífen)"],
    ["TERRY", "Sargento fortão e paizão de Brooklyn Nine-Nine"],
    ["WANDA", "Feiticeira Escarlate da Marvel"],
    // 6 letras
    ["ELEVEN", "Garota de poderes de Stranger Things"],
    ["WALTER", "O professor de Breaking Bad"],
    ["TYRION", "Lannister baixinho e espertíssimo"],
    ["GERALT", "Bruxo caçador de monstros de The Witcher"],
    ["SYLVIE", "Variante do Loki"],
    ["KAMALA", "Ms. Marvel, fã da Capitã Marvel"],
    ["SHELBY", "Sobrenome da família de Peaky Blinders"],
    ["RACHEL", "Ela trabalha com moda em Friends"],
    ["MONICA", "Chef perfeccionista de Friends"],
    ["BARNEY", "Ele ama ternos em How I Met Your Mother"],
    ["DWIGHT", "Vendedor de papel esquisitão de The Office"],
    ["JONAS", "Garoto que viaja no tempo em Dark"],
    ["DEXTER", "Analista forense com um segredo sombrio"],
    ["TOQUIO", "Narradora de La Casa de Papel"],
    ["BERLIM", "Irmão do Professor em La Casa de Papel"],
    ["MIGUEL", "Lutador de Cobra Kai"],
    ["SYDNEY", "Chef parceira do Carmy em O Urso"],
    ["AHSOKA", "Ex-padawan do Anakin, de Star Wars"],
    // 7 letras
    ["ALICENT", "Rainha verde de A Casa do Dragão"],
    ["JASKIER", "Bardo que canta sobre o Geralt"],
    ["BUTCHER", "Caçador de supers de The Boys"],
    ["NAIROBI", "Assaltante que cuida da casa da moeda"],
    ["MICHAEL", "Chefe sem noção de The Office"],
    ["GABRIEL", "Chef vizinho da Emily em Paris"],
    ["CAMILLE", "Amiga francesa da Emily"],
    ["ANTHONY", "Irmão mais velho dos Bridgerton"],
    ["CASTIEL", "Anjo de sobretudo em Supernatural"],
    ["CAITLYN", "Policial de Piltover em Arcane"],
    ["ALLISON", "Ela rumorou todo mundo em The Umbrella Academy"],
    ["JUGHEAD", "Garoto de gorro de Riverdale"],
    // 8 letras
    ["WANDINHA", "Garota sombria da Família Addams"],
    ["MAOZINHA", "Mão amiga da Wandinha"],
    ["DAENERYS", "Mãe dos dragões de Game of Thrones"],
    ["RHAENYRA", "Princesa herdeira de A Casa do Dragão"],
    ["YENNEFER", "Feiticeira de olhos violeta de The Witcher"],
    ["SHERLOCK", "Detetive consultor de Londres"],
  ],
  filme: [
    // 3 letras
    ["GRU", "Vilão que adota três menininhas"],
    ["KEN", "Namorado da Barbie"],
    ["NEO", "O Escolhido de Matrix"],
    ["HAN", "Piloto da Millennium Falcon"],
    ["REY", "Catadora que vira Jedi"],
    ["BOO", "Menininha de Monstros S.A."],
    // 4 letras
    ["ELSA", "Rainha do gelo de Frozen"],
    ["ANNA", "Irmã da Elsa em Frozen"],
    ["OLAF", "Boneco de neve que ama abraços quentinhos"],
    ["NALA", "Leoa amiga do Simba"],
    ["BELA", "Ela lê livros e ama a Fera"],
    ["BUZZ", "Patrulheiro espacial de Toy Story"],
    ["NEMO", "Peixinho-palhaço perdido no oceano"],
    ["DORY", "Peixe azul sem memória de curto prazo"],
    ["MEDO", "Emoção roxinha de Divertida Mente"],
    ["THOR", "Deus do trovão da Marvel"],
    ["HULK", "Gigante verde dos Vingadores"],
    ["TONY", "Nome do Homem de Ferro"],
    ["LUKE", "Jedi filho do Darth Vader"],
    ["LEIA", "Princesa rebelde de Star Wars"],
    // 5 letras
    ["MOANA", "Navegadora do oceano da Disney"],
    ["SIMBA", "Filhote de leão que vira rei"],
    ["ARIEL", "Sereia que quer pernas"],
    ["MULAN", "Ela se disfarça de soldado pra salvar o pai"],
    ["WOODY", "Cowboy de brinquedo de Toy Story"],
    ["SULLY", "Monstro azul e peludo de Monstros S.A."],
    ["SONIC", "Ouriço azul rapidíssimo"],
    ["MARIO", "Encanador de boné vermelho"],
    ["LUIGI", "Irmão medroso do Mario"],
    ["BRUNO", "Não falamos dele em Encanto"],
    ["PETER", "Nome do Homem-Aranha"],
    ["MILES", "Homem-Aranha do Aranhaverso"],
    ["HARRY", "Bruxo de cicatriz na testa"],
    ["DOBBY", "Elfo doméstico livre"],
    ["VADER", "Vilão de capacete preto de Star Wars"],
    ["SHREK", "Ogro verde que mora no pântano"],
    // 6 letras
    ["MUFASA", "Pai do Simba"],
    ["URSULA", "Bruxa do mar de A Pequena Sereia"],
    ["MERIDA", "Princesa arqueira de Valente"],
    ["HECTOR", "Músico esqueleto de Viva: A Vida é uma Festa"],
    ["MARLIN", "Pai do Nemo"],
    ["SOLUCO", "Garoto viking que faz amizade com um dragão"],
    ["MINIONS", "Ajudantes amarelos do Gru"],
    ["BOWSER", "Rei Koopa que sequestra a princesa"],
    ["ARANHA", "Homem-___ , o herói de Nova York"],
    ["ROCKET", "Guaxinim falante dos Guardiões da Galáxia"],
    ["NEBULA", "Irmã robótica da Gamora"],
    ["MAGNETO", "Mutante que controla metal"],
    ["BATMAN", "Cavaleiro das Trevas de Gotham"],
    ["CORINGA", "Palhaço vilão de Gotham"],
    ["AQUAMAN", "Rei de Atlântida"],
    ["HAGRID", "Guarda-caça grandão de Hogwarts"],
    ["ANAKIN", "Jedi que vira o Darth Vader"],
    ["BARBIE", "Boneca loira que vai pro mundo real"],
    // 7 letras
    ["ALADDIN", "Ele achou a lâmpada mágica"],
    ["JASMINE", "Princesa de Agrabah"],
    ["MIRABEL", "Garota sem dom da família Madrigal"],
    ["ALEGRIA", "Emoção amarelinha de Divertida Mente"],
    ["NOJINHO", "Emoção verde de Divertida Mente"],
    ["MCQUEEN", "Relâmpago ___ , o carro de corrida"],
    ["TIGRESA", "Mestre de kung fu do Vale da Paz"],
    ["PANTERA", "___ Negra, rei de Wakanda"],
    ["KATNISS", "Garota em chamas de Jogos Vorazes"],
    ["GANDALF", "Mago cinzento de O Senhor dos Anéis"],
    ["NATASHA", "Viúva Negra dos Vingadores"],
    ["SPARROW", "Capitão Jack ___ , de Piratas do Caribe"],
    // 8 letras
    ["RAPUNZEL", "Princesa de cabelo gigante e mágico"],
    ["TRISTEZA", "Emoção azul de Divertida Mente"],
    ["BANGUELA", "Dragão preto de Como Treinar o Seu Dragão"],
    ["DEADPOOL", "Mercenário tagarela de roupa vermelha"],
    ["SUPERMAN", "Herói de capa vermelha de Krypton"],
    ["HERMIONE", "Bruxa mais esperta de Hogwarts"],
  ],
};

/* Grades de emergência (as da prévia aprovada). Só entram se o
   gerador falhar em todas as tentativas — na validação de
   10 anos x 3 temas isso nunca aconteceu. Garantem que a tela
   nunca fica vazia nem travada. */
const CW_FALLBACK = {
  anime: [
    ["MONSTER", "Anime sombrio do Dr. Tenma", 1, 0, "h"],
    ["LUFFY", "Capitão dos Chapéus de Palha", 4, 1, "h"],
    ["GOKU", "Saiyajin de Dragon Ball", 6, 1, "h"],
    ["EREN", "Ele vira titã em Attack on Titan", 0, 6, "v"],
    ["NARUTO", "Ninja de Konoha que quer ser Hokage", 1, 2, "v"],
  ],
  serie: [
    ["HOWIMET", "“How I Met Your Mother”, sem espaços", 1, 0, "h"],
    ["STEVE", "O de Stranger Things, com o taco de pregos", 4, 1, "h"],
    ["ARYA", "Stark de Game of Thrones que tem uma lista", 6, 1, "h"],
    ["OTIS", "Protagonista de Sex Education", 0, 6, "v"],
    ["WALTER", "O professor de Breaking Bad", 1, 2, "v"],
  ],
  filme: [
    ["ALADDIN", "Ele achou a lâmpada mágica", 1, 0, "h"],
    ["MOANA", "Navegadora do oceano da Disney", 4, 1, "h"],
    ["MAUI", "Semideus amigo da Moana", 6, 1, "h"],
    ["ANNA", "Irmã da Elsa em Frozen", 0, 6, "v"],
    ["AURORA", "A Bela Adormecida", 1, 2, "v"],
  ],
};

/* ---------- data do dia (Brasília, igual ao Crossover) ---------- */
function cwTodayKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
/* Dias desde 2026-01-01 (pode ser negativo; só serve pra girar a âncora). */
function cwDayNumber(dateKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey || "");
  if (!m) return 0;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return Math.round((ms - Date.UTC(2026, 0, 1)) / 86400000);
}

/* ---------- aleatório determinístico (semente = data + tema) ---------- */
function cwHashSeed(str) {
  let h = 2166136261 >>> 0; // FNV-1a
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function cwRng(seed) {
  let a = seed >>> 0; // mulberry32
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/* Letras que quase nunca cruzam (raras nos nomes) + letra dobrada. */
function cwRareLetters(word) {
  let n = 0;
  for (let i = 0; i < word.length; i++) {
    if ("FJKWXYZQ".includes(word[i])) n++;
    if (i && word[i] === word[i - 1]) n++;
  }
  return n;
}

/* ---------- montador de grade ----------
   Coloca uma palavra-âncora na horizontal e vai encaixando as
   outras cruzando pelo menos uma letra já colocada. Uma palavra
   nova NUNCA encosta de lado em outra (só cruza): é isso que
   impede palavra "colada" — todo trecho de 2+ casinhas é uma
   palavra da lista. Se uma tentativa não fecha 6 palavras,
   embaralha de novo (a sequência do rng é determinística). */
function cwTryBuild(bank, anchorIdx, rng, maxDim) {
  const placed = []; // {word, clue, row, col, dir}
  const cells = new Map(); // "r,c" -> {letter, dirs:Set}
  const key = (r, c) => r + "," + c;
  let minR = 0, maxR = 0, minC = 0, maxC = 0;

  function put(entry, row, col, dir) {
    const [word, clue] = entry;
    placed.push({ word, clue, row, col, dir });
    for (let i = 0; i < word.length; i++) {
      const r = row + (dir === "v" ? i : 0);
      const c = col + (dir === "h" ? i : 0);
      const k = key(r, c);
      if (!cells.has(k)) cells.set(k, { letter: word[i], dirs: new Set() });
      cells.get(k).dirs.add(dir);
      if (r < minR) minR = r; if (r > maxR) maxR = r;
      if (c < minC) minC = c; if (c > maxC) maxC = c;
    }
  }

  /* Uma posição serve? Cruza >=1 letra igual, não sobrepõe palavra
     do mesmo sentido, pontas livres e nenhum encosto de lado. */
  function check(word, row, col, dir) {
    const dr = dir === "v" ? 1 : 0, dc = dir === "h" ? 1 : 0;
    if (cells.has(key(row - dr, col - dc))) return -1; // ponta encostada
    const endR = row + dr * word.length, endC = col + dc * word.length;
    if (cells.has(key(endR, endC))) return -1;
    let crosses = 0;
    for (let i = 0; i < word.length; i++) {
      const r = row + dr * i, c = col + dc * i;
      const cell = cells.get(key(r, c));
      if (cell) {
        if (cell.letter !== word[i]) return -1;      // letra não bate
        if (cell.dirs.has(dir)) return -1;           // sobreposição no mesmo sentido
        crosses++;
      } else {
        // casinha nova: os vizinhos perpendiculares têm que estar vazios,
        // senão nasce um trecho colado que não é palavra da lista
        if (cells.has(key(r + dc, c + dr)) || cells.has(key(r - dc, c - dr))) return -1;
      }
    }
    if (!crosses) return -1;
    const nMinR = Math.min(minR, row), nMaxR = Math.max(maxR, row + dr * (word.length - 1));
    const nMinC = Math.min(minC, col), nMaxC = Math.max(maxC, col + dc * (word.length - 1));
    if (nMaxR - nMinR + 1 > maxDim || nMaxC - nMinC + 1 > maxDim) return -1;
    // nota: cruzar 2+ vale muito; grade compacta e cruzamento no meio valem um pouco
    const area = (nMaxR - nMinR + 1) * (nMaxC - nMinC + 1);
    return crosses * 100 - area + rng() * 18;
  }

  function placementsFor(word) {
    const out = [];
    for (const [k, cell] of cells) {
      if (cell.dirs.size > 1) continue; // já é cruzamento: não cruza de novo
      const dir = cell.dirs.has("h") ? "v" : "h";
      const [r, c] = k.split(",").map(Number);
      for (let i = 0; i < word.length; i++) {
        if (word[i] !== cell.letter) continue;
        const row = dir === "v" ? r - i : r;
        const col = dir === "h" ? c - i : c;
        const score = check(word, row, col, dir);
        if (score >= 0) out.push({ row, col, dir, score: score + (i > 0 && i < word.length - 1 ? 4 : 0) });
      }
    }
    return out;
  }

  put(bank[anchorIdx], 0, 0, "h");
  /* Ordem de tentativa ponderada: palavra curta e de letras comuns
     encaixa fácil, então sem peso ela apareceria ~3x mais que uma
     longa ou com letra rara (LUFFY, BUZZ, TOQUIO). O peso abaixo
     achata a frequência ao longo do ano (medido na validação). */
  const rest = bank
    .filter((_, i) => i !== anchorIdx)
    .map((entry) => ({
      entry,
      key: -Math.log(1 - rng()) /
        (Math.pow(entry[0].length / 5, 1.4) * (1 + 0.3 * cwRareLetters(entry[0]))),
    }))
    .sort((a, b) => a.key - b.key)
    .map(({ entry }) => entry);
  const used = new Set([bank[anchorIdx][0]]);
  let progress = true;
  while (placed.length < CW_TARGET_WORDS && progress) {
    progress = false;
    for (const entry of rest) {
      if (placed.length >= CW_TARGET_WORDS) break;
      if (used.has(entry[0])) continue;
      const options = placementsFor(entry[0]);
      if (!options.length) continue;
      options.sort((a, b) => b.score - a.score);
      const pick = options[0];
      put(entry, pick.row, pick.col, pick.dir);
      used.add(entry[0]);
      progress = true;
    }
  }
  if (placed.length < CW_TARGET_WORDS) return null;

  // normaliza pra origem (0,0) e numera as dicas como na prévia
  const words = placed.map((w) => ({ ...w, row: w.row - minR, col: w.col - minC }));
  return cwFinish(words, maxR - minR + 1, maxC - minC + 1);
}

function cwFinish(words, rows, cols) {
  const starts = [...new Set(words.map((w) => w.row + "," + w.col))]
    .sort((a, b) => {
      const [r1, c1] = a.split(",").map(Number);
      const [r2, c2] = b.split(",").map(Number);
      return r1 - r2 || c1 - c2;
    });
  const numOf = {};
  starts.forEach((k, i) => { numOf[k] = i + 1; });
  words.forEach((w) => { w.num = numOf[w.row + "," + w.col]; });
  const grid = Array.from({ length: rows }, () => Array(cols).fill("."));
  for (const w of words) {
    for (let i = 0; i < w.word.length; i++) {
      grid[w.row + (w.dir === "v" ? i : 0)][w.col + (w.dir === "h" ? i : 0)] = w.word[i];
    }
  }
  return { rows, cols, words, grid: grid.map((r) => r.join("")) };
}

/* Grade do dia: âncora gira pelo banco inteiro antes de repetir
   (passo 29, coprimo com 72), o resto vem da semente data+tema. */
function cwGenerate(dateKey, theme) {
  const bank = CW_BANKS[theme];
  if (!bank) throw new Error("tema desconhecido: " + theme);
  const offsets = { anime: 0, serie: 23, filme: 47 };
  const day = cwDayNumber(dateKey);
  const anchorIdx = (((offsets[theme] + day * 29) % bank.length) + bank.length) % bank.length;
  const rng = cwRng(cwHashSeed(`${CW_VERSION}|animstar-cruzadinha|${dateKey}|${theme}`));

  let puzzle = null;
  for (let attempt = 0; attempt < CW_MAX_RESTARTS && !puzzle; attempt++) {
    // primeiro tenta caber em 8x8; depois aceita até 9x9
    const maxDim = attempt < 160 ? CW_PREFERRED_DIM : CW_MAX_DIM;
    puzzle = cwTryBuild(bank, anchorIdx, rng, maxDim);
  }
  if (!puzzle || !cwAudit(puzzle).ok) {
    const fb = CW_FALLBACK[theme].map(([word, clue, row, col, dir]) => ({ word, clue, row, col, dir }));
    puzzle = cwFinish(fb, 7, 7);
    puzzle.fallback = true;
  }
  puzzle.date = dateKey;
  puzzle.theme = theme;
  puzzle.label = CW_THEMES[theme];
  return puzzle;
}

/* ---------- auditoria (usada na validação e como trava final) ---------- */
function cwAudit(puzzle) {
  const errors = [];
  const { rows, cols, words } = puzzle;
  if (rows > CW_MAX_DIM || cols > CW_MAX_DIM) errors.push(`grade ${rows}x${cols} maior que ${CW_MAX_DIM}`);
  const cells = new Map();
  const seen = new Set();
  for (const w of words) {
    if (seen.has(w.word)) errors.push("palavra repetida: " + w.word);
    seen.add(w.word);
    if (!/^[A-Z]{3,8}$/.test(w.word) && !puzzle.fallback) errors.push("resposta fora do padrão: " + w.word);
    for (let i = 0; i < w.word.length; i++) {
      const r = w.row + (w.dir === "v" ? i : 0);
      const c = w.col + (w.dir === "h" ? i : 0);
      if (r < 0 || c < 0 || r >= rows || c >= cols) { errors.push(w.word + " fora da grade"); continue; }
      const k = r + "," + c;
      if (cells.has(k) && cells.get(k).letter !== w.word[i]) errors.push("cruzamento não bate em " + k);
      if (!cells.has(k)) cells.set(k, { letter: w.word[i], words: [] });
      cells.get(k).words.push(w);
    }
  }
  // todo trecho maximal de 2+ casinhas tem que ser uma palavra da lista
  const slotSet = new Set(words.map((w) => `${w.dir}:${w.row},${w.col}:${w.word}`));
  const runSet = new Set();
  for (let r = 0; r < rows; r++) {
    let c = 0;
    while (c < cols) {
      if (!cells.has(r + "," + c)) { c++; continue; }
      let end = c, text = "";
      while (end < cols && cells.has(r + "," + end)) { text += cells.get(r + "," + end).letter; end++; }
      if (text.length >= 2) runSet.add(`h:${r},${c}:${text}`);
      c = end;
    }
  }
  for (let c = 0; c < cols; c++) {
    let r = 0;
    while (r < rows) {
      if (!cells.has(r + "," + c)) { r++; continue; }
      let end = r, text = "";
      while (end < rows && cells.has(end + "," + c)) { text += cells.get(end + "," + c).letter; end++; }
      if (text.length >= 2) runSet.add(`v:${r},${c}:${text}`);
      r = end;
    }
  }
  for (const run of runSet) if (!slotSet.has(run)) errors.push("trecho colado sem dica: " + run);
  for (const slot of slotSet) if (!runSet.has(slot)) errors.push("palavra não aparece como trecho: " + slot);
  // rede conectada: toda palavra cruza pelo menos uma outra
  const adj = new Map(words.map((w) => [w, new Set()]));
  for (const cell of cells.values()) {
    for (const a of cell.words) for (const b of cell.words) if (a !== b) adj.get(a).add(b);
  }
  const visited = new Set();
  const stack = words.length ? [words[0]] : [];
  while (stack.length) {
    const w = stack.pop();
    if (visited.has(w)) continue;
    visited.add(w);
    for (const n of adj.get(w)) stack.push(n);
  }
  if (visited.size !== words.length) errors.push("grade desconectada");
  for (const w of words) if (words.length > 1 && adj.get(w).size === 0) errors.push(w.word + " não cruza ninguém");
  return { ok: errors.length === 0, errors };
}

/* Texto de compartilhar, sem spoiler (mesmo estilo da prévia). */
function cwShareText(puzzle, done) {
  const [, m, d] = (puzzle.date || "").split("-");
  const when = d && m ? ` (${d}/${m})` : "";
  return `✦ ANIMSTAR — Palavras Cruzadas de ${puzzle.label}${when}\n` +
    (done ? "✅ Completei a grade de hoje! 🟩🟩🟩" : "🧩 Tô jogando a grade de hoje!") +
    `\nSem spoiler 😄 Jogue também no ANIMSTAR`;
}


const CW_PROGRESS_KEY = "animstar.cruzadinha.v1";
function cwLoadProgress() {
  try {
    return JSON.parse(localStorage.getItem(CW_PROGRESS_KEY) || "{}") || {};
  } catch { return {}; }
}
function cwSaveProgressEntry(dateKey, theme, entry) {
  if (entry?.done) recordGamesStreakDay(dateKey); // 3.4 item 153
  try {
    const all = cwLoadProgress();
    all[`${dateKey}|${theme}`] = entry;
    // Guarda só os últimos 14 dias para não crescer sem fim.
    const cutoff = new Date(`${dateKey}T12:00:00`);
    cutoff.setDate(cutoff.getDate() - 14);
    Object.keys(all).forEach((key) => {
      const day = key.split("|")[0];
      if (new Date(`${day}T12:00:00`) < cutoff) delete all[key];
    });
    localStorage.setItem(CW_PROGRESS_KEY, JSON.stringify(all));
  } catch { /* sem espaço no aparelho: joga sem salvar */ }
}
function cwProgressFor(dateKey, theme) {
  return cwLoadProgress()[`${dateKey}|${theme}`] || null;
}
function cwFormatDate(dateKey) {
  const [year, month, day] = String(dateKey).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    weekday: "long", day: "numeric", month: "long",
  }).format(date);
}

function showGamesView({ scroll = true } = {}) {
  hideAllViews();
  currentView = "games";
  detailState = null;
  const section = document.getElementById("jogos");
  section.hidden = false;
  updateHelpButton();
  updateDrawerActive();
  // Estado do dia em cada cartão (sem spoiler nenhum).
  const today = cwTodayKey();
  const cwStatus = document.getElementById("jogos-cruzadinha-status");
  const doneThemes = ["anime", "serie", "filme"]
    .filter((theme) => cwProgressFor(today, theme)?.done).length;
  cwStatus.textContent = doneThemes === 3
    ? "✅ As 3 grades de hoje completas. Mandou bem!"
    : doneThemes
      ? `🧩 ${doneThemes} de 3 grades de hoje completas`
      : "🧩 Grades de hoje esperando você";
  renderGamesStreak();
  // Registro do banco pode trazer dias antigos (ex.: segunda):
  // redesenha a sequência quando ele chegar.
  loadCrossoverRecord().then(() => {
    if (currentView === "games") renderGamesStreak();
  }).catch(() => {});
  const crossoverStatus = document.getElementById("jogos-crossover-status");
  crossoverStatus.textContent = "🎬 Par novo todo dia + modo infinito";
  const dailyState = crossoverStates.daily;
  if (dailyState?.dateKey === today && dailyState.finished) {
    crossoverStatus.textContent = dailyState.won
      ? "✅ Par de hoje fechado. Mandou bem!"
      : "Par de hoje encerrado — amanhã tem outro";
  }
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
}

let crosswordState = null;
function showCrosswordView(theme = "anime", { scroll = true } = {}) {
  hideAllViews();
  currentView = "crossword";
  detailState = null;
  const section = document.getElementById("cruzadinha");
  section.hidden = false;
  updateHelpButton();
  updateDrawerActive();
  renderCrossword(theme);
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
}

function renderCrossword(theme) {
  const today = cwTodayKey();
  const puzzle = cwGenerate(today, theme);
  const saved = cwProgressFor(today, theme);
  document.getElementById("cruzadinha-data").textContent =
    `grade de ${puzzle.label} · ${cwFormatDate(today)}`;
  const content = document.getElementById("cruzadinha-conteudo");
  content.replaceChildren();

  // Como jogar: explicação na tela, como ele pediu.
  const howto = document.createElement("div");
  howto.className = "cw-howto";
  howto.innerHTML = "<b>Como jogar:</b> toque numa casinha (ou numa "
    + "dica) e digite a palavra. As palavras se cruzam: a letra que "
    + "você já escreveu <b>não muda</b> quando outra palavra passa "
    + "por ela. Para corrigir uma letra, toque na casinha e apague. "
    + "Quando preencher tudo, aperte <b>Conferir</b>. "
    + "Tem grade nova todo dia nos 3 temas — e é só pela diversão, "
    + "sem pontos. ✨";
  content.appendChild(howto);

  const themes = document.createElement("div");
  themes.className = "cw-themes";
  themes.setAttribute("role", "group");
  themes.setAttribute("aria-label", "Tema da cruzadinha");
  [["anime", "🎌 Anime"], ["serie", "📺 Série"], ["filme", "🎬 Filme"]]
    .forEach(([value, label]) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cw-theme-btn";
      btn.setAttribute("aria-pressed", value === theme ? "true" : "false");
      btn.textContent = label;
      if (cwProgressFor(today, value)?.done) {
        const done = document.createElement("span");
        done.className = "cw-done";
        done.textContent = " ✓";
        btn.appendChild(done);
      }
      btn.addEventListener("click", () => {
        if (value !== theme) {
          navigateTo({ name: "crossword", theme: value });
        }
      });
      themes.appendChild(btn);
    });
  content.appendChild(themes);

  // Estado do jogo: letras, quem escreveu cada casinha
  // (filledBy: a palavra dona da letra — é o que protege o
  // cruzamento) e a palavra selecionada.
  const state = {
    puzzle,
    theme,
    date: today,
    letters: {},   // "r,c" → letra digitada
    filledBy: {},  // "r,c" → índice da palavra que escreveu
    current: 0,
    checked: Boolean(saved?.done),
    done: Boolean(saved?.done),
  };
  crosswordState = state;
  if (saved?.letters) {
    Object.entries(saved.letters).forEach(([key, letter]) => {
      if (/^[A-Z]$/.test(letter)) state.letters[key] = letter;
    });
    Object.entries(saved.filledBy || {}).forEach(([key, owner]) => {
      if (Number.isInteger(owner) && puzzle.words[owner]) {
        state.filledBy[key] = owner;
      }
    });
  }

  const wrap = document.createElement("div");
  wrap.className = "cw-wrap";
  const grid = document.createElement("div");
  grid.className = "cw-grid";
  grid.style.gridTemplateColumns = `repeat(${puzzle.cols}, auto)`;
  grid.setAttribute("role", "grid");
  grid.setAttribute("aria-label",
    `Grade da cruzadinha de ${puzzle.label} de hoje`);
  const inputs = new Map(); // "r,c" → input
  const cellEls = new Map();
  const startNums = new Map();
  puzzle.words.forEach((word) => {
    startNums.set(`${word.row},${word.col}`, word.num);
  });
  for (let r = 0; r < puzzle.rows; r += 1) {
    for (let c = 0; c < puzzle.cols; c += 1) {
      const key = `${r},${c}`;
      const cell = document.createElement("div");
      if (puzzle.grid[r][c] === ".") {
        cell.className = "cw-cell cw-cell--empty";
        cell.setAttribute("aria-hidden", "true");
        grid.appendChild(cell);
        continue;
      }
      cell.className = "cw-cell";
      if (startNums.has(key)) {
        const num = document.createElement("span");
        num.className = "cw-cell__num";
        num.textContent = String(startNums.get(key));
        cell.appendChild(num);
      }
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 1;
      input.autocomplete = "off";
      input.autocapitalize = "characters";
      input.spellcheck = false;
      input.setAttribute("aria-label",
        `Casinha linha ${r + 1}, coluna ${c + 1}`);
      input.value = state.letters[key] || "";
      cell.appendChild(input);
      grid.appendChild(cell);
      inputs.set(key, input);
      cellEls.set(key, cell);
    }
  }
  wrap.appendChild(grid);

  const cluesBox = document.createElement("div");
  cluesBox.className = "cw-clues";
  const clueItems = new Map(); // índice da palavra → li
  [["h", "Horizontais →"], ["v", "Verticais ↓"]].forEach(([dir, label]) => {
    const words = puzzle.words
      .map((word, index) => ({ word, index }))
      .filter(({ word }) => word.dir === dir)
      .sort((a, b) => a.word.num - b.word.num);
    if (!words.length) return;
    const heading = document.createElement("h3");
    heading.textContent = label;
    const list = document.createElement("ol");
    words.forEach(({ word, index }) => {
      const li = document.createElement("li");
      li.value = word.num;
      const bold = document.createElement("b");
      bold.textContent = `${word.num}. `;
      li.append(bold, document.createTextNode(
        `${word.clue} (${word.word.length} letras)`));
      li.setAttribute("aria-label",
        `Dica ${word.num}: ${word.clue}`);
      li.addEventListener("click", () => selectWord(index, true));
      list.appendChild(li);
      clueItems.set(index, li);
    });
    cluesBox.append(heading, list);
  });
  wrap.appendChild(cluesBox);
  content.appendChild(wrap);

  const actions = document.createElement("div");
  actions.className = "cw-actions";
  const checkBtn = document.createElement("button");
  checkBtn.type = "button";
  checkBtn.className = "btn btn--cyan";
  checkBtn.textContent = "✓ Conferir";
  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "btn btn--ghost";
  clearBtn.textContent = "Limpar grade";
  const shareBtn = document.createElement("button");
  shareBtn.type = "button";
  shareBtn.className = "btn btn--ghost";
  shareBtn.textContent = "📤 Compartilhar resultado";
  shareBtn.hidden = !state.done;
  actions.append(checkBtn, clearBtn, shareBtn);
  content.appendChild(actions);
  const celebrate = document.createElement("p");
  celebrate.className = "cw-celebrate";
  celebrate.setAttribute("aria-live", "polite");
  content.appendChild(celebrate);

  function wordCells(index) {
    const word = puzzle.words[index];
    return [...word.word].map((_, i) => {
      const r = word.row + (word.dir === "v" ? i : 0);
      const c = word.col + (word.dir === "h" ? i : 0);
      return `${r},${c}`;
    });
  }
  function persist() {
    cwSaveProgressEntry(state.date, state.theme, {
      letters: state.letters,
      filledBy: state.filledBy,
      done: state.done,
    });
  }
  function paint() {
    const currentCells = new Set(wordCells(state.current));
    cellEls.forEach((cell, key) => {
      cell.classList.toggle("is-hl", currentCells.has(key));
      const owner = state.filledBy[key];
      cell.classList.toggle("is-kept",
        Boolean(state.letters[key]) && owner !== undefined
        && owner !== state.current);
      if (state.checked) {
        const [r, c] = key.split(",").map(Number);
        const right = state.letters[key] === puzzle.grid[r][c];
        cell.classList.toggle("is-ok", Boolean(state.letters[key]) && right);
        cell.classList.toggle("is-bad", Boolean(state.letters[key]) && !right);
      } else {
        cell.classList.remove("is-ok", "is-bad");
      }
    });
    clueItems.forEach((li, index) => {
      li.classList.toggle("is-current", index === state.current);
    });
  }
  function focusCell(key) {
    const input = inputs.get(key);
    if (!input) return;
    input.focus({ preventScroll: true });
    try { input.setSelectionRange(1, 1); } catch { /* teclado do aparelho */ }
  }
  function selectWord(index, focus) {
    state.current = index;
    paint();
    if (focus) {
      const cells = wordCells(index);
      const firstEmpty = cells.find((key) => !state.letters[key])
        || cells[0];
      focusCell(firstEmpty);
    }
  }
  function wordsAt(key) {
    return puzzle.words
      .map((word, index) => ({ word, index }))
      .filter(({ index }) => wordCells(index).includes(key))
      .map(({ index }) => index);
  }
  function advanceFrom(key) {
    // Pula as casinhas já preenchidas (letra escrita não muda)
    // e vai para a próxima vazia da palavra atual.
    const cells = wordCells(state.current);
    const at = cells.indexOf(key);
    for (let i = at + 1; i < cells.length; i += 1) {
      if (!state.letters[cells[i]]) { focusCell(cells[i]); return; }
    }
    // Palavra completa: fica na última casinha dela.
    focusCell(cells[cells.length - 1]);
  }
  function typeLetter(key, letter) {
    const owner = state.filledBy[key];
    if (state.letters[key] && owner !== undefined
        && owner !== state.current) {
      // Cruzamento: a letra que já estava fica. Só avança.
      advanceFrom(key);
      return;
    }
    state.letters[key] = letter;
    state.filledBy[key] = state.current;
    state.checked = false;
    if (state.done) { state.done = false; shareBtn.hidden = true; }
    celebrate.textContent = "";
    inputs.get(key).value = letter;
    persist();
    paint();
    advanceFrom(key);
  }
  function eraseCell(key, { deliberate = false } = {}) {
    const owner = state.filledBy[key];
    if (!state.letters[key]) return false;
    if (!deliberate && owner !== undefined && owner !== state.current) {
      return false; // apagar digitando nunca apaga o cruzamento
    }
    delete state.letters[key];
    delete state.filledBy[key];
    state.checked = false;
    if (state.done) { state.done = false; shareBtn.hidden = true; }
    celebrate.textContent = "";
    inputs.get(key).value = "";
    persist();
    paint();
    return true;
  }
  function backspaceFrom(key) {
    if (eraseCell(key)) return; // apaga a própria letra e fica
    // Casinha vazia ou do cruzamento: volta para a anterior da
    // palavra atual sem apagar letra de outra palavra.
    const cells = wordCells(state.current);
    const at = cells.indexOf(key);
    for (let i = at - 1; i >= 0; i -= 1) {
      const owner = state.filledBy[cells[i]];
      if (state.letters[cells[i]] && owner !== undefined
          && owner !== state.current) {
        continue; // pula a letra do cruzamento, sem apagar
      }
      focusCell(cells[i]);
      if (state.letters[cells[i]]) eraseCell(cells[i]);
      return;
    }
  }

  inputs.forEach((input, key) => {
    input.addEventListener("focus", () => {
      const here = wordsAt(key);
      if (here.length && !here.includes(state.current)) {
        state.current = here[0];
      }
      paint();
      try { input.setSelectionRange(input.value.length, input.value.length); }
      catch { /* teclado do aparelho */ }
    });
    input.addEventListener("click", () => {
      // Tocar de novo numa casinha de cruzamento troca o sentido.
      const here = wordsAt(key);
      if (here.length > 1 && document.activeElement === input
          && input.dataset.tapped === "1") {
        const next = here.find((index) => index !== state.current);
        if (next !== undefined) selectWord(next, false);
        focusCell(key);
      }
      input.dataset.tapped = "1";
      setTimeout(() => { delete input.dataset.tapped; }, 600);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Backspace") {
        event.preventDefault();
        // Apagar com a casinha selecionada de propósito (toque
        // nela) corrige qualquer letra; digitando a palavra,
        // o cruzamento fica protegido.
        const deliberate = input.dataset.deliberate === "1";
        if (deliberate && state.letters[key]) {
          eraseCell(key, { deliberate: true });
        } else {
          backspaceFrom(key);
        }
        return;
      }
      if (/^[a-zA-ZÀ-ÿ]$/.test(event.key)) {
        event.preventDefault();
        const letter = event.key.normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "").toUpperCase();
        if (/^[A-Z]$/.test(letter)) typeLetter(key, letter);
        return;
      }
      const arrows = {
        ArrowRight: [0, 1], ArrowLeft: [0, -1],
        ArrowDown: [1, 0], ArrowUp: [-1, 0],
      };
      if (arrows[event.key]) {
        event.preventDefault();
        const [r, c] = key.split(",").map(Number);
        const [dr, dc] = arrows[event.key];
        let nr = r + dr; let nc = c + dc;
        while (nr >= 0 && nc >= 0 && nr < puzzle.rows && nc < puzzle.cols) {
          if (inputs.has(`${nr},${nc}`)) { focusCell(`${nr},${nc}`); break; }
          nr += dr; nc += dc;
        }
      }
    });
    // Teclado do celular: nem todo aparelho manda keydown de
    // letra; o beforeinput/input garante o mesmo comportamento.
    input.addEventListener("beforeinput", (event) => {
      if (event.inputType === "deleteContentBackward") {
        event.preventDefault();
        const deliberate = input.dataset.deliberate === "1";
        if (deliberate && state.letters[key]) {
          eraseCell(key, { deliberate: true });
        } else {
          backspaceFrom(key);
        }
      }
    });
    input.addEventListener("input", () => {
      const raw = input.value || "";
      const letter = raw.normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "").toUpperCase()
        .replace(/[^A-Z]/g, "").slice(-1);
      input.value = state.letters[key] || "";
      if (letter) typeLetter(key, letter);
    });
    input.addEventListener("pointerdown", () => {
      // Toque direto na casinha = correção de propósito pode
      // apagar até letra de cruzamento. Digitar a palavra (o
      // cursor chegando sozinho) não marca isso.
      inputs.forEach((other) => { delete other.dataset.deliberate; });
      input.dataset.deliberate = "1";
    });
  });

  checkBtn.addEventListener("click", () => {
    state.checked = true;
    const total = inputs.size;
    let filled = 0; let right = 0;
    inputs.forEach((input, key) => {
      const [r, c] = key.split(",").map(Number);
      if (state.letters[key]) {
        filled += 1;
        if (state.letters[key] === puzzle.grid[r][c]) right += 1;
      }
    });
    if (right === total) {
      state.done = true;
      shareBtn.hidden = false;
      celebrate.textContent =
        `🎉 Grade de ${puzzle.label} completa! Mandou bem! `
        + "Amanhã tem grade nova. ✨";
      showToast(`🧩 Cruzadinha de ${puzzle.label} completa!`);
    } else if (filled < total) {
      celebrate.textContent =
        `Faltam ${total - filled} casinhas — as verdes já estão certas. 💪`;
    } else {
      celebrate.textContent =
        `${right} de ${total} certas. As vermelhas são para repensar. 💪`;
    }
    persist();
    paint();
    // Atualiza o ✓ do tema sem sair da tela.
    renderCrosswordThemeMarks(today, theme);
  });
  clearBtn.addEventListener("click", () => {
    if (!window.confirm("Limpar a grade de hoje e começar de novo?")) return;
    state.letters = {};
    state.filledBy = {};
    state.checked = false;
    state.done = false;
    shareBtn.hidden = true;
    celebrate.textContent = "";
    inputs.forEach((input) => { input.value = ""; });
    persist();
    paint();
    renderCrosswordThemeMarks(today, theme);
    selectWord(0, true);
  });
  shareBtn.addEventListener("click", () => {
    shareGameResult(cwShareText(puzzle, state.done));
  });

  selectWord(0, false);
  if (state.done) {
    celebrate.textContent =
      `✅ Você já completou a grade de ${puzzle.label} de hoje. `
      + "Amanhã tem outra! ✨";
    paint();
  }
}
function renderCrosswordThemeMarks(today, theme) {
  document.querySelectorAll(".cw-theme-btn").forEach((btn, index) => {
    const value = ["anime", "serie", "filme"][index];
    const hasMark = Boolean(btn.querySelector(".cw-done"));
    const shouldMark = Boolean(cwProgressFor(today, value)?.done);
    if (shouldMark && !hasMark) {
      const done = document.createElement("span");
      done.className = "cw-done";
      done.textContent = " ✓";
      btn.appendChild(done);
    } else if (!shouldMark && hasMark) {
      btn.querySelector(".cw-done").remove();
    }
  });
}
function setupGames() {
  document.getElementById("jogos-voltar")
    .addEventListener("click", () => goBackOrHome());
  document.getElementById("jogos-crossover")
    .addEventListener("click", () => navigateTo({ name: "crossover" }));
  document.getElementById("jogos-cruzadinha")
    .addEventListener("click", () =>
      navigateTo({ name: "crossword", theme: "anime" }));
  document.getElementById("cruzadinha-voltar")
    .addEventListener("click", () => goBackOrHome());
}


/* ---------- 62. Crossover: a corrente de atores ----------
   Partida e chegada são atores da TMDB. A pessoa escolhe um
   título (filme/série) do ator atual, depois um ator do
   elenco, até fechar a corrente no ator de chegada. Cada
   passo é validado contra o elenco real da TMDB.

   v25 — nova temporada (pedido do Sizau em 18/12/2026):
   só atores contemporâneos/conhecidos (o par nº 1 antigo
   tinha atores dos anos 30), sem limite de títulos na
   corrente (passar de 2 só desconta pontos) e pontuação
   zerada para todo mundo, com Diário recomeçando no par
   nº 1 em 19/12/2026. Os dois modos da v24 continuam:
   📅 Diário, igual Termo/Contexto: um par por dia, o MESMO
      para todo mundo, virando à meia-noite de Brasília
      (America/Sao_Paulo). O par de hoje vale 300 pontos;
      jogar uma data passada perdida (arquivo de dias) vale
      100. Os pontos de cada dia contam uma vez só — rejogar
      dia terminado é treino, sem pontos novos. Dia futuro
      não joga.
   ♾️ Infinito: joga toda hora, par novo sorteado, cada
      vitória vale 100 pontos.
   Descontos proporcionais: título além do menor caminho e
   dica tiram pontos (−30/−45 no Diário de hoje, mínimo 30;
   −10/−15 nos outros, mínimo 10). Tudo soma nos pontos
   acumulados (conta, se logado; aparelho, se visitante),
   que alimentam a Calçada da Fama.

   Como o par do dia é igual para todo mundo sem servidor:
   os pares diários são uma lista curada e conferida de
   antemão (passeio real ator→título→ator→título→ator com
   dados TMDB, sem título em comum entre partida e chegada,
   ou seja, menor caminho de exatamente 2 títulos), gravada
   no código. A data escolhe o par por conta fixa: dia nº 1
   = 19/12/2026, e cada dia seguinte anda um número. Assim
   qualquer aparelho, em qualquer data passada, reproduz o
   mesmo par — sem sorteio na hora. Ao abrir, o caminho
   gravado é reconferido nos elencos atuais da TMDB; se a
   TMDB tiver mudado e ele não fechar mais, o jogo procura
   outro caminho curto e, se não achar, avisa honestamente
   em vez de inventar. A lista tem 365 pares e depois
   recomeça (quase um ano sem repetir).

   "Entre amigos" é assíncrono e honesto: link com o mesmo
   par (no Diário, o mesmo dia) e a pontuação a bater, cada
   um joga no seu tempo. */
// CROSSOVER_PURE_START
const CROSSOVER_DAILY_EPOCH = "2026-12-19"; // nova temporada: par diário nº 1
// [partida, título1, ator do meio, título2, chegada]
// Título: "m<id>" = filme, "t<id>" = série, ids da TMDB.
const CROSSOVER_DAILY_PAIRS = [
  [72129, "m646380", 6193, "m27205", 2524], [1372, "m122", 882, "m419704", 287], [8784, "m36557", 1019, "m284052", 72873], [1034681, "m246655", 5530, "m8909", 11701], [73457, "m274870", 72129, "m101299", 237455], [103, "m1949", 3223, "m315635", 1291350],
  [64, "m49026", 1813, "m241259", 30315], [21088, "m5176", 3894, "m534", 1283], [30315, "m241259", 85, "m1878", 2219], [109, "m49051", 7060, "m7453", 9015], [93210, "m140607", 25072, "m246655", 1034681], [59410, "m459992", 79082, "m572802", 7242],
  [85, "m1878", 6941, "m1903", 335], [543530, "m118340", 8691, "m22", 1709], [17288, "m126889", 17051, "m109414", 10990], [11288, "m1368337", 5723, "m245891", 18354], [1640, "m693134", 16851, "m253412", 65731], [37625, "m634649", 15277, "m533535", 54882],
  [10859, "m395992", 131, "m429617", 1291350], [989325, "m42188", 36662, "m7445", 2219], [72129, "m646380", 6193, "m12113", 72873], [9048, "m19913", 24045, "m40807", 18997], [32, "m464052", 1253360, "m343668", 2983], [65731, "m253412", 116, "m508", 7060],
  [1813, "m157336", 1892, "m1213", 1709], [65731, "m83533", 32747, "m10313", 1461], [2975, "m39538", 17419, "m49529", 17287], [1333, "m281338", 57755, "m19908", 55085], [6384, "m603", 1331, "m1771", 30315], [6193, "m12113", 72873, "m72976", 72095],
  [1333, "m99861", 74568, "m22970", 28633], [6193, "m1422", 1892, "m383498", 51990], [934, "m82695", 37632, "m338953", 1019], [78423, "m127585", 5530, "m474350", 1274508], [1253360, "m343668", 2983, "m13809", 2524], [989325, "m283366", 2231, "m99861", 1640],
  [206919, "m419430", 17401, "m9472", 21088], [17288, "m16869", 287, "m318846", 3894], [73457, "m118340", 72095, "m72976", 2176], [1223786, "m87101", 18999, "m634649", 1291350], [1136406, "m1368337", 27578, "m127585", 55089], [27740, "m261392", 44735, "m791373", 935],
  [12073, "m16869", 287, "m383498", 51990], [39459, "m575265", 500, "m75780", 28633], [1372, "m188927", 8691, "m22", 85], [1136406, "m499932", 60898, "m1771", 2176], [18686, "m134", 1230, "m341013", 13014], [10989, "m673", 7056, "m295964", 78423],
  [933238, "m438631", 25072, "m246655", 1034681], [134, "m102382", 54693, "m337404", 2983], [59410, "m371638", 27972, "m70160", 13014], [129104, "m388399", 18999, "m4944", 28633], [17051, "m109414", 10990, "m12445", 9015], [77335, "m49026", 1813, "m82695", 1283],
  [1328, "m122", 114, "m166426", 1017347], [10205, "m198184", 6968, "m127585", 55089], [2888, "m607", 2176, "m72976", 72095], [5469, "m120467", 9642, "m238713", 54882], [117642, "m438631", 3810, "m166426", 1017347], [1640, "m65754", 8784, "m546554", 1274508],
  [9048, "m24428", 12052, "m1213", 1709], [5081, "m290595", 83002, "m474350", 1274508], [1920, "m2022", 15440, "m203801", 73968], [1190668, "m646380", 72129, "m101299", 237455], [932967, "m4922", 287, "m1535", 30082], [2882, "m141052", 18999, "m634649", 30082],
  [131, "m45612", 2954, "m101299", 237455], [60898, "m1771", 2283, "m321612", 10990], [1328, "m121", 114, "m652", 2039], [17244, "m1895", 524, "m44214", 1920], [71189, "m100402", 16828, "m546554", 1274508], [17178, "m34544", 51329, "m295964", 78423],
  [64, "m155", 2037, "m1272", 30082], [1328, "m122", 1333, "m181808", 93210], [65731, "m534", 3894, "m155", 2037], [15277, "m1726", 9048, "m299537", 72095], [27740, "m72976", 72095, "m57158", 30315], [74568, "m616037", 543261, "m157547", 1017347],
  [114019, "m57158", 71580, "m634649", 15277], [74568, "m99861", 2231, "m1895", 7242], [17288, "m1271", 17276, "m205584", 1017347], [21007, "m270487", 1245, "m747188", 1291350], [74568, "m616037", 1892, "m163", 15440], [18999, "m845781", 140, "m1574", 17287],
  [27972, "m70160", 57755, "m6977", 9015], [54882, "m524047", 17276, "m22803", 134], [6384, "m245891", 5293, "m49529", 2983], [56365, "m399361", 880, "m141052", 935], [5293, "m2567", 6193, "m1422", 21657], [7499, "m335984", 224513, "m546554", 1274508],
  [1281, "m118", 1283, "m675", 2039], [1896, "m299534", 71580, "m49517", 2524], [1034681, "m320288", 72129, "m49538", 37153], [3810, "m911430", 287, "m318846", 3894], [935, "m1813", 6384, "m324552", 18354], [5081, "m1275779", 5472, "m207703", 1709],
  [103, "m99861", 17605, "m13809", 2524], [221611, "m631842", 543530, "m616037", 3894], [36662, "m76025", 18473, "m1422", 21657], [18354, "m2048", 2888, "m453405", 30082], [16828, "m99861", 6162, "m8619", 79505], [7242, "m1894", 524, "m300668", 25072],
  [1245, "m747188", 17419, "m49529", 17287], [57755, "m6977", 3810, "m166426", 1017347], [205, "m62215", 1640, "m58", 1709], [3223, "m299536", 71580, "m284052", 72873], [1397778, "m639933", 5293, "m297802", 7242], [139, "m87818", 54693, "m50544", 28633],
  [10980, "m12445", 5469, "m120467", 1291350], [27578, "m127585", 55089, "m246655", 1034681], [3292, "m426063", 5293, "m791373", 935], [2219, "m64682", 6193, "m281957", 93210], [72129, "m320288", 83002, "m474350", 1274508], [93210, "m281957", 2524, "m49026", 3894],
  [18999, "m634649", 37625, "m324786", 1331], [17604, "m299534", 1245, "m747188", 1291350], [2983, "m207703", 2231, "m1895", 17244], [1283, "m11774", 206, "m59859", 989325], [10989, "m674", 10990, "m339988", 543261], [53807, "m505026", 90633, "m297762", 935],
  [11288, "m674", 10980, "m12445", 9015], [60073, "m10096", 103, "m284053", 1372], [529, "m12162", 19034, "m57158", 30315], [11181, "m872585", 1892, "m383498", 21088], [2283, "m335988", 13240, "m1422", 21657], [3061, "m210860", 6162, "m8619", 79505],
  [3141, "m271110", 7060, "m508", 5294], [7060, "m271110", 60898, "m1771", 2176], [27319, "m68718", 6193, "m1422", 21657], [5293, "m747188", 2954, "m101299", 237455], [10872, "m334", 4764, "m12133", 28633], [71580, "m4347", 5530, "m474350", 1274508],
  [543530, "m616037", 934, "m8619", 79505], [6968, "m146233", 131, "m429617", 1291350], [65731, "m18823", 3292, "m76341", 2524], [19034, "m57158", 114, "m1495", 2039], [37153, "m76341", 3292, "m18823", 1019], [1245, "m299534", 19034, "m122917", 30315],
  [10989, "m675", 2039, "m59961", 21657], [9048, "m58224", 206, "m414", 2176], [109, "m122", 114, "m166426", 1017347], [3223, "m299534", 74568, "m58595", 237455], [18686, "m134", 1461, "m303858", 17287], [221611, "m631842", 10989, "m672", 10990],
  [114, "m166426", 3810, "m6977", 9015], [1267329, "m76203", 17288, "m1271", 17287], [10980, "m291805", 57755, "m86838", 72873], [6885, "m341013", 5530, "m127585", 55089], [7060, "m271110", 22226, "m4964", 21088], [10993, "m674", 11288, "m414906", 2954],
  [9273, "m209112", 335, "m298618", 7242], [10990, "m321612", 114019, "m484641", 2037], [1281, "m866", 9015, "m12445", 10993], [934, "m49521", 2975, "m504172", 454], [21088, "m4964", 21007, "m270487", 5469], [529, "m12162", 5469, "m675", 10993],
  [114019, "m57158", 30315, "m1771", 2176], [85, "m11322", 3894, "m49026", 2524], [2037, "m872585", 3223, "m205587", 21657], [72855, "m330459", 21088, "m383498", 54882], [2219, "m634649", 37625, "m324786", 65731], [37153, "m414906", 1333, "m49051", 1331],
  [6193, "m281957", 93210, "m49049", 1372], [1920, "m44214", 60898, "m286217", 5294], [110, "m122", 109, "m49051", 30315], [13548, "m72976", 72873, "m453395", 5294], [103, "m299536", 73457, "m97630", 2983], [72855, "m330459", 21088, "m5176", 3894],
  [2176, "m72976", 27740, "m363088", 22226], [11701, "m37710", 6162, "m38321", 1372], [78423, "m507086", 73457, "m616037", 3894], [234352, "m256591", 2888, "m2048", 18354], [2039, "m6947", 44735, "m791373", 935], [10297, "m686", 9780, "m59962", 2524],
  [110, "m122", 1333, "m61791", 10993], [117642, "m438631", 505710, "m315635", 1291350], [5530, "m4347", 71580, "m284052", 72873], [1315036, "m392044", 11181, "m672", 10990], [30614, "m746036", 5081, "m290595", 237455], [73421, "m152601", 73457, "m118340", 72095],
  [18997, "m559", 205, "m62215", 1640], [51329, "m597208", 112, "m122917", 1331], [60073, "m299534", 543261, "m339988", 10990], [7056, "m295964", 51329, "m1061474", 21088], [10989, "m675", 1283, "m150689", 1640], [18999, "m425909", 22226, "m84892", 10990],
  [2232, "m315635", 15277, "m533535", 54882], [18997, "m6947", 10205, "m147441", 77335], [85, "m866", 13014, "m49517", 2983], [2888, "m41154", 72873, "m72976", 15440], [1159982, "m222935", 5293, "m388", 5294], [91606, "m299536", 16828, "m533535", 54882],
  [543261, "m299534", 17604, "m329865", 72873], [529, "m12162", 5469, "m12445", 9015], [117642, "m297802", 5293, "m1359", 3894], [206919, "m284054", 9780, "m44912", 7242], [85, "m8054", 37625, "m634649", 30082], [21088, "m4964", 41091, "m464052", 935],
  [96066, "m131631", 57755, "m6977", 2176], [335, "m49521", 73968, "m37958", 79505], [1173984, "m333339", 1034681, "m246655", 55089], [134, "m1538", 103, "m284053", 1372], [2975, "m49521", 9273, "m168672", 3894], [51990, "m383498", 21088, "m5176", 934],
  [543530, "m299536", 1245, "m100402", 13014], [550843, "m299534", 16851, "m6977", 9015], [8691, "m299534", 16828, "m1771", 1331], [114019, "m52451", 27319, "m68718", 6193], [819, "m661374", 8784, "m546554", 1274508], [1640, "m693134", 1190668, "m331482", 10990],
  [17051, "m35056", 4238, "m4982", 5294], [109, "m121", 114, "m22", 1709], [54693, "m194662", 2232, "m298618", 7242], [11701, "m9481", 21127, "m353486", 543261], [55085, "m572802", 7242, "m44912", 2983], [287, "m787", 11701, "m1966", 79505],
  [139, "m782", 9642, "m238713", 54882], [17178, "m34544", 51329, "m1061474", 21088], [6162, "m271110", 7060, "m7453", 9015], [110, "m20766", 6885, "m58595", 13014], [19498, "m273481", 5081, "m290595", 237455], [4764, "m118340", 543530, "m299536", 30082],
  [3810, "m166426", 85, "m241259", 30315], [17178, "m2652", 27578, "m27205", 6193], [73968, "m791373", 55085, "m8456", 55089], [44735, "m209112", 73968, "m37958", 79505], [11701, "m1966", 79505, "m37958", 114019], [78423, "m295964", 139, "m249397", 5293],
  [454, "m168672", 9273, "m791373", 55085], [1333, "m99861", 53650, "m49527", 65731], [57755, "m522162", 17178, "m572802", 7242], [2, "m181812", 236695, "m339988", 10990], [6162, "m299536", 8691, "m22", 1709], [27972, "m5255", 31, "m83542", 1331],
  [335, "m340666", 131, "m45612", 21657], [53650, "m49527", 65731, "m324786", 1331], [5530, "m8909", 11701, "m102651", 1017347], [24045, "m605116", 134, "m634649", 1291350], [1019, "m52451", 114, "m122", 110], [27740, "m363088", 454, "m168672", 3894],
  [11701, "m37710", 85, "m866", 13014], [41091, "m4964", 21088, "m330459", 1019], [130640, "m44264", 16851, "m383498", 54882], [7060, "m63492", 73457, "m507086", 78423], [72095, "m122917", 112, "m1164", 287], [44735, "m261392", 5723, "m324552", 18354],
  [16828, "m299534", 16851, "m6977", 9015], [17276, "m1271", 17288, "m320288", 55089], [524, "m44214", 1925, "m324668", 2176], [18997, "m504608", 1303037, "m207703", 2983], [18918, "m72559", 27740, "m72976", 15440], [37625, "m42188", 116, "m166426", 1017347],
  [2888, "m6479", 7056, "m295964", 78423], [1461, "m163", 1925, "m443791", 51990], [1640, "m99861", 71189, "m100402", 13014], [17276, "m22803", 134, "m117251", 28633], [44735, "m209112", 335, "m298618", 7242], [27578, "m1368337", 1136406, "m412656", 1019],
  [204, "m866", 85, "m166426", 1017347], [17838, "m872585", 3223, "m205587", 21657], [13548, "m72976", 72095, "m118340", 543261], [79505, "m1966", 7499, "m335984", 30614], [10989, "m675", 11356, "m420809", 5294], [84497, "m147441", 3894, "m49026", 2524],
  [23532, "m8960", 2888, "m607", 2176], [15440, "m163", 1896, "m205", 73421], [1331, "m122", 1371, "m11322", 85], [1397778, "m450465", 2231, "m207703", 1709], [72129, "m274870", 2975, "m324552", 18354], [5294, "m453395", 550843, "m299536", 543530],
  [12052, "m818", 500, "m75780", 28633], [19034, "m299534", 91606, "m284053", 1372], [73968, "m533535", 15277, "m634649", 30082], [1397778, "m450465", 2231, "m1771", 30315], [53714, "m453395", 5294, "m16320", 54882], [2039, "m675", 1283, "m534", 65731],
  [16828, "m299536", 22970, "m127585", 55089], [1136406, "m429617", 2231, "m207703", 1709], [73968, "m791373", 117642, "m572802", 7242], [51990, "m38745", 70851, "m1581", 9642], [933238, "m693134", 1190668, "m331482", 10990], [204, "m1581", 70851, "m38745", 51990],
  [24045, "m49026", 64, "m12445", 9015], [18973, "m44214", 524, "m752", 1331], [932967, "m4922", 15440, "m72976", 72873], [22970, "m299536", 16851, "m41154", 72873], [37153, "m262500", 204, "m866", 1281], [53714, "m453395", 39459, "m1771", 30315],
  [5293, "m392044", 85, "m118", 1281], [21088, "m294254", 115150, "m166426", 1017347], [96066, "m70160", 13014, "m335977", 1019], [28633, "m597208", 2372, "m68726", 17605], [933238, "m438631", 117642, "m141052", 935], [1920, "m13475", 74568, "m58595", 13014],
  [16851, "m299536", 6162, "m8619", 79505], [93210, "m122906", 2440, "m285", 1709], [13014, "m866", 85, "m338952", 37153], [1281, "m866", 204, "m321697", 72873], [2219, "m7446", 70851, "m38745", 51990], [55085, "m141052", 90633, "m82992", 114019],
  [2231, "m99861", 17605, "m13809", 2524], [4238, "m399402", 17276, "m1271", 17287], [1315036, "m181812", 2, "m207703", 2983], [71580, "m49517", 13014, "m58595", 237455], [77335, "m504949", 11288, "m674", 10993], [9780, "m59962", 2524, "m49026", 3894],
  [2975, "m603", 1331, "m122917", 114019], [996701, "m308266", 224513, "m546554", 1274508], [12073, "m16869", 17288, "m246655", 55089], [19498, "m614917", 2888, "m2048", 18354], [90633, "m35056", 103, "m284053", 1372], [112, "m152760", 1461, "m22947", 21657],
  [78423, "m127585", 72129, "m381283", 93210], [17178, "m70981", 28847, "m522212", 60073], [1461, "m298", 287, "m1535", 30082], [18918, "m384018", 17605, "m13809", 2983], [15277, "m634649", 134, "m117251", 28633], [30614, "m64690", 2372, "m597208", 28633],
  [53650, "m271110", 16828, "m1771", 2176], [96066, "m101299", 72129, "m168672", 454], [5723, "m59859", 206919, "m58233", 17287], [1283, "m12444", 5469, "m18823", 1019], [139, "m87818", 6968, "m127585", 55089], [10205, "m8078", 1920, "m2022", 15440],
  [505710, "m693134", 16851, "m383498", 51990], [17051, "m356305", 17419, "m49529", 17287], [6193, "m640", 9281, "m101299", 13014], [454, "m286217", 30082, "m59859", 989325], [85, "m8054", 37625, "m42188", 989325], [2283, "m314365", 53714, "m284052", 1019],
  [819, "m49040", 25072, "m12113", 72873], [1283, "m829280", 73968, "m533535", 54882], [206919, "m59859", 30082, "m286217", 454], [10993, "m674", 10980, "m752623", 287], [56365, "m8923", 109, "m49051", 1331], [17697, "m453395", 6885, "m58595", 237455],
  [1892, "m616037", 74568, "m290595", 237455], [1328, "m121", 1333, "m284054", 7060], [1223786, "m348350", 9030, "m1640", 454], [287, "m161", 1892, "m44264", 93210], [51990, "m383498", 1892, "m872585", 17838], [11181, "m872585", 1892, "m286217", 454],
  [17244, "m1895", 3061, "m321612", 114019], [933238, "m438631", 3810, "m911430", 287], [880, "m791373", 73968, "m37958", 79505], [90633, "m505026", 53807, "m203801", 15440], [17178, "m310307", 2232, "m315635", 1291350], [130640, "m198277", 116, "m9477", 1019],
  [5723, "m593643", 3292, "m320288", 55089], [22226, "m640146", 19034, "m122917", 1331], [51990, "m293660", 10859, "m533535", 73968], [933238, "m438631", 1640, "m9477", 1019], [96066, "m131634", 932967, "m4922", 15440], [15440, "m4922", 112, "m646380", 6193],
  [776, "m9757", 9030, "m13809", 2524], [7056, "m508", 116, "m345920", 454], [60898, "m1771", 16828, "m546554", 1274508], [1173984, "m333339", 77335, "m299537", 72095], [73421, "m6947", 18997, "m351286", 13014], [21657, "m22947", 18999, "m244786", 129104],
  [60898, "m286217", 454, "m44943", 18354], [1223786, "m348350", 6162, "m8619", 79505], [103, "m24428", 3223, "m58574", 15440], [17604, "m99861", 3223, "m58574", 15440], [85, "m13885", 1283, "m675", 10993],
];

/* Atores contemporâneos e conhecidos do Crossover (v25):
   lista conferida com dados reais da TMDB — vivos, nascidos
   de 1945 para cá, com foto, trabalho recente (2018+) em
   título popular e pelo menos 5 títulos populares desde
   2000. O sorteio do Infinito só usa esta lista, para nunca
   cair ator clássico/obscuro que ninguém conhece. */
const CROSSOVER_KNOWN_ACTORS = [
  3223, 6193, 10980, 85, 2231, 16828, 72129, 10990, 10989, 1245, 74568, 287,
  71580, 73457, 3894, 103, 57755, 2524, 524, 6968, 30614, 2219, 37625, 25072,
  1136406, 5530, 7060, 114, 109, 17288, 44735, 54693, 5293, 2037, 91606, 8691,
  9273, 1333, 17604, 5081, 880, 2888, 21088, 27972, 18999, 5469, 51329, 110,
  1892, 73421, 1896, 65731, 60898, 19034, 2954, 96066, 205, 117642, 12052, 505710,
  17605, 3810, 1813, 22226, 16851, 73968, 131, 134, 2975, 17051, 9048, 116,
  1283, 64, 12073, 1640, 15277, 13014, 1190668, 17838, 6162, 130640, 51990, 53650,
  17419, 30315, 93210, 10859, 11288, 78423, 6384, 139, 90633, 8784, 17244, 2232,
  70851, 37153, 19498, 543530, 529, 53714, 2283, 7242, 2983, 18997, 9281, 56365,
  72873, 234352, 77335, 18686, 31, 17276, 335, 1461, 18918, 1281, 3061, 3292,
  10993, 84497, 237455, 819, 55089, 1397778, 112, 10297, 5294, 1253360, 4238, 1017347,
  23532, 933238, 11701, 2, 21657, 10205, 1328, 32, 932967, 1709, 1331, 59410,
  1315036, 79505, 1019, 989325, 7056, 9642, 776, 13240, 18973, 454, 550843, 934,
  9780, 935, 1920, 27740, 221611, 2882, 17287, 27319, 9015, 206919, 54882, 72855,
  1291350, 204, 21200, 129104, 41091, 72095, 6885, 55085, 996701, 24045, 543261, 7499,
  36662, 2039, 53807, 83002, 1372, 10872, 22970, 887, 41088, 41686, 1159982, 17697,
  1223786, 18354, 11181, 27578, 30082, 1034681, 1274508, 12074, 114019, 4764, 2176, 3141,
  4687, 60073, 15440, 17178, 5723, 1267329, 1173984, 39459, 71189, 21007, 13548, 28633,
];
const CROSSOVER_KNOWN_SET = new Set(CROSSOVER_KNOWN_ACTORS);

function crossoverBaseScore(mode, isToday) {
  return mode === "daily" && isToday ? 300 : 100;
}
function crossoverScore({ mode = "infinite", isToday = false,
  titlesUsed, shortest, hintsUsed, won }) {
  if (!won) return 0;
  const base = crossoverBaseScore(mode, isToday);
  const extra = Math.max(0, (titlesUsed || 0) - (shortest || titlesUsed || 0));
  const extraCost = base === 300 ? 30 : 10;
  const hintCost = base === 300 ? 45 : 15;
  const minimum = base === 300 ? 30 : 10;
  return Math.max(minimum, base - extra * extraCost - (hintsUsed || 0) * hintCost);
}
function crossoverHintCost(mode, isToday) {
  return crossoverBaseScore(mode, isToday) === 300 ? 45 : 15;
}
function crossoverTitleKey(title) {
  return `${title.mediaType}:${title.id}`;
}
function normalizeCrossoverPerson(raw) {
  if (!raw || !raw.id || !raw.name) return null;
  return {
    id: Number(raw.id),
    name: String(raw.name),
    profilePath: raw.profile_path || null,
    popularity: Number(raw.popularity) || 0,
  };
}
function normalizeCrossoverTitle(raw) {
  const mediaType = raw?.media_type;
  const name = raw?.title || raw?.name;
  if (!raw?.id || !name || (mediaType !== "movie" && mediaType !== "tv")) {
    return null;
  }
  if (raw.adult === true) return null;
  const date = raw.release_date || raw.first_air_date || "";
  return {
    id: Number(raw.id),
    mediaType,
    name: String(name),
    year: /^\d{4}/.test(date) ? date.slice(0, 4) : null,
    posterPath: raw.poster_path || null,
    popularity: Number(raw.popularity) || 0,
    voteCount: Number(raw.vote_count) || 0,
    character: raw.character ? String(raw.character) : null,
  };
}
function crossoverChainTitles(chain) {
  return (chain || []).filter((step) => step.kind === "title").length;
}
/* Data de hoje em Brasília (America/Sao_Paulo), "YYYY-MM-DD":
   é ela que decide qual é o par do dia, igual para todo
   mundo, mesmo para quem está em outro fuso. */
function crossoverTodayKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function crossoverDateToUtcMs(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey || "");
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
}
/* Número do par diário de uma data (nº 1 = 19/12/2026), ou
   null para data inválida/anterior ao começo do jogo. */
function crossoverDayNumber(dateKey) {
  const ms = crossoverDateToUtcMs(dateKey);
  const epochMs = crossoverDateToUtcMs(CROSSOVER_DAILY_EPOCH);
  if (ms === null || ms < epochMs) return null;
  return Math.round((ms - epochMs) / 86400000) + 1;
}
function crossoverDateKeyForDayNumber(dayNumber) {
  const epochMs = crossoverDateToUtcMs(CROSSOVER_DAILY_EPOCH);
  const date = new Date(epochMs + (dayNumber - 1) * 86400000);
  return date.toISOString().slice(0, 10);
}
/* O par curado daquela data — mesma conta em todo aparelho. */
function crossoverDailyPairForDate(dateKey) {
  const dayNumber = crossoverDayNumber(dateKey);
  if (!dayNumber || !CROSSOVER_DAILY_PAIRS.length) return null;
  const index = ((dayNumber - 1) * 37) % CROSSOVER_DAILY_PAIRS.length;
  return { dayNumber, pair: CROSSOVER_DAILY_PAIRS[index] };
}
function crossoverFormatDate(dateKey) {
  const ms = crossoverDateToUtcMs(dateKey);
  if (ms === null) return dateKey || "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "UTC", day: "numeric", month: "short", year: "numeric",
  }).format(new Date(ms));
}
// CROSSOVER_PURE_END

const crossoverPersonCache = new Map();
const crossoverTitlesCache = new Map();
const crossoverCastCache = new Map();
let crossoverMode = "daily"; // aba aberta: "daily" | "infinite"
let crossoverState = null; // partida do modo aberto
const crossoverStates = { daily: null, infinite: null };
let crossoverShowArchive = false;
let crossoverToken = 0;
let crossoverRecord = null; // recorde/pontos do logado (SQL v11/v12)
let crossoverDbV12 = null; // null = não sabemos; false = pré-SQL v12
let crossoverDbSeason = null; // 2 = banco já zerado (SQL v13)

const crossoverPhotoUrl = (person, size = "w185") =>
  person?.profilePath ? `${TMDB_CONFIG.image}/${size}${person.profilePath}` : null;
const crossoverPosterUrl = (title) =>
  title?.posterPath ? `${TMDB_CONFIG.image}/w185${title.posterPath}` : null;

async function fetchCrossoverPerson(personId) {
  if (crossoverPersonCache.has(personId)) {
    return crossoverPersonCache.get(personId);
  }
  const raw = await tmdbFetch(`person/${personId}`);
  const person = normalizeCrossoverPerson(raw);
  if (!person) throw new Error("Ator não encontrado na TMDB.");
  crossoverPersonCache.set(personId, person);
  return person;
}

/* Título pelo código gravado do par diário ("m123"/"t123"). */
async function fetchCrossoverTitleByCode(code) {
  const mediaType = code?.startsWith("t") ? "tv" : "movie";
  const id = Number(String(code || "").slice(1));
  if (!id) throw new Error("Título do par diário inválido.");
  const raw = await tmdbFetch(`${mediaType}/${id}`);
  const title = normalizeCrossoverTitle({ ...raw, media_type: mediaType });
  if (!title) throw new Error("Título não encontrado na TMDB.");
  return title;
}

/* Filmografia (atuação) de um ator, títulos mais populares
   primeiro. Título obscuro sem votos fica fora da geração/
   dica, mas continua válido se a pessoa buscar pelo nome —
   a validação é pelo elenco, não por esta lista. */
async function fetchCrossoverTitles(personId) {
  if (crossoverTitlesCache.has(personId)) {
    return crossoverTitlesCache.get(personId);
  }
  const json = await tmdbFetch(`person/${personId}/combined_credits`);
  const seen = new Set();
  const titles = [];
  (Array.isArray(json.cast) ? json.cast : []).forEach((raw) => {
    const title = normalizeCrossoverTitle(raw);
    if (!title) return;
    const key = crossoverTitleKey(title);
    if (seen.has(key)) return;
    seen.add(key);
    titles.push(title);
  });
  titles.sort((a, b) =>
    (b.voteCount - a.voteCount) || (b.popularity - a.popularity));
  crossoverTitlesCache.set(personId, titles);
  return titles;
}

/* Elenco de um título, ordem de crédito da TMDB. */
async function fetchCrossoverCast(title) {
  const key = crossoverTitleKey(title);
  if (crossoverCastCache.has(key)) return crossoverCastCache.get(key);
  const json = await tmdbFetch(`${title.mediaType}/${title.id}/credits`);
  const seen = new Set();
  const cast = [];
  (Array.isArray(json.cast) ? json.cast : [])
    .slice()
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
    .forEach((raw) => {
      const person = normalizeCrossoverPerson(raw);
      if (!person || seen.has(person.id)) return;
      seen.add(person.id);
      cast.push({
        ...person,
        character: raw.character ? String(raw.character) : null,
        order: Number(raw.order) || 0,
      });
    });
  crossoverCastCache.set(key, cast);
  return cast;
}

async function crossoverInBatches(items, size, fn) {
  const results = [];
  for (let i = 0; i < items.length; i += size) {
    const batch = items.slice(i, i + size);
    results.push(...await Promise.all(batch.map(fn)));
  }
  return results;
}

/* Menor caminho (até 2 títulos) entre dois atores, com dados
   reais. Devolve [ator, título, ator, ...] ou null se não
   achar dentro dos limites de busca. */
async function findCrossoverPath(fromPerson, toPerson, { maxTitles = 2 } = {}) {
  if (fromPerson.id === toPerson.id) return [fromPerson];
  const fromTitles = (await fetchCrossoverTitles(fromPerson.id))
    .filter((title) => title.voteCount >= 20)
    .slice(0, 30);
  const casts = (await crossoverInBatches(fromTitles, 6, async (title) => ({
    title,
    cast: await fetchCrossoverCast(title).catch(() => []),
  }))).filter(({ cast }) => cast.some((person) => person.id === fromPerson.id));
  // Correção v26 (dica errada da Bianca): filmografia não basta.
  // Título só entra no caminho se o elenco real (o mesmo que o
  // jogo valida ao jogar) tiver os atores — senão a dica
  // mandava procurar título que o jogo recusava depois.
  for (const { title, cast } of casts) {
    const hit = cast.find((person) => person.id === toPerson.id);
    if (hit) return [fromPerson, title, hit];
  }
  if (maxTitles < 2) return null;

  const targetTitleKeys = new Set(
    (await fetchCrossoverTitles(toPerson.id)).map(crossoverTitleKey)
  );
  const candidates = new Map();
  casts.forEach(({ title, cast }) => {
    cast.slice(0, 25).forEach((person) => {
      if (person.id === fromPerson.id || person.id === toPerson.id) return;
      const current = candidates.get(person.id);
      if (!current || person.popularity > current.person.popularity) {
        candidates.set(person.id, { person, viaTitle: title });
      }
    });
  });
  const ordered = [...candidates.values()]
    .sort((a, b) => b.person.popularity - a.person.popularity)
    .slice(0, 60);
  const checked = await crossoverInBatches(ordered, 6, async (candidate) => {
    const titles = await fetchCrossoverTitles(candidate.person.id)
      .catch(() => []);
    const sharedCandidates = titles.filter((title) =>
      targetTitleKeys.has(crossoverTitleKey(title))
      && crossoverTitleKey(title) !== crossoverTitleKey(candidate.viaTitle))
      .slice(0, 4);
    for (const shared of sharedCandidates) {
      const cast = await fetchCrossoverCast(shared).catch(() => []);
      if (cast.some((person) => person.id === candidate.person.id)
          && cast.some((person) => person.id === toPerson.id)) {
        return { ...candidate, sharedTitle: shared };
      }
    }
    return null;
  });
  const found = checked.find(Boolean);
  if (!found) return null;
  return [fromPerson, found.viaTitle, found.person, found.sharedTitle, toPerson];
}

function crossoverRandomPick(list, random = Math.random) {
  if (!list.length) return null;
  return list[Math.floor(random() * list.length)];
}

/* Par do modo Infinito (v27, item 104): sorteia da lista de
   pares JÁ conferidos (a mesma curadoria do Diário, atores
   contemporâneos/conhecidos, menor caminho de 2 títulos) em
   ordem embaralhada sem repetir. Abre na hora: são só as
   buscas em paralelo dos atores/títulos do par, sem o
   sorteio tentativa-e-erro que demorava e falhava. Se a TMDB
   tiver mudado um elenco, pula para o próximo par da fila. */
function nextInfinitePoolPair() {
  const key = "animstar.crossover.infinite-queue";
  let queue = [];
  try { queue = JSON.parse(localStorage.getItem(key) || "[]"); } catch { queue = []; }
  if (!Array.isArray(queue) || !queue.length) {
    queue = CROSSOVER_DAILY_PAIRS.map((_, index) => index);
    for (let i = queue.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [queue[i], queue[j]] = [queue[j], queue[i]];
    }
  }
  const index = queue.shift();
  try { localStorage.setItem(key, JSON.stringify(queue)); } catch { /* segue */ }
  return CROSSOVER_DAILY_PAIRS[index];
}

async function generateCrossoverPair() {
  let lastError = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      const [startId, titleCode1, middleId, titleCode2, targetId] =
        nextInfinitePoolPair();
      const [start, middle, target, firstTitle, secondTitle] =
        await Promise.all([
          fetchCrossoverPerson(startId),
          fetchCrossoverPerson(middleId),
          fetchCrossoverPerson(targetId),
          fetchCrossoverTitleByCode(titleCode1),
          fetchCrossoverTitleByCode(titleCode2),
        ]);
      const [cast1, cast2] = await Promise.all([
        fetchCrossoverCast(firstTitle),
        fetchCrossoverCast(secondTitle),
      ]);
      const closes = cast1.some((person) => person.id === start.id)
        && cast1.some((person) => person.id === middle.id)
        && cast2.some((person) => person.id === middle.id)
        && cast2.some((person) => person.id === target.id);
      if (!closes) continue; // elenco mudou: próximo par da fila
      return {
        start,
        target,
        shortest: 2,
        knownPath: [start, firstTitle, middle, secondTitle, target],
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error(
    "Não consegui montar um par agora. Toque em “Novo par” para tentar de novo.");
}

/* ---------- Pontos e dias guardados no aparelho ----------
   Visitante guarda tudo aqui; logado guarda na conta (SQL
   v12/v13) e o aparelho vira espelho para o arquivo de dias.
   Nova temporada (v25, pedido do Sizau): pontos, dias,
   recorde e contador do Infinito zeram neste aparelho uma
   única vez — sem apagar nenhuma outra preferência. No
   banco, quem zera é o SQL v13; antes dele, o site mostra
   só os pontos novos deste aparelho e avisa, sem fingir
   que o banco já zerou. */
function migrateCrossoverLocal() {
  try {
    if (localStorage.getItem("animstar.crossover.season") !== "2") {
      const keys = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith("animstar.crossover.")) keys.push(key);
      }
      keys.forEach((key) => localStorage.removeItem(key));
      localStorage.setItem("animstar.crossover.season", "2");
    }
  } catch { /* sem armazenamento, o jogo segue sem guardar */ }
}

function crossoverIdentityKey() {
  return currentUser()?.id || "visitante";
}
function crossoverLocalStats() {
  try {
    const raw = JSON.parse(
      localStorage.getItem("animstar.crossover.localStats") || "null");
    if (raw && typeof raw === "object") {
      return {
        total: Number(raw.total) || 0,
        wins: Number(raw.wins) || 0,
        games: Number(raw.games) || 0,
        dailyWins: Number(raw.dailyWins) || 0,
        infiniteWins: Number(raw.infiniteWins) || 0,
      };
    }
  } catch { /* recomeça */ }
  return { total: 0, wins: 0, games: 0, dailyWins: 0, infiniteWins: 0 };
}
function saveCrossoverLocalStats(stats) {
  try {
    localStorage.setItem("animstar.crossover.localStats", JSON.stringify(stats));
  } catch { /* enfeite */ }
}
function crossoverLocalDaily() {
  try {
    const raw = JSON.parse(localStorage.getItem(
      `animstar.crossover.daily.${crossoverIdentityKey()}`) || "null");
    return raw && typeof raw === "object" ? raw : {};
  } catch { return {}; }
}
function saveCrossoverLocalDaily(map) {
  try {
    localStorage.setItem(
      `animstar.crossover.daily.${crossoverIdentityKey()}`,
      JSON.stringify(map));
  } catch { /* enfeite */ }
}
function crossoverLocalBest() {
  try {
    return Number(localStorage.getItem("animstar.crossover.best")) || 0;
  } catch { return 0; }
}
/* Dias do Diário já terminados: conta (banco) + aparelho. */
function crossoverDailyResultsMap() {
  const map = { ...crossoverLocalDaily() };
  (crossoverRecord?.daily_results || []).forEach((row) => {
    if (row?.date) map[row.date] = { score: Number(row.score) || 0, won: row.won === true };
  });
  return map;
}
function nextInfinitePairNumber() {
  let next = 1;
  try {
    const current = Number(
      localStorage.getItem("animstar.crossover.infinitePair")) || 0;
    next = current + 1;
    localStorage.setItem("animstar.crossover.infinitePair", String(next));
  } catch { /* sem armazenamento, número é só enfeite */ }
  return next;
}

async function loadCrossoverRecord() {
  migrateCrossoverLocal();
  if (!currentUser()) {
    crossoverRecord = null;
    return null;
  }
  try {
    crossoverRecord = await restFetch("/rest/v1/rpc/my_crossover_record", {
      method: "POST", body: {},
    });
    if (crossoverRecord && crossoverRecord.total_points !== undefined) {
      crossoverDbV12 = true;
    }
    crossoverDbSeason = Number(crossoverRecord?.season) || 1;
    if (crossoverRecord?.daily_results) {
      crossoverRecord.daily_results = crossoverRecord.daily_results
        .filter((row) => row?.date >= CROSSOVER_DAILY_EPOCH);
    }
  } catch {
    crossoverRecord = null; // pré-SQL v11: pontos só no aparelho
    crossoverDbSeason = null;
  }
  return crossoverRecord;
}

/* Registra o fim da partida. Diário: pontos contam uma vez
   por data (banco e aparelho conferem); rejogar é treino.
   Devolve { counted, score }. */
async function saveCrossoverResult(state, score, won) {
  migrateCrossoverLocal();
  const isDaily = state.mode === "daily";
  const localDaily = crossoverLocalDaily();
  const alreadyLocal = isDaily && Boolean(localDaily[state.dateKey]);
  const alreadyDb = isDaily && (crossoverRecord?.daily_results || [])
    .some((row) => row?.date === state.dateKey);
  let counted = !(alreadyLocal || alreadyDb);

  if (counted) {
    if (isDaily) {
      localDaily[state.dateKey] = { score, won };
      saveCrossoverLocalDaily(localDaily);
    }
    if (isDaily) recordGamesStreakDay(state.dateKey); // terminou o Diário = dia contado
    const stats = crossoverLocalStats();
    stats.total += score;
    stats.games += 1;
    if (won) {
      stats.wins += 1;
      if (isDaily) stats.dailyWins += 1;
      else stats.infiniteWins += 1;
    }
    saveCrossoverLocalStats(stats);
    try {
      if (score > crossoverLocalBest()) {
        localStorage.setItem("animstar.crossover.best", String(score));
      }
    } catch { /* enfeite */ }
  }

  if (!currentUser() || !counted) return { counted, score };
  try {
    const result = await restFetch(
      "/rest/v1/rpc/record_crossover_result_v2", {
        method: "POST",
        body: {
          p_mode: state.mode,
          p_score: score,
          p_won: won,
          p_play_date: isDaily ? state.dateKey : null,
        },
      });
    crossoverDbV12 = true;
    crossoverDbSeason = Number(result?.season) || crossoverDbSeason || 1;
    if (result && typeof result === "object") {
      const dailyResults = [...(crossoverRecord?.daily_results || [])];
      if (isDaily && result.counted) {
        dailyResults.push({ date: state.dateKey, score, won });
      }
      crossoverRecord = { ...result, daily_results: dailyResults };
      counted = result.counted !== false;
    }
    return { counted, score };
  } catch (error) {
    if (isMissingTableError(error)) {
      // Pré-SQL v12: caminho antigo guarda recorde/vitórias.
      // Na nova temporada ele não soma nada depois do SQL
      // v13 (que zera tudo); antes dele, o que entrar aqui
      // também é zerado quando o v13 rodar.
      crossoverDbV12 = false;
      try {
        const legacy = await restFetch(
          "/rest/v1/rpc/record_crossover_result", {
            method: "POST",
            body: { p_score: score, p_won: won },
          });
        if (legacy && typeof legacy === "object") {
          crossoverRecord = {
            ...legacy,
            season: Number(legacy.season) || 1,
            daily_results: crossoverRecord?.daily_results || [],
          };
          crossoverDbSeason = crossoverRecord.season;
        }
      } catch { /* joga igual, só não guarda no banco */ }
    }
    return { counted, score };
  }
}

function crossoverNewState(fields) {
  return {
    challengeScore: null,
    chain: [{ kind: "actor", person: fields.start }],
    currentActor: fields.start,
    phase: "title",
    pendingTitle: null,
    pendingCast: null,
    hintsUsed: 0,
    lastHintKey: null,
    message: null,
    messageError: false,
    finished: false,
    recorded: false,
    countedPoints: null,
    alreadyPlayed: false,
    ...fields,
  };
}

function showCrossoverView(route = {}, { scroll = true } = {}) {
  hideAllViews();
  currentView = "crossover";
  detailState = null;
  const section = document.getElementById("crossover");
  section.hidden = false;
  updateHelpButton();
  updateDrawerActive();
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
  migrateCrossoverLocal();

  // Guarda a partida do modo que estava aberto.
  if (crossoverState) crossoverStates[crossoverState.mode] = crossoverState;

  const todayKey = crossoverTodayKey();
  let mode = route.mode
    || (route.fromId && route.toId ? "infinite" : crossoverMode);
  if (route.dateKey) mode = "daily";
  crossoverMode = mode;

  if (mode === "daily") {
    const dateKey = route.dateKey || todayKey;
    if (dateKey > todayKey) {
      crossoverState = crossoverStates.daily;
      renderCrossoverNotice(
        `📅 O par de ${crossoverFormatDate(dateKey)} ainda não chegou! `
        + "O Diário vira à meia-noite de Brasília — volte amanhã "
        + "ou jogue um dia anterior no arquivo.",
        { daily: true });
      return;
    }
    if (!crossoverDayNumber(dateKey)) {
      crossoverState = crossoverStates.daily;
      renderCrossoverNotice(
        `📅 O Crossover Diário começou em ${crossoverFormatDate(CROSSOVER_DAILY_EPOCH)} `
        + "(par nº 1). Escolha uma data a partir daí no arquivo de dias.",
        { daily: true });
      return;
    }
    const current = crossoverStates.daily;
    const sameDay = current && current.dateKey === dateKey;
    // Link de desafio sempre recomeça aquele dia (treino, se
    // a pessoa já terminou o dia antes).
    if (sameDay && !(route.challengeScore != null && current.finished)) {
      crossoverState = current;
      if (route.challengeScore != null) {
        current.challengeScore = route.challengeScore;
      }
      renderCrossover();
      return;
    }
    loadCrossoverDaily(dateKey, route.challengeScore ?? null);
    return;
  }

  // Infinito
  if (route.fromId && route.toId && route.fromId !== route.toId) {
    const current = crossoverStates.infinite;
    const sameChallenge = current && !current.finished
      && current.start.id === route.fromId
      && current.target.id === route.toId
      && current.challengeScore === (route.challengeScore ?? null);
    if (sameChallenge) {
      crossoverState = current;
      renderCrossover();
      return;
    }
    loadCrossoverChallengePair(route);
    return;
  }
  if (crossoverStates.infinite) {
    crossoverState = crossoverStates.infinite;
    renderCrossover();
  } else {
    startNewCrossoverPair();
  }
}

function switchCrossoverMode(mode) {
  if (mode === crossoverMode && crossoverState) {
    renderCrossover();
    return;
  }
  navigateTo({ name: "crossover", mode });
}

/* Par do Diário daquela data: lista curada + reconferência
   nos elencos atuais da TMDB. */
async function loadCrossoverDaily(dateKey, challengeScore = null) {
  const token = ++crossoverToken;
  crossoverMode = "daily";
  renderCrossoverLoading("Montando o par do dia…");
  try {
    const found = crossoverDailyPairForDate(dateKey);
    if (!found) throw new Error("Data fora do arquivo do Diário.");
    const [startId, titleCode1, middleId, titleCode2, targetId] = found.pair;
    const [start, middle, target, firstTitle, secondTitle] = await Promise.all([
      fetchCrossoverPerson(startId),
      fetchCrossoverPerson(middleId),
      fetchCrossoverPerson(targetId),
      fetchCrossoverTitleByCode(titleCode1),
      fetchCrossoverTitleByCode(titleCode2),
    ]);
    if (token !== crossoverToken || currentView !== "crossover") return;
    // Reconferir o caminho gravado nos elencos de hoje.
    let knownPath = [start, firstTitle, middle, secondTitle, target];
    let shortest = 2;
    try {
      const [cast1, cast2] = await Promise.all([
        fetchCrossoverCast(firstTitle),
        fetchCrossoverCast(secondTitle),
      ]);
      const closes = cast1.some((person) => person.id === start.id)
        && cast1.some((person) => person.id === middle.id)
        && cast2.some((person) => person.id === middle.id)
        && cast2.some((person) => person.id === target.id);
      if (!closes) {
        // A TMDB mudou desde a curadoria: procura outro
        // caminho curto de verdade, sem inventar.
        const path = await findCrossoverPath(start, target).catch(() => null);
        if (path) {
          knownPath = path;
          shortest = path.filter((step) => step.mediaType).length || 2;
        } else {
          knownPath = null;
        }
      }
    } catch {
      knownPath = null; // dica/desistir tentam de novo na hora
    }
    if (token !== crossoverToken || currentView !== "crossover") return;
    const todayKey = crossoverTodayKey();
    crossoverState = crossoverNewState({
      mode: "daily",
      dateKey,
      dayNumber: found.dayNumber,
      pairNumber: found.dayNumber,
      isToday: dateKey === todayKey,
      start,
      target,
      shortest,
      knownPath,
      challengeScore,
      alreadyPlayed: Boolean(crossoverDailyResultsMap()[dateKey]),
    });
    crossoverStates.daily = crossoverState;
    loadCrossoverRecord().then(() => {
      if (currentView === "crossover" && crossoverMode === "daily"
          && crossoverState?.dateKey === dateKey) {
        crossoverState.alreadyPlayed = Boolean(
          crossoverDailyResultsMap()[dateKey]) && !crossoverState.recorded;
        renderCrossover();
      }
    });
    renderCrossover();
  } catch (error) {
    if (token !== crossoverToken || currentView !== "crossover") return;
    renderCrossoverError(
      "Não consegui montar o par deste dia agora (a TMDB pode estar fora do ar). "
      + "Tente de novo em instantes — o par do dia continua o mesmo.",
      { daily: true, dateKey });
  }
}

/* Par vindo de link de desafio do Infinito: busca os atores
   e confere o menor caminho para rotular e pontuar. */
async function loadCrossoverChallengePair(route) {
  const token = ++crossoverToken;
  crossoverMode = "infinite";
  renderCrossoverLoading("Montando o desafio…");
  try {
    if (!CROSSOVER_KNOWN_SET.has(route.fromId)
        || !CROSSOVER_KNOWN_SET.has(route.toId)) {
      throw new Error("desafio da temporada antiga");
    }
    const [start, target] = await Promise.all([
      fetchCrossoverPerson(route.fromId),
      fetchCrossoverPerson(route.toId),
    ]);
    const path = await findCrossoverPath(start, target).catch(() => null);
    if (token !== crossoverToken || currentView !== "crossover") return;
    const titles = path ? path.filter((step) => step.mediaType).length : 2;
    crossoverState = crossoverNewState({
      mode: "infinite",
      pairNumber: nextInfinitePairNumber(),
      isToday: false,
      start,
      target,
      shortest: titles || 2,
      knownPath: path,
      challengeScore: route.challengeScore ?? null,
    });
    crossoverStates.infinite = crossoverState;
    loadCrossoverRecord().then(() => {
      if (currentView === "crossover") renderCrossover();
    });
    renderCrossover();
  } catch {
    if (token !== crossoverToken || currentView !== "crossover") return;
    renderCrossoverError(
      "Esse desafio é da temporada antiga do Crossover (atores e pontos zeraram). "
      + "Toque em “Novo par” para jogar um par novo, só com atores conhecidos.",
      { daily: false });
  }
}

async function startNewCrossoverPair() {
  const token = ++crossoverToken;
  crossoverMode = "infinite";
  renderCrossoverLoading("Sorteando dois atores e conferindo o caminho…");
  try {
    const pair = await generateCrossoverPair();
    if (token !== crossoverToken || currentView !== "crossover") return;
    crossoverState = crossoverNewState({
      mode: "infinite",
      pairNumber: nextInfinitePairNumber(),
      isToday: false,
      start: pair.start,
      target: pair.target,
      shortest: pair.shortest,
      knownPath: pair.knownPath,
    });
    crossoverStates.infinite = crossoverState;
    loadCrossoverRecord().then(() => {
      if (currentView === "crossover") renderCrossover();
    });
    renderCrossover();
  } catch (error) {
    if (token !== crossoverToken || currentView !== "crossover") return;
    renderCrossoverError(error.message
      || "Não consegui montar um par agora. Toque em “Novo par” para tentar de novo.",
      { daily: false });
  }
}

function buildCrossoverModeTabs() {
  const tabs = document.createElement("div");
  tabs.className = "crossover-modes";
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Modo do Crossover");
  [
    ["daily", "📅 Diário"],
    ["infinite", "♾️ Infinito"],
  ].forEach(([mode, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `crossover-mode${crossoverMode === mode ? " is-active" : ""}`;
    button.textContent = label;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(crossoverMode === mode));
    button.addEventListener("click", () => switchCrossoverMode(mode));
    tabs.appendChild(button);
  });
  if (crossoverMode === "daily") {
    const archive = document.createElement("button");
    archive.type = "button";
    archive.className = "crossover-mode crossover-mode--archive";
    archive.textContent = crossoverShowArchive
      ? "🗓️ Fechar dias" : "🗓️ Dias anteriores";
    archive.setAttribute("aria-expanded", String(crossoverShowArchive));
    archive.addEventListener("click", () => {
      crossoverShowArchive = !crossoverShowArchive;
      if (crossoverShowArchive) {
        loadCrossoverRecord().then(() => {
          if (currentView === "crossover") renderCrossover();
        });
      }
      renderCrossover();
    });
    tabs.appendChild(archive);
  }
  return tabs;
}

/* Arquivo de dias do Diário: lista do dia de hoje até o
   nº 1, marcando vencido/desistiu/não jogado, + escolher
   uma data no calendário. Data futura é recusada. */
function buildCrossoverArchive() {
  const box = document.createElement("div");
  box.className = "crossover-archive";
  const title = document.createElement("h3");
  title.className = "crossover-archive__title";
  title.textContent = "🗓️ Arquivo do Diário";
  const note = document.createElement("p");
  note.className = "profile-box__note";
  note.textContent =
    "Perdeu um dia? Jogue o par daquela data valendo 100 pontos. "
    + "O par de hoje vale 300. Dia já terminado pode rejogar como treino, sem pontos novos.";
  box.append(title, note);

  const todayKey = crossoverTodayKey();
  const todayNumber = crossoverDayNumber(todayKey) || 1;
  const results = crossoverDailyResultsMap();

  const form = document.createElement("form");
  form.className = "crossover-archive__form";
  const label = document.createElement("label");
  label.htmlFor = "crossover-data";
  label.textContent = "Escolher uma data:";
  const input = document.createElement("input");
  input.id = "crossover-data";
  input.type = "date";
  input.min = CROSSOVER_DAILY_EPOCH;
  input.max = todayKey;
  input.value = crossoverState?.dateKey || todayKey;
  const go = document.createElement("button");
  go.type = "submit";
  go.className = "btn btn--cyan btn--small";
  go.textContent = "Jogar esta data";
  form.append(label, input, go);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const dateKey = input.value;
    if (!dateKey || !crossoverDayNumber(dateKey)) {
      showToast(`Escolha uma data a partir de ${crossoverFormatDate(CROSSOVER_DAILY_EPOCH)}. ✦`);
      return;
    }
    if (dateKey > todayKey) {
      showToast("Esse dia ainda não chegou — o Diário vira à meia-noite de Brasília. 📅");
      return;
    }
    crossoverShowArchive = false;
    navigateTo({ name: "crossover", mode: "daily", dateKey });
  });
  box.appendChild(form);

  const list = document.createElement("div");
  list.className = "crossover-archive__list";
  const firstShown = Math.max(1, todayNumber - 89);
  for (let dayNumber = todayNumber; dayNumber >= firstShown; dayNumber -= 1) {
    const dateKey = crossoverDateKeyForDayNumber(dayNumber);
    const result = results[dateKey];
    const isToday = dateKey === todayKey;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "crossover-archive__day"
      + (crossoverState?.dateKey === dateKey ? " is-current" : "");
    const main = document.createElement("span");
    main.className = "crossover-archive__day-main";
    main.textContent = `Par nº ${dayNumber} · ${crossoverFormatDate(dateKey)}`
      + (isToday ? " · hoje" : "");
    const status = document.createElement("span");
    status.className = "crossover-archive__day-status";
    status.textContent = result
      ? (result.won ? `✓ vencido · ${result.score} pts` : "🏳️ desistiu · 0 pts")
      : (isToday ? "▶ jogar hoje · vale 300" : "• não jogado · vale 100");
    button.append(main, status);
    button.setAttribute("aria-label",
      `Jogar o par nº ${dayNumber}, de ${crossoverFormatDate(dateKey)}. ${status.textContent}`);
    button.addEventListener("click", () => {
      crossoverShowArchive = false;
      navigateTo({ name: "crossover", mode: "daily", dateKey });
    });
    list.appendChild(button);
  }
  box.appendChild(list);
  if (firstShown > 1) {
    const more = document.createElement("p");
    more.className = "profile-box__note";
    more.textContent =
      "Dias mais antigos que os 90 da lista dá para abrir pelo calendário aqui em cima.";
    box.appendChild(more);
  }
  return box;
}

function renderCrossoverLoading(text) {
  const content = document.getElementById("crossover-conteudo");
  if (!content) return;
  content.replaceChildren(buildCrossoverModeTabs());
  if (crossoverMode === "daily" && crossoverShowArchive) {
    content.appendChild(buildCrossoverArchive());
  }
  const box = document.createElement("div");
  box.className = "state__box";
  const spinner = document.createElement("div");
  spinner.className = "spinner";
  spinner.setAttribute("aria-hidden", "true");
  const note = document.createElement("p");
  note.textContent = text;
  box.append(spinner, note);
  content.appendChild(box);
}

function renderCrossoverNotice(text, { daily = true } = {}) {
  const content = document.getElementById("crossover-conteudo");
  if (!content) return;
  content.replaceChildren(buildCrossoverModeTabs());
  const box = document.createElement("div");
  box.className = "state__box";
  const note = document.createElement("p");
  note.textContent = text;
  box.appendChild(note);
  const actions = document.createElement("div");
  actions.className = "crossover-actions";
  if (daily) {
    const today = document.createElement("button");
    today.type = "button";
    today.className = "btn btn--amber btn--small";
    today.textContent = "📅 Jogar o par de hoje";
    today.addEventListener("click", () =>
      navigateTo({ name: "crossover", mode: "daily" }));
    const archive = document.createElement("button");
    archive.type = "button";
    archive.className = "btn btn--ghost btn--small";
    archive.textContent = "🗓️ Ver dias anteriores";
    archive.addEventListener("click", () => {
      crossoverShowArchive = true;
      navigateTo({ name: "crossover", mode: "daily" });
    });
    actions.append(today, archive);
  }
  box.appendChild(actions);
  content.appendChild(box);
  if (daily && crossoverShowArchive) {
    content.appendChild(buildCrossoverArchive());
  }
}

function renderCrossoverError(text, { daily = false, dateKey = null } = {}) {
  const content = document.getElementById("crossover-conteudo");
  if (!content) return;
  content.replaceChildren(buildCrossoverModeTabs());
  const box = document.createElement("div");
  box.className = "state__box";
  const note = document.createElement("p");
  note.textContent = text;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "btn btn--ghost btn--small";
  retry.textContent = daily ? "📅 Tentar de novo" : "🎮 Novo par";
  retry.addEventListener("click", () => {
    if (daily) loadCrossoverDaily(dateKey || crossoverTodayKey());
    else startNewCrossoverPair();
  });
  box.append(note, retry);
  content.appendChild(box);
}

function crossoverActorFigure(person, role, isTarget = false,
  clickable = false) {
  // 3.2 item 137: a foto só abre a página do ator DEPOIS de
  // terminar o jogo — durante a partida, nada clicável aqui,
  // para não vazar resposta pela filmografia.
  const figure = document.createElement(
    clickable && person.id ? "button" : "div");
  figure.className = `crossover-actor${isTarget ? " crossover-actor--target" : ""}`
    + (clickable && person.id ? " crossover-actor--link" : "");
  if (clickable && person.id) {
    figure.type = "button";
    figure.setAttribute("aria-label", `Ver página de ${person.name}`);
    figure.title = `Ver página de ${person.name}`;
    figure.addEventListener("click", () => openPerson(person.id));
  }
  const photo = crossoverPhotoUrl(person);
  if (photo) {
    const img = document.createElement("img");
    img.src = photo;
    img.alt = `Foto de ${person.name}`;
    img.loading = "lazy";
    figure.appendChild(img);
  } else {
    const fallback = document.createElement("span");
    fallback.className = "crossover-actor__fallback";
    fallback.textContent = "🎭";
    figure.appendChild(fallback);
  }
  const name = document.createElement("span");
  name.className = "crossover-actor__name";
  name.textContent = person.name;
  const roleEl = document.createElement("span");
  roleEl.className = "crossover-actor__role";
  roleEl.textContent = role;
  figure.append(name, roleEl);
  return figure;
}

function crossoverCurrentScore(state) {
  const titlesUsed = crossoverChainTitles(state.chain)
    + (state.phase === "cast" ? 1 : 0);
  return crossoverScore({
    mode: state.mode,
    isToday: state.isToday,
    titlesUsed: Math.max(titlesUsed, state.shortest),
    shortest: state.shortest,
    hintsUsed: state.hintsUsed,
    won: true,
  });
}
function crossoverFinalScore(state) {
  return crossoverScore({
    mode: state.mode,
    isToday: state.isToday,
    titlesUsed: crossoverChainTitles(state.chain),
    shortest: state.shortest,
    hintsUsed: state.hintsUsed,
    won: state.phase === "won",
  });
}
function crossoverRulesText(state) {
  if (state.mode === "daily" && state.isToday) {
    return "Par de hoje: vale 300 pontos · sem limite de títulos — passar de 2 "
      + "desconta −30 por título extra · −45 por dica · mínimo de 30 ao vencer. "
      + "Pontos contam uma vez por dia.";
  }
  if (state.mode === "daily") {
    return "Data passada: vale 100 pontos · sem limite de títulos — passar de 2 "
      + "desconta −10 por título extra · −15 por dica · mínimo de 10 ao vencer. "
      + "Pontos contam uma vez por dia.";
  }
  return "Cada vitória vale 100 pontos · sem limite de títulos — passar de 2 "
    + "desconta −10 por título extra · −15 por dica · mínimo de 10 ao vencer. "
    + "Jogue quantas vezes quiser!";
}

function renderCrossover() {
  const content = document.getElementById("crossover-conteudo");
  const state = crossoverState;
  if (!content) return;
  if (!state) {
    renderCrossoverLoading("Montando o jogo…");
    return;
  }
  crossoverMode = state.mode;
  content.replaceChildren(buildCrossoverModeTabs());
  if (state.mode === "daily" && crossoverShowArchive) {
    content.appendChild(buildCrossoverArchive());
  }

  const card = document.createElement("div");
  card.className = "crossover-card";

  const head = document.createElement("div");
  head.className = "crossover-head";
  const pair = document.createElement("span");
  pair.className = "crossover-pair";
  pair.textContent = state.mode === "daily"
    ? `📅 Diário · Par nº ${state.dayNumber} · ${crossoverFormatDate(state.dateKey)}`
      + (state.isToday ? " · hoje" : "")
    : `♾️ Infinito · Par nº ${state.pairNumber}`;
  const score = document.createElement("span");
  score.className = "crossover-score";
  const training = state.mode === "daily" && state.alreadyPlayed && !state.recorded;
  score.textContent = state.finished
    ? (state.countedPoints
      ? `Valeu ${state.countedPoints.toLocaleString("pt-BR")} pontos`
      : training || (state.mode === "daily" && state.alreadyPlayed)
        ? "Concluído"
        : `Valeu ${crossoverFinalScore(state).toLocaleString("pt-BR")} pontos`)
    : training
      ? "Concluído"
      : `Vale ${crossoverCurrentScore(state).toLocaleString("pt-BR")}`;
  head.append(pair, score);
  card.appendChild(head);

  const rules = document.createElement("p");
  rules.className = "crossover-rules";
  rules.textContent = crossoverRulesText(state);
  card.appendChild(rules);

  const seasonNote = document.createElement("p");
  seasonNote.className = "crossover-message";
  seasonNote.textContent =
    "✨ Nova temporada do Crossover: só atores contemporâneos e conhecidos, "
    + "e a pontuação zerou para todo mundo — recomeço limpo, do par nº 1.";
  card.appendChild(seasonNote);

  if (training) {
    const note = document.createElement("p");
    note.className = "crossover-message";
    const previous = crossoverDailyResultsMap()[state.dateKey];
    note.textContent = previous
      ? `Você já terminou este dia (${previous.won
        ? `${previous.score} pontos` : "desistiu, 0 pontos"}). `
        + "Rejogar é treino: não soma pontos novos."
      : "Você já terminou este dia. Rejogar é treino: não soma pontos novos.";
    card.appendChild(note);
  }

  const versus = document.createElement("div");
  versus.className = "crossover-versus";
  versus.appendChild(crossoverActorFigure(state.start, "Partida", false, state.finished));
  const middle = document.createElement("div");
  middle.className = "crossover-middle";
  const pathEl = document.createElement("span");
  pathEl.className = "crossover-middle__path";
  pathEl.textContent = "— ○ — ○ —";
  pathEl.setAttribute("aria-hidden", "true");
  const shortestEl = document.createElement("span");
  shortestEl.className = "crossover-middle__shortest";
  shortestEl.textContent = state.shortest === 1
    ? "1 título" : `${state.shortest} títulos`;
  const shortestLabel = document.createElement("span");
  shortestLabel.className = "crossover-middle__label";
  shortestLabel.textContent = "no menor caminho";
  middle.append(pathEl, shortestEl, shortestLabel);
  versus.appendChild(middle);
  versus.appendChild(crossoverActorFigure(state.target, "Chegada", true, state.finished));
  card.appendChild(versus);
  if (state.finished) {
    const actorHint = document.createElement("p");
    actorHint.className = "crossover-message";
    actorHint.textContent =
      "🎭 Toque na foto de um ator para ver a página dele.";
    card.appendChild(actorHint);
  }

  if (state.challengeScore !== null && state.challengeScore !== undefined) {
    const challenge = document.createElement("p");
    challenge.className = "crossover-message";
    challenge.textContent =
      `👥 Desafio entre amigos: fizeram ${state.challengeScore.toLocaleString("pt-BR")} `
      + "pontos neste par. Consegue bater?";
    card.appendChild(challenge);
  }

  // Corrente até aqui.
  const chain = document.createElement("div");
  chain.className = "crossover-chain";
  chain.setAttribute("aria-label", "Sua corrente até aqui");
  state.chain.forEach((step, index) => {
    if (index > 0) {
      const arrow = document.createElement("span");
      arrow.className = "crossover-chain__arrow";
      arrow.textContent = "→";
      chain.appendChild(arrow);
    }
    const label = document.createElement("span");
    if (step.kind === "title") {
      label.className = "crossover-chain__title";
      label.textContent = `🎬 ${step.title.name}`;
    } else {
      label.textContent = step.person.name;
    }
    chain.appendChild(label);
  });
  if (state.phase === "cast" && state.pendingTitle) {
    const arrow = document.createElement("span");
    arrow.className = "crossover-chain__arrow";
    arrow.textContent = "→";
    const label = document.createElement("span");
    label.className = "crossover-chain__title";
    label.textContent = `🎬 ${state.pendingTitle.name}`;
    chain.append(arrow, label);
  }
  card.appendChild(chain);

  if (state.message) {
    const message = document.createElement("p");
    message.className = `crossover-message${state.messageError ? " is-error" : " is-ok"}`;
    message.textContent = state.message;
    card.appendChild(message);
  }

  if (state.phase === "won") {
    card.appendChild(buildCrossoverWin(state));
  } else if (state.phase === "givenup") {
    card.appendChild(buildCrossoverGivenUp(state));
  } else if (state.phase === "title") {
    card.appendChild(buildCrossoverTitleStep(state));
  } else if (state.phase === "cast") {
    card.appendChild(buildCrossoverCastStep(state));
  }

  card.appendChild(buildCrossoverActions(state));
  card.appendChild(buildCrossoverRecordLine());
  content.appendChild(card);
}

function buildCrossoverRecordLine() {
  const record = document.createElement("p");
  record.className = "crossover-record";
  const local = crossoverLocalStats();
  // Só usa os números do banco depois que ele zerou (SQL
  // v13, temporada 2). Antes disso, mostra os pontos novos
  // deste aparelho e avisa — sem fingir que já zerou lá.
  const dbCurrent = currentUser() && crossoverDbSeason === 2
    && crossoverRecord?.total_points !== undefined;
  const total = dbCurrent
    ? Number(crossoverRecord.total_points) || 0
    : local.total;
  const dbBest = dbCurrent
    ? Number(crossoverRecord.best_score) || 0 : 0;
  const best = Math.max(dbBest, crossoverLocalBest());
  const wins = dbCurrent
    ? Number(crossoverRecord.wins) || 0 : local.wins;
  const dailyWins = dbCurrent
    ? Number(crossoverRecord.daily_wins) || 0 : local.dailyWins;
  const infiniteWins = dbCurrent
    ? Number(crossoverRecord.infinite_wins) || 0 : local.infiniteWins;
  if (!total && !best && !wins) {
    record.textContent = currentUser()
      ? "🏆 Vença um par para começar seus pontos acumulados — eles podem ir para a Calçada da Fama."
      : "🏆 Entre na sua conta para guardar seus pontos acumulados e disputar a Calçada da Fama.";
    return record;
  }
  record.textContent =
    `⭐ ${total.toLocaleString("pt-BR")} pontos acumulados`
    + (best ? ` · recorde de ${best.toLocaleString("pt-BR")} numa partida` : "")
    + (wins ? ` · ${wins} ${wins === 1 ? "vitória" : "vitórias"}`
      + ` (📅 ${dailyWins} · ♾️ ${infiniteWins})` : "")
    + (currentUser()
      ? (crossoverDbSeason !== null && crossoverDbSeason < 2
        ? " (nova temporada neste aparelho — os pontos antigos do banco zeram ao rodar o SQL v13)"
        : crossoverDbV12 === false
          ? " (pontos acumulados neste aparelho até a atualização do banco)"
          : "")
      : " (neste aparelho — entre para guardar no perfil)");
  return record;
}

function buildCrossoverTitleStep(state) {
  const step = document.createElement("div");
  step.className = "crossover-step";
  const titlesUsed = crossoverChainTitles(state.chain);
  const kicker = document.createElement("p");
  kicker.className = "crossover-step__kicker";
  kicker.textContent = `Passo ${titlesUsed + 1} · um título`;
  const question = document.createElement("h3");
  question.className = "crossover-step__question";
  question.textContent = `Em que ${state.currentActor.name} trabalhou?`;
  const hint = document.createElement("p");
  hint.className = "crossover-step__hint";
  hint.textContent =
    `Busque um filme ou série do elenco de ${state.currentActor.name}. `
    + `Se o título tiver ${state.target.name}, a corrente fecha na hora.`;
  step.append(kicker, question, hint);

  const form = document.createElement("form");
  form.className = "crossover-search";
  form.setAttribute("role", "search");
  const label = document.createElement("label");
  label.className = "visually-hidden";
  label.htmlFor = "crossover-busca";
  label.textContent = `Buscar título de ${state.currentActor.name}`;
  const input = document.createElement("input");
  input.id = "crossover-busca";
  input.type = "search";
  input.placeholder = "Busque um filme ou série…";
  input.autocomplete = "off";
  input.name = "animstar-busca-crossover";
  input.dataset.lpignore = "true";
  input.dataset.formType = "other";
  input.enterKeyHint = "search";
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.className = "btn btn--cyan";
  submit.textContent = "Buscar";
  form.append(label, input, submit);
  step.appendChild(form);

  const results = document.createElement("div");
  results.className = "crossover-results";
  results.id = "crossover-resultados";
  step.appendChild(results);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (query.length < 2) {
      showToast("Digite pelo menos 2 letras do título. ✦");
      return;
    }
    submit.disabled = true;
    results.replaceChildren();
    const loading = document.createElement("p");
    loading.className = "comments__note";
    loading.textContent = "Buscando na TMDB…";
    results.appendChild(loading);
    try {
      const json = await tmdbFetch("search/multi", {
        query, include_adult: "false",
      });
      const titles = (Array.isArray(json.results) ? json.results : [])
        .map(normalizeCrossoverTitle)
        .filter(Boolean)
        .sort((a, b) => b.popularity - a.popularity)
        .slice(0, 8);
      results.replaceChildren();
      if (!titles.length) {
        const note = document.createElement("p");
        note.className = "comments__note";
        note.textContent =
          "Nenhum filme ou série com esse nome na TMDB. Confira a escrita e tente de novo.";
        results.appendChild(note);
        return;
      }
      titles.forEach((title) => {
        results.appendChild(crossoverTitleResultButton(title, state));
      });
    } catch {
      results.replaceChildren();
      const note = document.createElement("p");
      note.className = "comments__note";
      note.textContent = "Não consegui buscar agora. Verifique sua internet e tente de novo.";
      results.appendChild(note);
    } finally {
      submit.disabled = false;
    }
  });
  return step;
}

function crossoverTitleResultButton(title, state) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "crossover-result";
  const poster = crossoverPosterUrl(title);
  if (poster) {
    const img = document.createElement("img");
    img.src = poster;
    img.alt = "";
    img.loading = "lazy";
    button.appendChild(img);
  } else {
    const fallback = document.createElement("span");
    fallback.className = "crossover-result__fallback";
    fallback.textContent = "🎬";
    button.appendChild(fallback);
  }
  const texts = document.createElement("span");
  texts.className = "crossover-result__texts";
  const name = document.createElement("span");
  name.className = "crossover-result__name";
  name.textContent = title.name;
  const meta = document.createElement("span");
  meta.className = "crossover-result__meta";
  meta.textContent = `${title.mediaType === "movie" ? "Filme" : "Série"}`
    + (title.year ? ` · ${title.year}` : "");
  texts.append(name, meta);
  button.appendChild(texts);
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const cast = await fetchCrossoverCast(title);
      if (!cast.some((person) => person.id === state.currentActor.id)) {
        state.message =
          `${state.currentActor.name} não está no elenco de “${title.name}” `
          + "segundo a TMDB. Tente outro título — sem custo de pontos.";
        state.messageError = true;
        renderCrossover();
        return;
      }
      state.pendingTitle = title;
      state.pendingCast = cast;
      state.phase = "cast";
      state.message = cast.some((person) => person.id === state.target.id)
        ? `🎯 ${state.target.name} está neste elenco! Escolha a chegada para fechar a corrente.`
        : null;
      state.messageError = false;
      renderCrossover();
    } catch {
      state.message = "Não consegui conferir o elenco agora. Tente de novo.";
      state.messageError = true;
      renderCrossover();
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

function buildCrossoverCastStep(state) {
  const step = document.createElement("div");
  step.className = "crossover-step";
  const titlesUsed = crossoverChainTitles(state.chain) + 1;
  const kicker = document.createElement("p");
  kicker.className = "crossover-step__kicker";
  kicker.textContent = `Passo ${titlesUsed} · um ator do elenco`;
  const question = document.createElement("h3");
  question.className = "crossover-step__question";
  question.textContent = `Quem de “${state.pendingTitle.name}” continua a corrente?`;
  const hint = document.createElement("p");
  hint.className = "crossover-step__hint";
  hint.textContent =
    `Escolha um ator do elenco. Se escolher ${state.target.name}, a corrente fecha!`;
  step.append(kicker, question, hint);

  const form = document.createElement("div");
  form.className = "crossover-search";
  const label = document.createElement("label");
  label.className = "visually-hidden";
  label.htmlFor = "crossover-elenco-busca";
  label.textContent = "Filtrar elenco pelo nome";
  const input = document.createElement("input");
  input.id = "crossover-elenco-busca";
  input.type = "search";
  input.placeholder = "Filtrar elenco pelo nome…";
  input.autocomplete = "off";
  input.name = "animstar-busca-elenco";
  input.dataset.lpignore = "true";
  input.dataset.formType = "other";
  form.append(label, input);
  step.appendChild(form);

  const grid = document.createElement("div");
  grid.className = "crossover-cast";
  step.appendChild(grid);

  const chainActorIds = new Set(state.chain
    .filter((item) => item.kind === "actor")
    .map((item) => item.person.id));
  const paint = (filter = "") => {
    grid.replaceChildren();
    const term = filter.trim().toLowerCase();
    const cast = (state.pendingCast || [])
      .filter((person) => !term || person.name.toLowerCase().includes(term))
      .slice(0, 30);
    if (!cast.length) {
      const note = document.createElement("p");
      note.className = "comments__note";
      note.textContent = "Ninguém do elenco com esse nome. Limpe o filtro para ver todos.";
      grid.appendChild(note);
      return;
    }
    cast.forEach((person) => {
      const isTarget = person.id === state.target.id;
      const already = chainActorIds.has(person.id);
      const button = document.createElement("button");
      button.type = "button";
      button.className = `crossover-cast__person${isTarget ? " is-target" : ""}`;
      button.disabled = already;
      button.setAttribute("aria-label", already
        ? `${person.name} já está na sua corrente`
        : `Escolher ${person.name}${isTarget ? " e fechar a corrente" : ""}`);
      const photo = crossoverPhotoUrl(person);
      if (photo) {
        const img = document.createElement("img");
        img.src = photo;
        img.alt = "";
        img.loading = "lazy";
        button.appendChild(img);
      } else {
        const fallback = document.createElement("span");
        fallback.className = "crossover-cast__fallback";
        fallback.textContent = "🎭";
        button.appendChild(fallback);
      }
      const name = document.createElement("span");
      name.className = "crossover-cast__name";
      name.textContent = person.name;
      button.appendChild(name);
      if (person.character) {
        const character = document.createElement("span");
        character.className = "crossover-cast__char";
        character.textContent = `como ${person.character}`;
        button.appendChild(character);
      }
      if (isTarget) {
        const tag = document.createElement("span");
        tag.className = "crossover-result__tag";
        tag.textContent = "🏁 chegada";
        button.appendChild(tag);
      } else if (already) {
        const tag = document.createElement("span");
        tag.className = "crossover-cast__char";
        tag.textContent = "já está na corrente";
        button.appendChild(tag);
      }
      button.addEventListener("click", () => chooseCrossoverActor(person));
      grid.appendChild(button);
    });
  };
  paint();
  input.addEventListener("input", () => paint(input.value));
  return step;
}

async function chooseCrossoverActor(person) {
  const state = crossoverState;
  if (!state || state.phase !== "cast" || !state.pendingTitle) return;
  state.chain.push({ kind: "title", title: state.pendingTitle });
  state.chain.push({ kind: "actor", person });
  state.pendingTitle = null;
  state.pendingCast = null;
  state.currentActor = person;
  state.message = null;
  if (person.id === state.target.id) {
    state.phase = "won";
    state.finished = true;
    const score = crossoverFinalScore(state);
    if (!state.recorded) {
      state.recorded = true;
      const result = await saveCrossoverResult(state, score, true);
      state.countedPoints = result.counted ? score : 0;
      if (state.mode === "daily") state.alreadyPlayed = true;
    }
  } else {
    state.phase = "title";
  }
  renderCrossover();
}


/* ============================================================
   3.3 item 144 — Menores caminhos depois de vencer.
   Botão opcional na tela de vitória (Diário e Infinito) que
   revela até 3 caminhos mais curtos possíveis entre os dois
   atores, como corrente completa. Só depois de terminar —
   durante o jogo nunca aparece — e não muda ponto nenhum.
   Cada caminho é conferido no elenco real da TMDB (a mesma
   validação do jogo; lição da dica errada da Bianca): título
   só entra se o elenco tiver os atores dos dois lados.
   Se só existir 1 ou 2 caminhos conferidos, mostra só eles.
   Título do caminho é clicável e abre a página dele no
   ANIMSTAR; voltar retorna ao jogo terminado, caminhos
   abertos (o estado fica guardado na partida).
   ============================================================ */
async function findCrossoverShortestPaths(state, limit = 3) {
  const fromPerson = state.start;
  const toPerson = state.target;
  const shortest = state.shortest || 2;
  const paths = [];
  const seen = new Set();
  const addPath = (path) => {
    if (!path || paths.length >= limit) return;
    const key = path.map((step) =>
      step.mediaType ? crossoverTitleKey(step) : `p${step.id}`).join(">");
    if (seen.has(key)) return;
    seen.add(key);
    paths.push(path);
  };
  // O caminho já conferido na montagem do par entra primeiro.
  if (state.knownPath?.length) addPath(state.knownPath);
  if (paths.length >= limit) return paths;

  const fromTitles = (await fetchCrossoverTitles(fromPerson.id))
    .filter((title) => title.voteCount >= 20)
    .slice(0, 30);
  const casts = (await crossoverInBatches(fromTitles, 6, async (title) => ({
    title,
    cast: await fetchCrossoverCast(title).catch(() => []),
  }))).filter(({ cast }) =>
    cast.some((person) => person.id === fromPerson.id));

  if (shortest === 1) {
    for (const { title, cast } of casts) {
      const hit = cast.find((person) => person.id === toPerson.id);
      if (hit) addPath([fromPerson, title, hit]);
      if (paths.length >= limit) break;
    }
    return paths;
  }

  const targetTitleKeys = new Set(
    (await fetchCrossoverTitles(toPerson.id)).map(crossoverTitleKey));
  const candidates = new Map();
  casts.forEach(({ title, cast }) => {
    cast.slice(0, 25).forEach((person) => {
      if (person.id === fromPerson.id || person.id === toPerson.id) return;
      const current = candidates.get(person.id);
      if (!current || person.popularity > current.person.popularity) {
        candidates.set(person.id, { person, viaTitle: title });
      }
    });
  });
  const ordered = [...candidates.values()]
    .sort((a, b) => b.person.popularity - a.person.popularity)
    .slice(0, 60);
  // Em lotes: para assim que juntar 3 caminhos diferentes,
  // para a tela de vitória nunca ficar esperando à toa.
  for (let i = 0; i < ordered.length && paths.length < limit; i += 6) {
    const batch = ordered.slice(i, i + 6);
    const checked = await crossoverInBatches(batch, 6, async (candidate) => {
      const titles = await fetchCrossoverTitles(candidate.person.id)
        .catch(() => []);
      const sharedCandidates = titles.filter((title) =>
        targetTitleKeys.has(crossoverTitleKey(title))
        && crossoverTitleKey(title) !== crossoverTitleKey(candidate.viaTitle))
        .slice(0, 4);
      for (const shared of sharedCandidates) {
        const cast = await fetchCrossoverCast(shared).catch(() => []);
        if (cast.some((person) => person.id === candidate.person.id)
            && cast.some((person) => person.id === toPerson.id)) {
          return [fromPerson, candidate.viaTitle, candidate.person,
            shared, toPerson];
        }
      }
      return null;
    });
    checked.forEach(addPath);
  }
  return paths;
}
function crossoverPathTitleSnapshot(title) {
  return {
    externalId: String(title.id),
    title: title.name,
    poster: title.posterPath
      ? `${TMDB_CONFIG.image}/w500${title.posterPath}` : null,
    posterCandidates: title.posterPath
      ? [`${TMDB_CONFIG.image}/w500${title.posterPath}`] : [],
    year: title.year || null,
    totalEpisodes: null,
    totalSeasons: null,
    seasonCounts: null,
    episodeDurationMinutes: null,
    metaLoaded: false,
  };
}
function buildCrossoverPathsBox(state) {
  const wrap = document.createElement("div");
  const paths = state.shortestPaths || [];
  if (!paths.length) {
    const note = document.createElement("p");
    note.className = "crossover-paths__note";
    note.textContent =
      "Não consegui confirmar outro caminho curto agora — "
      + "mas o seu já fechou a corrente! 🎉";
    wrap.appendChild(note);
    return wrap;
  }
  const list = document.createElement("div");
  list.className = "crossover-paths";
  paths.forEach((path, index) => {
    const card = document.createElement("div");
    card.className = "crossover-path";
    const label = document.createElement("span");
    label.className = "crossover-path__label";
    label.textContent = paths.length === 1
      ? "Menor caminho possível"
      : `Menor caminho ${index + 1} de ${paths.length}`;
    card.appendChild(label);
    path.forEach((step, stepIndex) => {
      if (stepIndex > 0) {
        const arrow = document.createElement("span");
        arrow.className = "crossover-path__arrow";
        arrow.textContent = "→";
        arrow.setAttribute("aria-hidden", "true");
        card.appendChild(arrow);
      }
      if (step.mediaType) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "crossover-path__title";
        btn.textContent = `🎬 ${step.name}${step.year ? ` (${step.year})` : ""}`;
        btn.setAttribute("aria-label",
          `Ver a página de ${step.name} no ANIMSTAR`);
        btn.addEventListener("click", () => {
          openDetail(crossoverPathTitleSnapshot(step),
            step.mediaType === "tv" ? MEDIA_TYPES.series : MEDIA_TYPES.movie);
        });
        card.appendChild(btn);
      } else {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "crossover-path__actor";
        btn.textContent = step.name;
        btn.setAttribute("aria-label",
          `Ver a página de ${step.name} no ANIMSTAR`);
        btn.addEventListener("click", () => openPerson(step.id));
        card.appendChild(btn);
      }
    });
    list.appendChild(card);
  });
  const note = document.createElement("p");
  note.className = "crossover-paths__note";
  note.textContent = paths.length < 3
    ? "Esses são os caminhos mais curtos que deu para confirmar no elenco de verdade. Toque num título para ver a página dele."
    : "Toque num título para ver a página dele aqui no ANIMSTAR.";
  list.appendChild(note);
  wrap.appendChild(list);
  return wrap;
}
/* 3.3 item 145: resultado do Crossover para compartilhar,
   sem spoiler — nada de nomes dos atores do par do dia. */
function crossoverShareText(state) {
  const score = crossoverFinalScore(state);
  const titlesUsed = crossoverChainTitles(state.chain);
  const squares = "🟩".repeat(Math.max(1, Math.min(6, titlesUsed)));
  if (state.mode === "daily") {
    const [, month, day] = String(state.dateKey || "").split("-");
    const when = day && month ? ` (${day}/${month})` : "";
    return `🎮 Crossover ANIMSTAR — par do dia${when}\n`
      + `✅ Fechei em ${titlesUsed} ${titlesUsed === 1 ? "título" : "títulos"}`
      + ` · ${score.toLocaleString("pt-BR")} pontos\n`
      + `${squares} Sem spoiler 😄\n`
      + "Jogue também no ANIMSTAR";
  }
  return "🎮 Crossover ANIMSTAR — modo infinito\n"
    + `✅ Liguei os atores em ${titlesUsed} ${titlesUsed === 1 ? "título" : "títulos"}`
    + ` · ${score.toLocaleString("pt-BR")} pontos\n`
    + `${squares} Sem spoiler 😄\n`
    + "Jogue também no ANIMSTAR";
}

function buildCrossoverWin(state) {
  const box = document.createElement("div");
  box.className = "crossover-win";
  const title = document.createElement("p");
  title.className = "crossover-win__title";
  title.textContent = "🎉 Corrente fechada!";
  const score = crossoverFinalScore(state);
  const scoreEl = document.createElement("p");
  scoreEl.className = "crossover-win__score";
  scoreEl.textContent = state.countedPoints
    ? `+${state.countedPoints.toLocaleString("pt-BR")} pontos`
    : `${score.toLocaleString("pt-BR")} pontos (treino)`;
  const detail = document.createElement("p");
  detail.className = "profile-box__note";
  const titlesUsed = crossoverChainTitles(state.chain);
  detail.textContent =
    `Você ligou ${state.start.name} a ${state.target.name} com `
    + `${titlesUsed} ${titlesUsed === 1 ? "título" : "títulos"}`
    + (titlesUsed === state.shortest
      ? " — o menor caminho possível! 🏆"
      : ` (o menor caminho tinha ${state.shortest}).`)
    + (state.hintsUsed
      ? ` Dicas usadas: ${state.hintsUsed}.`
      : " Sem nenhuma dica!")
    + (state.countedPoints
      ? " Os pontos já somaram nos seus pontos acumulados."
      : " Este dia já tinha sido terminado antes, então não soma pontos novos.");
  box.append(title, scoreEl, detail);
  // 3.3 itens 144/145: menores caminhos (opcional, só depois
  // de vencer) + compartilhar resultado sem spoiler.
  const winActions = document.createElement("div");
  winActions.className = "crossover-win__actions";
  const pathsBtn = document.createElement("button");
  pathsBtn.type = "button";
  pathsBtn.className = "btn btn--cyan btn--small";
  pathsBtn.textContent = state.pathsOpen
    ? "🙈 Esconder menores caminhos"
    : "🛤️ Ver menores caminhos";
  pathsBtn.addEventListener("click", async () => {
    if (state.pathsOpen) {
      state.pathsOpen = false;
      renderCrossover();
      return;
    }
    if (!state.shortestPaths) {
      pathsBtn.disabled = true;
      pathsBtn.textContent = "Procurando caminhos… ✨";
      try {
        state.shortestPaths =
          await findCrossoverShortestPaths(state, 3);
      } catch {
        state.shortestPaths = state.knownPath ? [state.knownPath] : [];
      }
    }
    state.pathsOpen = true;
    renderCrossover();
  });
  const shareBtn = document.createElement("button");
  shareBtn.type = "button";
  shareBtn.className = "btn btn--ghost btn--small";
  shareBtn.textContent = "📤 Compartilhar resultado";
  shareBtn.addEventListener("click", () =>
    shareGameResult(crossoverShareText(state)));
  winActions.append(pathsBtn, shareBtn);
  box.appendChild(winActions);
  if (state.pathsOpen) box.appendChild(buildCrossoverPathsBox(state));
  if (state.challengeScore !== null && state.challengeScore !== undefined) {
    const compare = document.createElement("p");
    compare.className = "crossover-message";
    compare.textContent = score > state.challengeScore
      ? `👥 Você bateu o desafio de ${state.challengeScore.toLocaleString("pt-BR")} pontos!`
      : score === state.challengeScore
        ? "👥 Empate com o desafio! Mesmo par, mesma pontuação."
        : `👥 O desafio era ${state.challengeScore.toLocaleString("pt-BR")} pontos — faltou pouco. Revanche?`;
    box.appendChild(compare);
  }
  return box;
}

function buildCrossoverGivenUp(state) {
  const box = document.createElement("div");
  box.className = "crossover-win";
  const title = document.createElement("p");
  title.className = "crossover-win__title";
  title.textContent = "🏳️ Você desistiu desta";
  box.appendChild(title);
  const detail = document.createElement("p");
  detail.className = "profile-box__note";
  if (state.revealedPath?.length) {
    const names = state.revealedPath.map((step) =>
      step.mediaType ? `🎬 ${step.name}` : step.name);
    detail.textContent = `Um caminho possível era: ${names.join(" → ")}`;
  } else {
    detail.textContent =
      "Não consegui revelar um caminho curto agora — mas o par tinha solução.";
  }
  if (state.mode === "daily") {
    detail.textContent += state.countedPoints === 0 && state.wasAlreadyPlayed
      ? " Este dia já estava registrado; rejogar continua sendo treino."
      : " Este dia ficou registrado com 0 pontos — rejogar é treino, sem pontos novos.";
  }
  box.appendChild(detail);
  return box;
}

function buildCrossoverActions(state) {
  const actions = document.createElement("div");
  actions.className = "crossover-actions";
  const add = (label, handler, className = "btn btn--ghost btn--small") => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    button.addEventListener("click", () => handler(button));
    actions.appendChild(button);
    return button;
  };

  if (!state.finished) {
    add(`💡 Pedir dica · −${crossoverHintCost(state.mode, state.isToday)}`,
      async (button) => {
        button.disabled = true;
        try {
          await crossoverHint(state);
        } finally {
          button.disabled = false;
        }
      });
    if (state.chain.length > 1 || state.phase === "cast") {
      add("↩ Desfazer passo", async () => {
        if (state.phase === "cast") {
          state.pendingTitle = null;
          state.pendingCast = null;
          state.phase = "title";
        } else {
          // Volta para a escolha do elenco do título anterior,
          // sem precisar buscar o título de novo.
          state.chain.pop(); // ator escolhido
          const titleStep = state.chain.pop(); // título dele
          const lastActor = [...state.chain].reverse()
            .find((step) => step.kind === "actor");
          state.currentActor = lastActor?.person || state.start;
          if (titleStep?.kind === "title") {
            state.pendingTitle = titleStep.title;
            state.pendingCast = await fetchCrossoverCast(titleStep.title)
              .catch(() => []);
            state.phase = "cast";
          }
        }
        state.message = null;
        renderCrossover();
      });
    }
    add("🏳️ Desistir e revelar", async (button) => {
      button.disabled = true;
      try {
        state.revealedPath = state.knownPath
          || await findCrossoverPath(state.start, state.target).catch(() => null);
        state.phase = "givenup";
        state.finished = true;
        state.wasAlreadyPlayed = state.alreadyPlayed;
        if (!state.recorded) {
          state.recorded = true;
          const result = await saveCrossoverResult(state, 0, false);
          state.countedPoints = 0;
          state.wasAlreadyPlayed = !result.counted;
          if (state.mode === "daily") state.alreadyPlayed = true;
        }
        renderCrossover();
      } finally {
        button.disabled = false;
      }
    });
  }
  add("👥 Desafiar um amigo", () => shareCrossoverChallenge(state));
  if (state.mode === "infinite") {
    add("🎮 Novo par", () => startNewCrossoverPair(), "btn btn--amber btn--small");
  } else if (state.finished) {
    add("↻ Rejogar como treino", () =>
      loadCrossoverDaily(state.dateKey, state.challengeScore));
    if (!state.isToday) {
      add("📅 Par de hoje", () =>
        navigateTo({ name: "crossover", mode: "daily" }),
        "btn btn--amber btn--small");
    }
    add("♾️ Jogar no Infinito", () => switchCrossoverMode("infinite"),
      state.isToday ? "btn btn--amber btn--small" : "btn btn--ghost btn--small");
    add("🗓️ Dias anteriores", () => {
      crossoverShowArchive = true;
      renderCrossover();
    });
  }
  return actions;
}

/* Dica: um título que continua um caminho curto. Na fase do
   título, revela o próximo título de um caminho curto a
   partir do ator atual. Na fase do elenco, revela quem do
   elenco aproxima da chegada. A mesma dica repetida não
   cobra de novo. */
async function crossoverHint(state) {
  const hintKey = state.phase === "cast"
    ? `cast:${crossoverTitleKey(state.pendingTitle)}`
    : `title:${state.currentActor.id}`;
  if (state.lastHintKey === hintKey && state.message) {
    showToast("Essa dica você já pegou — ela está logo acima. ✦");
    return;
  }
  let text = null;
  try {
    if (state.phase === "cast") {
      const targetKeys = new Set(
        (await fetchCrossoverTitles(state.target.id)).map(crossoverTitleKey)
      );
      const chainIds = new Set(state.chain
        .filter((step) => step.kind === "actor")
        .map((step) => step.person.id));
      const candidates = (state.pendingCast || [])
        .filter((person) => !chainIds.has(person.id))
        .slice(0, 25);
      if (candidates.some((person) => person.id === state.target.id)) {
        text = `💡 Dica: ${state.target.name} está neste elenco — escolha a chegada!`;
      } else {
        const checked = await crossoverInBatches(candidates, 6, async (person) => {
          const titles = await fetchCrossoverTitles(person.id).catch(() => []);
          const sharedCandidates = titles.filter((title) =>
            targetKeys.has(crossoverTitleKey(title))
            && crossoverTitleKey(title) !== crossoverTitleKey(state.pendingTitle))
            .slice(0, 4);
          for (const shared of sharedCandidates) {
            const cast = await fetchCrossoverCast(shared).catch(() => []);
            if (cast.some((p) => p.id === person.id)
                && cast.some((p) => p.id === state.target.id)) {
              return { person, shared };
            }
          }
          return null;
        });
        const found = checked.find(Boolean);
        if (found) {
          text = `💡 Dica: escolha ${found.person.name} — depois procure `
            + `por “${found.shared.name}”, que tem ${state.target.name} no elenco.`;
        }
      }
    } else {
      const path = await findCrossoverPath(state.currentActor, state.target);
      const nextTitle = path?.find((step) => step.mediaType);
      const middle = path?.[2];
      if (nextTitle) {
        text = `💡 Dica: procure por “${nextTitle.name}”`
          + (nextTitle.year ? ` (${nextTitle.year})` : "")
          + (middle && middle.id !== state.target.id
            ? ` e depois escolha ${middle.name} no elenco — daí fecha em ${state.target.name}.`
            : ` — ${state.target.name} está no elenco dele!`);
      }
    }
  } catch {
    text = null;
  }
  if (!text) {
    state.message =
      "Não achei uma dica curta agora (a TMDB pode estar lenta). "
      + "Nenhum ponto foi tirado — tente de novo em instantes.";
    state.messageError = true;
    renderCrossover();
    return;
  }
  state.hintsUsed += 1;
  state.lastHintKey = hintKey;
  state.message = text;
  state.messageError = false;
  renderCrossover();
}

/* Entre amigos (assíncrono e honesto): link com o mesmo par
   — no Diário, o mesmo dia — e, se a partida acabou, a
   pontuação a bater. */
async function shareCrossoverChallenge(state) {
  const route = state.mode === "daily"
    ? {
      name: "crossover",
      mode: "daily",
      dateKey: state.dateKey,
      challengeScore: state.phase === "won" ? crossoverFinalScore(state) : null,
    }
    : {
      name: "crossover",
      mode: "infinite",
      fromId: state.start.id,
      toId: state.target.id,
      challengeScore: state.phase === "won" ? crossoverFinalScore(state) : null,
    };
  const url = `${location.origin}${location.pathname}${routeHash(route)}`;
  const text = state.mode === "daily"
    ? `🎮 Desafio Crossover no ANIMSTAR: o par do dia ${crossoverFormatDate(state.dateKey)} `
      + `liga ${state.start.name} a ${state.target.name}. Consegue no menor caminho? ${url}`
    : `🎮 Desafio Crossover no ANIMSTAR: ligue ${state.start.name} a `
      + `${state.target.name} no menor caminho! ${url}`;
  // Desafio registrado vira notificação no sino do amigo (v26).
  if (currentUser()) {
    const target = window.prompt(
      "Quer desafiar alguém pelo @? A pessoa recebe no sininho. Deixe vazio para só compartilhar o link.", "");
    if (target && target.trim()) {
      try {
        const ok = await restFetch("/rest/v1/rpc/notify_crossover_challenge", {
          method: "POST",
          body: {
            target_username: target.trim().replace(/^@/, "").toLowerCase(),
            challenge_hash: routeHash(route),
          },
        });
        showToast(ok
          ? `🎮 Desafio enviado para @${target.trim().replace(/^@/, "")}!`
          : "Não achei essa pessoa (ou ela não pode receber agora). O link continua valendo.");
        return;
      } catch (error) {
        if (!isMissingTableError(error)) {
          showToast("Não consegui enviar pelo sino; vou te dar o link para mandar.");
        }
      }
    }
  }
  try {
    if (navigator.share) {
      await navigator.share({ title: "Desafio Crossover — ANIMSTAR", text, url });
      return;
    }
    throw new Error("sem compartilhamento nativo");
  } catch (error) {
    if (error?.name === "AbortError") return; // pessoa cancelou
    try {
      await navigator.clipboard.writeText(url);
      showToast("👥 Link do desafio copiado! Mande para um amigo jogar o mesmo par.");
    } catch {
      window.prompt("Copie o link do desafio:", url);
    }
  }
}

function setupCrossover() {
  document.getElementById("crossover-voltar")
    .addEventListener("click", () => goBackOrHome());
}


/* ============================================================
   v26 — itens 69–83: social unificado, notificações,
   denúncia/bloqueio, excluir conta, busca por nome, backup,
   Pra você, calendário, Crossover semanal e
   filtros da lista. Pré-SQL v14, cada parte degrada com
   aviso honesto em vez de fingir que funciona.
   ============================================================ */

/* ---------- Bio no perfil (v29, itens 124/125) ----------
   A bio saiu das Configurações: fica só no perfil, em
   caixinha de destaque entre os contadores e os Favoritos,
   para ver e editar no mesmo lugar. No perfil público ela
   aparece na mesma caixinha, só para ler. */
function setBioMessage(text, isOk = false) {
  const box = document.getElementById("perfil-bio-message");
  if (!box) return;
  if (!text) { box.hidden = true; box.textContent = ""; return; }
  box.textContent = text;
  box.classList.toggle("is-ok", isOk);
  box.hidden = false;
}
function updateBioCounter() {
  const input = document.getElementById("perfil-bio-input");
  const counter = document.getElementById("perfil-bio-count");
  if (!input || !counter) return;
  counter.textContent = `${input.value.trim().length} de 160 caracteres`;
}
function setBioEditorOpen(open) {
  const editor = document.getElementById("perfil-bio-editor");
  const editBtn = document.getElementById("perfil-bio-editar");
  if (!editor || !editBtn) return;
  editor.hidden = !open;
  editBtn.setAttribute("aria-expanded", String(open));
  editBtn.textContent = open ? "✏️ Editando a bio…" : "✏️ Editar bio";
  if (open) {
    setBioMessage(null);
    const input = document.getElementById("perfil-bio-input");
    input.value = String(myProfile?.bio || "").trim();
    updateBioCounter();
    input.focus({ preventScroll: true });
  }
}
/* Caixinha da bio para o perfil público (só leitura). */
function buildBioCard(bioText) {
  const text = String(bioText || "").trim();
  if (!text) return null;
  const card = document.createElement("div");
  card.className = "profile-bio-card";
  card.id = "pp-bio";
  const stars = document.createElement("span");
  stars.className = "profile-bio-card__stars";
  stars.setAttribute("aria-hidden", "true");
  stars.textContent = "✦ · ✧ · ✦";
  const label = document.createElement("p");
  label.className = "profile-bio-card__label";
  label.textContent = "✦ Bio";
  const body = document.createElement("p");
  body.className = "profile-bio profile-bio-card__text";
  body.textContent = text;
  card.append(stars, label, body);
  return card;
}
async function saveBio() {
  if (!currentUser()) return;
  const input = document.getElementById("perfil-bio-input");
  const bio = input.value.trim();
  if (bio.length > 160) {
    setBioMessage("A bio pode ter no máximo 160 caracteres.");
    return;
  }
  const button = document.getElementById("perfil-bio-salvar");
  button.disabled = true;
  try {
    const rows = await restFetch(`/rest/v1/profiles?id=eq.${currentUser().id}`, {
      method: "PATCH", body: { bio: bio || null },
      prefer: "return=representation",
    });
    if (Array.isArray(rows) && rows[0]) myProfile = rows[0];
    else if (myProfile) myProfile = { ...myProfile, bio: bio || null };
    setBioEditorOpen(false);
    renderProfile();
    showToast("✦ Bio salva!");
  } catch (error) {
    console.error("ANIMSTAR: falha ao salvar bio", error);
    setBioMessage(isMissingColumnError(error)
      ? "A bio liga depois da atualização do banco (SQL v14)."
      : "Não consegui salvar a bio agora. Verifique sua internet e tente de novo.");
  } finally {
    button.disabled = false;
  }
}

/* ---------- Bloquear / denunciar (item 75) ---------- */
async function toggleBlock(profile, button) {
  if (!currentUser() || !profile?.id) return;
  const me = currentUser().id;
  const isBlocked = blockedByMe.has(profile.id);
  const name = personDisplayName(profile);
  if (!isBlocked && !window.confirm(
    `Bloquear ${name}? Vocês deixam de se seguir, os comentários dessa pessoa somem para você e ela não consegue te seguir nem virar sua amiga.`)) return;
  if (button) button.disabled = true;
  try {
    if (isBlocked) {
      await restFetch(
        `/rest/v1/user_blocks?blocker_id=eq.${me}&blocked_id=eq.${profile.id}`,
        { method: "DELETE" });
      showToast(`${name} desbloqueado(a).`);
    } else {
      await restFetch("/rest/v1/user_blocks", {
        method: "POST",
        body: { blocker_id: me, blocked_id: profile.id },
        prefer: "return=representation",
      });
      showToast(`🚫 ${name} bloqueado(a).`);
    }
    await loadFriendships(true);
    mySocialCounts = null;
    refreshFriendshipUI();
    if (detailState) { renderComments(); }
    if (currentView === "publicProfile" && publicProfileData?.profile?.id === profile.id) {
      showPublicProfileView(profile.username, { scroll: false });
    }
  } catch (error) {
    console.error("ANIMSTAR: falha ao bloquear", error);
    if (button) button.disabled = false;
    showToast(isMissingTableError(error)
      ? "O bloqueio está quase lá: falta rodar o SQL v14 no Supabase."
      : "Não consegui fazer isso agora. Verifique sua internet e tente de novo.");
  }
}

async function reportContent({ commentId = null }, button) {
  if (!currentUser()) {
    openAuthModal("login", "Entre na sua conta para denunciar.");
    return;
  }
  const reason = window.prompt(
    "Denunciar para a moderação. Quer contar o motivo? (opcional)", "");
  if (reason === null) return;
  if (button) button.disabled = true;
  try {
    await restFetch("/rest/v1/comment_reports", {
      method: "POST",
      body: {
        reporter_id: currentUser().id,
        comment_id: commentId,
        reason: reason.trim().slice(0, 300) || null,
      },
      prefer: "return=representation",
    });
    showToast("⚑ Denúncia enviada para a moderação. Obrigado!");
  } catch (error) {
    console.error("ANIMSTAR: falha ao denunciar", error);
    if (button) button.disabled = false;
    showToast(isMissingTableError(error)
      ? "A denúncia está quase lá: falta rodar o SQL v14 no Supabase."
      : /já denunciou|duplicate|23505/i.test(`${error.message} ${error.code}`)
        ? "Você já denunciou isso. A moderação vai olhar. ✦"
        : "Não consegui enviar a denúncia agora.");
  }
}

/* Denúncias para o admin, no próprio perfil. */
async function renderAdminReports() {
  const box = document.getElementById("perfil-denuncias");
  if (!box) return;
  box.replaceChildren();
  if (!currentUser() || !isAdmin()) return;
  let rows = [];
  try {
    rows = await restFetch(
      "/rest/v1/comment_reports?select=*&status=eq.pending&order=created_at.desc&limit=50");
  } catch { return; }
  if (!Array.isArray(rows) || !rows.length) return;
  const wrap = document.createElement("div");
  wrap.className = "profile-box";
  const title = document.createElement("h3");
  title.className = "profile-box__title";
  title.textContent = `⚑ Denúncias esperando (${rows.length})`;
  wrap.appendChild(title);
  rows.forEach((report) => {
    const item = document.createElement("div");
    item.className = "report-item";
    const text = document.createElement("p");
    text.className = "profile-box__note";
    text.textContent = "Comentário denunciado"
      + `${report.reason ? `: “${report.reason}”` : " (sem motivo)"}`
      + ` · ${formatCommentDate(report.created_at)}`;
    const actions = document.createElement("div");
    actions.className = "profile-box__actions";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn btn--danger btn--small";
    remove.textContent = "Apagar comentário";
    remove.addEventListener("click", async () => {
      if (!window.confirm("Apagar o conteúdo denunciado?")) return;
      try {
        await restFetch(`/rest/v1/comments?id=eq.${report.comment_id}`, { method: "DELETE" });
        await restFetch(`/rest/v1/comment_reports?id=eq.${report.id}`, {
          method: "PATCH", body: { status: "resolved" },
          prefer: "return=representation",
        }).catch(() => {});
        showToast("Conteúdo apagado e denúncia resolvida.");
        renderAdminReports();
      } catch { showToast("Não consegui apagar agora."); }
    });
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "btn btn--ghost btn--small";
    dismiss.textContent = "Descartar denúncia";
    dismiss.addEventListener("click", async () => {
      try {
        await restFetch(`/rest/v1/comment_reports?id=eq.${report.id}`, {
          method: "PATCH", body: { status: "dismissed" },
          prefer: "return=representation",
        });
        renderAdminReports();
      } catch { showToast("Não consegui descartar agora."); }
    });
    actions.append(remove, dismiss);
    item.append(text, actions);
    wrap.appendChild(item);
  });
  box.appendChild(wrap);
}

/* v28 item 116: aba de moderação no perfil do admin —
   comentários públicos de todo mundo, com atalho para o
   título e apagar. Só aparece para is_admin (só o Sizau,
   garantido pelo SQL v16); comentários já são públicos e
   nenhuma lista privada/e-mail entra aqui. */
let adminCommentsOffset = 0;
let adminCommentsToken = 0;
async function renderAdminComments({ append = false } = {}) {
  const box = document.getElementById("perfil-moderacao-comentarios");
  if (!box) return;
  if (!currentUser() || !isAdmin()) { box.replaceChildren(); return; }
  const token = ++adminCommentsToken;
  if (!append) {
    adminCommentsOffset = 0;
    box.replaceChildren();
    const loading = document.createElement("p");
    loading.className = "profile-box__note";
    loading.textContent = "Carregando comentários públicos…";
    box.appendChild(loading);
  }
  let rows = [];
  try {
    rows = await restFetch(
      "/rest/v1/comments?select=*&order=created_at.desc&limit=50"
      + `&offset=${adminCommentsOffset}`) || [];
  } catch {
    if (token !== adminCommentsToken || append) return;
    box.replaceChildren();
    const note = document.createElement("p");
    note.className = "profile-box__note";
    note.textContent = "Não consegui carregar os comentários agora.";
    box.appendChild(note);
    return;
  }
  if (token !== adminCommentsToken) return;
  const authors = await fetchCommentAuthors(rows.map((r) => r.user_id))
    .catch(() => new Map());
  // Nome do título: anime em lote na Kitsu; série/filme pelo
  // que já estiver na lista/detalhes, senão só o tipo (sem inventar).
  const animeIds = [...new Set(rows
    .filter((r) => r.media_type === "anime").map((r) => String(r.external_id)))];
  const animeTitles = new Map();
  if (animeIds.length) {
    try {
      const response = await fetch(
        `${KITSU_API}?filter[id]=${animeIds.join(",")}`
        + "&page[limit]=50&fields[anime]=canonicalTitle",
        { headers: { Accept: "application/vnd.api+json" } });
      if (response.ok) {
        const json = await response.json();
        (json.data || []).forEach((entry) => animeTitles.set(
          String(entry.id), entry.attributes?.canonicalTitle));
      }
    } catch { /* atalho continua valendo sem o nome */ }
  }
  if (token !== adminCommentsToken) return;
  let list = box.querySelector(".moderation-comments");
  if (!append || !list) {
    box.replaceChildren();
    const title = document.createElement("h4");
    title.className = "achievements__subtitle";
    title.textContent = "💬 Comentários públicos recentes";
    box.appendChild(title);
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "profile-box__note";
      empty.textContent = "Nenhum comentário ainda.";
      box.appendChild(empty);
      return;
    }
    list = document.createElement("ul");
    list.className = "moderation-comments";
    box.appendChild(list);
  }
  rows.forEach((comment) => {
    const author = authors.get(comment.user_id);
    const mediaType = MEDIA_TYPES[comment.media_type] || MEDIA_TYPES.anime;
    const knownTitle = comment.media_type === "anime"
      ? animeTitles.get(String(comment.external_id))
      : (detailSnapshots.get(`${comment.media_type}:${comment.external_id}`)?.snapshot?.title
        || [...myItems.values()].find((item) =>
          item.media_type === comment.media_type
          && String(item.external_id) === String(comment.external_id))?.title_snapshot);
    const li = document.createElement("li");
    li.className = "moderation-comment";
    const head = document.createElement("div");
    head.className = "moderation-comment__head";
    const authorBtn = document.createElement("button");
    authorBtn.type = "button";
    authorBtn.className = "comment__author-btn";
    const authorName = author?.display_name?.trim() || author?.username || "Usuário ANIMSTAR";
    authorBtn.textContent = author?.username
      ? `${authorName} (@${author.username})` : authorName;
    if (author?.username) {
      authorBtn.addEventListener("click", () => openPublicProfile(author.username));
    } else {
      authorBtn.disabled = true;
    }
    const date = document.createElement("span");
    date.className = "comment__date";
    date.textContent = formatCommentDate(comment.created_at)
      + (comment.parent_id ? " · resposta" : "");
    head.append(authorBtn, date);
    const titleBtn = document.createElement("button");
    titleBtn.type = "button";
    titleBtn.className = "moderation-comment__title";
    titleBtn.textContent = `↗ ${knownTitle || mediaType.singular}`;
    titleBtn.setAttribute("aria-label",
      `Abrir ${knownTitle || mediaType.singular} (${mediaType.singular})`);
    titleBtn.addEventListener("click", () => navigateTo({
      name: "detail", mediaType: comment.media_type,
      externalId: String(comment.external_id),
    }));
    const body = document.createElement("p");
    body.className = "comment__body";
    if (comment.is_spoiler) {
      body.textContent = "⚠ Spoiler — toque para revelar";
      body.classList.add("moderation-comment__spoiler");
      body.addEventListener("click", () => {
        body.textContent = comment.body;
        body.classList.remove("moderation-comment__spoiler");
      }, { once: true });
    } else {
      body.textContent = comment.body;
    }
    const actions = document.createElement("div");
    actions.className = "profile-box__actions";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn btn--danger btn--small";
    remove.textContent = "Apagar comentário";
    remove.addEventListener("click", async () => {
      if (!window.confirm("Apagar este comentário? (moderação)")) return;
      remove.disabled = true;
      try {
        await restFetch(`/rest/v1/comments?id=eq.${comment.id}`, { method: "DELETE" });
        li.remove();
        showToast("✓ Comentário apagado.");
      } catch {
        remove.disabled = false;
        showToast("Não consegui apagar agora.");
      }
    });
    actions.appendChild(remove);
    li.append(head, titleBtn, body, actions);
    list.appendChild(li);
  });
  box.querySelector(".moderation-more")?.remove();
  if (rows.length === 50) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "btn btn--ghost btn--small moderation-more";
    more.textContent = "Ver comentários mais antigos";
    more.addEventListener("click", () => {
      adminCommentsOffset += 50;
      renderAdminComments({ append: true });
    });
    box.appendChild(more);
  }
}

/* ---------- Notificações (item 74): sino dentro do app ----------
   Sem push do sistema operacional nesta rodada: o sino avisa
   dentro do ANIMSTAR (ao abrir, a cada minuto e ao voltar
   para a aba). Só as próprias notificações, pelo banco. */
let notificationsCache = [];
let notificationsAvailable = null;
let notificationsTimer = null;

function updateNotificationBadges(unread) {
  [["notificacoes-badge"], ["drawer-notifications-badge"]].forEach(([id]) => {
    const badge = document.getElementById(id);
    if (!badge) return;
    badge.textContent = unread ? String(Math.min(unread, 99)) : "";
    badge.hidden = !unread;
  });
  const bell = document.getElementById("notificacoes-btn");
  if (bell) {
    bell.setAttribute("aria-label", unread
      ? `Abrir notificações (${unread} não lida${unread === 1 ? "" : "s"})`
      : "Abrir notificações");
  }
}

async function refreshNotifications() {
  if (!currentUser()) { updateNotificationBadges(0); return []; }
  try {
    const rows = await restFetch(
      "/rest/v1/notifications?select=*&order=created_at.desc&limit=50");
    notificationsCache = Array.isArray(rows) ? rows : [];
    notificationsAvailable = true;
  } catch (error) {
    if (isMissingTableError(error)) notificationsAvailable = false;
    notificationsCache = [];
  }
  updateNotificationBadges(
    notificationsCache.filter((n) => !n.read_at).length);
  return notificationsCache;
}

function notificationText(notification, actor) {
  const name = actor ? personDisplayName(actor) : "Alguém";
  const payload = notification.payload || {};
  switch (notification.type) {
    case "new_follower":
      return `👥 ${name} começou a te seguir. Siga de volta para virarem amigos!`;
    case "friend":
      return `⭐ Agora você e ${name} são amigos!`;
    case "comment_reply":
      return `💬 ${name} respondeu seu comentário${payload.title ? ` em “${payload.title}”` : ""}.`;
    case "comment_like":
      return `♥ ${name} curtiu seu comentário${payload.title ? ` em “${payload.title}”` : ""}.`;
    case "crossover_challenge":
      return `🎮 ${name} te desafiou no Crossover!`;
    case "episode_new":
      return `📺 Episódio novo de “${payload.title || "um título da sua lista"}” hoje!`;
    case "recommendation":
      return `🎁 ${name} te indicou “${payload.title || "um título"}”. Quer colocar na sua lista?`;
    case "level_up":
      return `${payload.level_icon || "⭐"} Você subiu para o nível ${payload.level_number || ""} — ${payload.level_name || "novo nível"}!`;
    case "medal":
      return `${payload.medal_icon || "🏅"} Medalha conquistada: ${payload.medal_title || "nova medalha"}!`;
    case "weekly_champion":
      return `🏅 Você foi a estrela da semana no ANIMSTAR! Quem mais assistiu na semana passada foi você.`;
    default:
      return `✦ ${name} interagiu com você.`;
  }
}

async function openNotification(notification) {
  try {
    if (!notification.read_at) {
      await restFetch(`/rest/v1/notifications?id=eq.${notification.id}`, {
        method: "PATCH", body: { read_at: new Date().toISOString() },
        prefer: "return=representation",
      });
      notification.read_at = new Date().toISOString();
      updateNotificationBadges(
        notificationsCache.filter((n) => !n.read_at).length);
    }
  } catch { /* marcar lida é best-effort */ }
  const payload = notification.payload || {};
  if (notification.type === "crossover_challenge" && payload.hash) {
    location.hash = payload.hash;
    return;
  }
  if (["weekly_champion", "level_up", "medal"].includes(notification.type)) {
    navigateTo({ name: "profile" });
    return;
  }
  if (["comment_reply", "comment_like", "episode_new", "recommendation"]
      .includes(notification.type)
      && payload.media_type && payload.external_id) {
    navigateTo({ name: "detail", mediaType: payload.media_type,
      externalId: String(payload.external_id) });
    return;
  }
  if (payload.actor_username) {
    openPublicProfile(payload.actor_username);
    return;
  }
  navigateTo({ name: "friends" });
}

async function showNotificationsView({ scroll = true } = {}) {
  hideAllViews();
  currentView = "notifications";
  detailState = null;
  const section = document.getElementById("notificacoes");
  section.hidden = false;
  updateHelpButton();
  updateDrawerActive();
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
  const box = document.getElementById("notificacoes-conteudo");
  box.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "comments__note";
  loading.textContent = "Carregando notificações…";
  box.appendChild(loading);
  await refreshNotifications();
  if (currentView !== "notifications") return;
  box.replaceChildren();
  if (notificationsAvailable === false) {
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent = "🔔 As notificações estão quase lá! Elas ligam depois da atualização do banco (SQL v14).";
    box.appendChild(note);
    return;
  }
  if (!notificationsCache.length) {
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent = "Nenhuma notificação ainda. Quando alguém te seguir, responder seu comentário ou te desafiar no Crossover, aparece aqui. ✦";
    box.appendChild(note);
    return;
  }
  await fetchProfilesByIds(
    notificationsCache.map((n) => n.actor_id)).catch(() => {});
  const list = document.createElement("ul");
  list.className = "notifications-list";
  notificationsCache.forEach((notification) => {
    const actor = friendProfiles.get(notification.actor_id);
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = `notification-item${notification.read_at ? "" : " is-unread"}`;
    if (actor) button.appendChild(createAvatarFor(actor, personDisplayName(actor), "avatar--small"));
    const texts = document.createElement("span");
    texts.className = "notification-item__texts";
    const text = document.createElement("span");
    text.textContent = notificationText(notification, actor);
    const date = document.createElement("span");
    date.className = "notification-item__date";
    date.textContent = formatCommentDate(notification.created_at);
    texts.append(text, date);
    button.appendChild(texts);
    button.addEventListener("click", () => openNotification(notification));
    li.appendChild(button);
    // Indicação (item 109): aceitar/recusar aqui mesmo.
    const payload = notification.payload || {};
    if (notification.type === "recommendation" && !payload.decided
        && payload.media_type && payload.external_id) {
      const actions = document.createElement("div");
      actions.className = "notification-actions";
      const decide = async (decision) => {
        actions.querySelectorAll("button").forEach((b) => { b.disabled = true; });
        try {
          if (decision === "accepted") {
            const mediaType = MEDIA_TYPES[payload.media_type] || MEDIA_TYPES.anime;
            const already = myItems.has(itemKey(
              mediaType.id, payload.source || mediaType.source, payload.external_id));
            if (!already) {
              await addSnapshotToList({
                externalId: String(payload.external_id),
                title: payload.title || "Título indicado",
                poster: payload.poster || null,
                posterCandidates: payload.poster ? [payload.poster] : [],
                totalEpisodes: null, totalSeasons: null, seasonCounts: null,
                episodeDurationMinutes: null, genres: null, ageRating: null,
                metaLoaded: false,
              }, mediaType, "want");
            }
            showToast(already
              ? "Esse título já estava na sua lista. ✦"
              : `✦ “${payload.title}” entrou no seu Quero ver!`);
          } else {
            showToast("Indicação recusada. Sem problema! ✦");
          }
          await restFetch(`/rest/v1/notifications?id=eq.${notification.id}`, {
            method: "PATCH",
            body: {
              read_at: new Date().toISOString(),
              payload: { ...payload, decided: decision },
            },
            prefer: "return=representation",
          }).catch(() => {});
          notification.payload = { ...payload, decided: decision };
          notification.read_at = new Date().toISOString();
          actions.remove();
          button.classList.remove("is-unread");
          updateNotificationBadges(
            notificationsCache.filter((n) => !n.read_at).length);
        } catch (error) {
          console.error("ANIMSTAR: falha ao decidir indicação", error);
          showToast("Não consegui fazer isso agora. Tente de novo.");
          actions.querySelectorAll("button").forEach((b) => { b.disabled = false; });
        }
      };
      const accept = document.createElement("button");
      accept.type = "button";
      accept.className = "btn btn--amber btn--small";
      accept.textContent = "✓ Colocar no Quero ver";
      accept.addEventListener("click", () => decide("accepted"));
      const decline = document.createElement("button");
      decline.type = "button";
      decline.className = "btn btn--ghost btn--small";
      decline.textContent = "Recusar";
      decline.addEventListener("click", () => decide("declined"));
      actions.append(accept, decline);
      li.appendChild(actions);
    }
    list.appendChild(li);
  });
  box.appendChild(list);
}

function setupNotifications() {
  document.getElementById("notificacoes-btn")
    .addEventListener("click", () => navigateTo({ name: "notifications" }));
  document.getElementById("notificacoes-voltar")
    .addEventListener("click", () => goBackOrHome());
  document.getElementById("notificacoes-lidas")
    .addEventListener("click", async () => {
      if (!currentUser()) return;
      try {
        await restFetch(
          `/rest/v1/notifications?user_id=eq.${currentUser().id}&read_at=is.null`,
          { method: "PATCH", body: { read_at: new Date().toISOString() },
            prefer: "return=representation" });
        notificationsCache.forEach((n) => { n.read_at = n.read_at || new Date().toISOString(); });
        updateNotificationBadges(0);
        showNotificationsView({ scroll: false });
      } catch { showToast("Não consegui marcar como lidas agora."); }
    });
  if (!notificationsTimer) {
    notificationsTimer = setInterval(() => {
      if (currentUser() && !document.hidden) refreshNotifications().catch(() => {});
    }, 60000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && currentUser()) refreshNotifications().catch(() => {});
    });
  }
}

/* ---------- Backup exportável (item 78) ---------- */
function downloadTextFile(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function exportBackup(kind) {
  if (!currentUser()) return;
  if (!myItemsLoaded) await loadMyItems().catch(() => {});
  await loadMyTags().catch(() => {});
  const items = [...myItems.values()];
  const stamp = new Date().toISOString().slice(0, 10);
  if (kind === "csv") {
    const escape = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const lines = [[
      "tipo", "titulo", "pasta", "episodio_atual", "temporada_atual",
      "total_episodios", "nota", "generos", "comecou_em", "terminou_em",
      "etiquetas",
    ].join(";")];
    items.forEach((item) => lines.push([
      item.media_type, item.title_snapshot, STATUS_LABELS[item.status] || item.status,
      item.current_episode ?? "", item.current_season ?? "",
      item.total_episodes ?? "", item.rating ?? "",
      (itemGenres(item) || []).join(", "),
      item.started_on || "", item.finished_on || "",
      tagsForItem(item).join(", "),
    ].map(escape).join(";")));
    downloadTextFile(`animstar-minha-lista-${stamp}.csv`,
      "﻿" + lines.join("\n"), "text/csv;charset=utf-8");
  } else {
    let favorites = [];
    try { favorites = await fetchFavorites(currentUser().id); } catch { /* opcional */ }
    const data = {
      app: "ANIMSTAR",
      exportado_em: new Date().toISOString(),
      perfil: myProfile ? {
        username: myProfile.username,
        display_name: myProfile.display_name,
        bio: myProfile.bio || null,
        medalhas_em_destaque: getMyFeaturedMedalIds(),
        membro_desde: myProfile.created_at || null,
      } : null,
      favoritos: favorites || [],
      lista: items.map((item) => ({
        ...item,
        etiquetas: tagsForItem(item),
      })),
    };
    downloadTextFile(`animstar-backup-${stamp}.json`,
      JSON.stringify(data, null, 2), "application/json");
  }
  showToast("💾 Backup baixado!");
}

/* ---------- Excluir a própria conta (item 76) ---------- */
async function deleteMyAccount() {
  if (!currentUser()) return;
  const message = document.getElementById("excluir-message");
  const fail = (text) => { message.textContent = text; message.hidden = false; };
  message.hidden = true;
  const password = document.getElementById("excluir-senha").value;
  const confirmation = document.getElementById("excluir-confirmacao").value.trim();
  if (confirmation !== "EXCLUIR") {
    fail("Digite EXCLUIR (em maiúsculas) para confirmar.");
    return;
  }
  if (!password) {
    fail("Digite sua senha atual para confirmar que é você.");
    return;
  }
  const button = document.getElementById("excluir-conta-btn");
  button.disabled = true;
  try {
    // Confirma a senha de verdade antes de apagar qualquer coisa.
    await supabaseFetch("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: { email: currentUser().email, password },
    });
  } catch {
    button.disabled = false;
    fail("Senha não confere. Nada foi apagado.");
    return;
  }
  if (!window.confirm("Última chance: apagar sua conta e todos os seus dados para sempre?")) {
    button.disabled = false;
    return;
  }
  try {
    await restFetch("/rest/v1/rpc/delete_my_account", {
      method: "POST", body: {},
    });
  } catch (error) {
    console.error("ANIMSTAR: falha ao excluir conta", error);
    button.disabled = false;
    fail(isMissingTableError(error)
      ? "A exclusão de conta liga depois da atualização do banco (SQL v14). Nada foi apagado."
      : "Não consegui excluir agora. Nada foi apagado; tente de novo em instantes.");
    return;
  }
  saveSession(null);
  myProfile = null;
  myItems = new Map();
  myItemsLoaded = false;
  friendships = []; myFollows = []; myBlocks = []; blockedByMe = new Set();
  notificationsCache = [];
  updateAuthUI();
  updateNotificationBadges(0);
  restartPresence();
  showToast("Sua conta e seus dados foram apagados. Obrigado por ter feito parte do ANIMSTAR. ✦");
  navigateTo({ name: "home" }, { replace: true });
}


/* ============================================================
   3.3 item 145 — Compartilhar resultado dos jogos, estilo
   Termo: textinho bonito, SEM spoiler (nada de resposta,
   atores ou palavras), para colar no WhatsApp e trazer
   gente nova. Compartilhar nativo do aparelho quando existe;
   senão copia e avisa. Quem cancela o compartilhamento não
   recebe erro nem cópia forçada.
   ============================================================ */
async function shareGameResult(text) {
  const url = `${location.origin}${location.pathname}`;
  try {
    if (navigator.share) {
      await navigator.share({ title: "ANIMSTAR", text, url });
      return true;
    }
    throw new Error("sem compartilhamento nativo");
  } catch (error) {
    if (error?.name === "AbortError") return false;
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      showToast("📋 Resultado copiado! É só colar no WhatsApp.");
      return true;
    } catch {
      window.prompt("Copie o resultado:", `${text}\n${url}`);
      return true;
    }
  }
}

/* ---------- Pra você (item 79; 3.2 item 135) ----------
   Só temporadas de fato já lançadas: mini-temporada/especial
   fora, temporada ainda não lançada fora (ex.: 3ª de
   Apotecária). Quem já assistiu a 1ª temporada pode receber
   a 2ª como continuação — buscada na cadeia principal da
   Kitsu a partir dos animes concluídos da lista, sem repetir
   nada que já esteja nela. */
let forYouToken = 0;
async function fetchForYouContinuations(mediaType, affinity, todayKey) {
  if (mediaType.id !== "anime") return [];
  const completed = [...myItems.values()]
    .filter((item) => item.media_type === "anime"
      && item.source === "kitsu" && item.status === "completed")
    .slice(0, 24);
  const found = await Promise.allSettled(completed.map(async (item) => {
    const relations = await fetchAnimeRelations(item.external_id);
    const next = relations?.next;
    if (!next?.raw) return null;
    const snapshot = next.snapshot;
    const key = itemKey("anime", "kitsu", snapshot.externalId);
    if (myItems.has(key)) return null;
    const candidate = {
      entry: next.raw,
      snapshot,
      genres: itemGenres(item),
      vote: snapshot.vote,
      popularityScore: 0.8,
      key,
      continuationOf: item.title_snapshot,
    };
    return isForYouCandidate(candidate, "anime", todayKey)
      ? candidate : null;
  }));
  const seen = new Set();
  return found
    .filter((r) => r.status === "fulfilled" && r.value)
    .map((r) => r.value)
    .filter((c) => !seen.has(c.key) && seen.add(c.key))
    .sort((a, b) => surpriseCandidateWeight(b, affinity)
      - surpriseCandidateWeight(a, affinity))
    .slice(0, 4);
}
async function loadForYou(mediaType) {
  const section = document.getElementById("pra-voce");
  if (!section) return;
  if (!currentUser()) { section.hidden = true; return; }
  const token = ++forYouToken;
  try {
    if (!myItemsLoaded) await loadMyItems().catch(() => {});
    const affinity = genreAffinity(normalizedMyItems(), mediaType.id);
    const topGenres = topAffinityGenres(affinity, 3);
    if (!topGenres.length) { section.hidden = true; return; }
    const todayKey = localDateKey(new Date());
    const [pool, continuations] = await Promise.all([
      fetchSurprisePool(mediaType, affinity),
      fetchForYouContinuations(mediaType, affinity, todayKey)
        .catch(() => []),
    ]);
    if (token !== forYouToken || currentView !== "home"
        || activeMediaType !== mediaType.id) return;
    const continuationKeys = new Set(continuations.map((c) => c.key));
    let rest = pool
      .filter((candidate) => !myItems.has(candidate.key)
        && !continuationKeys.has(candidate.key)
        && isForYouCandidate(candidate, mediaType.id, todayKey))
      .sort((a, b) => surpriseCandidateWeight(b, affinity)
        - surpriseCandidateWeight(a, affinity));
    if (mediaType.id === "anime") {
      // 3.3 item 139: continuação só depois de assistir a
      // anterior — a 2ª temporada nunca aparece ao lado da 1ª
      // para quem ainda não viu a 1ª (ex.: Code Geass). As
      // continuações de verdade já vêm de
      // fetchForYouContinuations; aqui o resto do catálogo
      // passa pelo mesmo filtro de ordem.
      rest = await filterBySeasonOrder(rest.slice(0, 36));
      if (token !== forYouToken || currentView !== "home"
          || activeMediaType !== mediaType.id) return;
    }
    // Continuação entra na frente: é o próximo passo natural
    // de quem terminou a temporada anterior.
    const picks = [...continuations, ...rest].slice(0, 12);
    if (!picks.length) { section.hidden = true; return; }
    document.getElementById("pra-voce-note").textContent =
      continuations.length
        ? "continuações do que você terminou e títulos dos gêneros que você mais assiste"
        : `porque você assiste muito ${topGenres.join(", ").toLowerCase()}`;
    const grid = document.getElementById("pra-voce-grid");
    grid.replaceChildren();
    const fragment = document.createDocumentFragment();
    const seenPick = new Set();
    picks.filter((c) => !seenPick.has(c.key) && seenPick.add(c.key))
      .forEach((candidate) =>
        fragment.appendChild(createCard(candidate.entry, mediaType)));
    grid.appendChild(fragment);
    document.getElementById("pra-voce-state").replaceChildren();
    section.hidden = false;
    refreshCardButtons();
  } catch (error) {
    console.error("ANIMSTAR: falha no Pra você", error);
    if (token === forYouToken) section.hidden = true;
  }
}

/* ---------- Calendário da semana (v27, itens 96/97) ----------
   Estilo Crunchyroll: grade de segunda a domingo só com o que
   está lançando episódio agora, dos títulos da lista em
   Assistindo, Quero ver e Dropado (Já assisti fica fora,
   porque acabou). Quem só volta depois (ex.: Frieren em
   2027) vai para a seção "Voltam depois", sem poluir a
   semana. Anime: dia/horário do broadcast oficial do
   MyAnimeList convertido para Brasília. Série: próximo
   episódio da TMDB. Sem data na fonte, sem data inventada. */
function setupCalendar() {
  document.getElementById("calendario-voltar")
    .addEventListener("click", () => goBackOrHome());
}

const WEEKDAY_PT_SHORT = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];
function weekdayIndexOfDateKey(dateKey) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  return (date.getUTCDay() + 6) % 7; // segunda = 0
}
function addDaysToDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function calendarInfoFor(item) {
  const today = localDateKey(new Date());
  try {
    if (item.media_type === "anime") {
      const page = await fetchAnimePage({
        "filter[id]": String(item.external_id),
        "fields[anime]": "canonicalTitle,startDate,status",
      });
      const attrs = page.items[0]?.attributes || {};
      const mal = await fetchMalAnime(item.external_id);
      const airing = attrs.status === "current"
        || mal?.status === "currently_airing";
      if (airing && mal?.broadcast) {
        return { kind: "weekly", weekday: mal.broadcast.weekday,
          time: mal.broadcast.time,
          label: `Episódio novo · ${mal.broadcast.label} (horário de Brasília)` };
      }
      if (attrs.startDate && attrs.startDate > today) {
        return { kind: "later", date: attrs.startDate, label: "Estreia" };
      }
      if (mal?.startDate && mal.startDate > today) {
        return { kind: "later", date: mal.startDate, label: "Estreia (MyAnimeList)" };
      }
      if (airing) {
        return { kind: "airing", date: null,
          label: MAL_CONFIG.clientId
            ? "Em exibição — o MyAnimeList não informa dia/horário deste"
            : "Em exibição — dia e horário ligam com a chave do MyAnimeList" };
      }
      if (attrs.status === "upcoming" || attrs.status === "tba"
          || mal?.status === "not_yet_aired") {
        return { kind: "later", date: null,
          label: "Volta depois — sem data anunciada" };
      }
      return null;
    }
    if (item.media_type === "series") {
      const data = await tmdbFetch(`tv/${item.external_id}`);
      const next = data.next_episode_to_air;
      if (next?.air_date && next.air_date >= today
          && next.air_date <= addDaysToDateKey(today, 6)) {
        return { kind: "weekly",
          weekday: weekdayIndexOfDateKey(next.air_date), time: null,
          date: next.air_date,
          label: `Episódio novo (T${next.season_number} E${next.episode_number})` };
      }
      if (next?.air_date && next.air_date > today) {
        return { kind: "later", date: next.air_date,
          label: `Próximo episódio (T${next.season_number} E${next.episode_number})` };
      }
      if (data.first_air_date && data.first_air_date > today) {
        return { kind: "later", date: data.first_air_date,
          label: "Estreia da série" };
      }
      if (["Returning Series", "In Production", "Planned"]
          .includes(data.status)) {
        return { kind: "later", date: null,
          label: "Volta depois — sem data anunciada" };
      }
      return null;
    }
    const data = await tmdbFetch(`movie/${item.external_id}`);
    if (data.release_date && data.release_date >= today
        && data.release_date <= addDaysToDateKey(today, 6)) {
      return { kind: "weekly",
        weekday: weekdayIndexOfDateKey(data.release_date), time: null,
        date: data.release_date, label: "Estreia do filme" };
    }
    if (data.release_date && data.release_date > today) {
      return { kind: "later", date: data.release_date,
        label: "Estreia do filme" };
    }
    return null;
  } catch {
    return undefined; // erro de rede ≠ sem data
  }
}

/* Lembrete de episódio novo no sininho (v27 item 106): quando
   um título da lista lança episódio hoje, o banco cria a
   notificação uma vez só por título/dia (RPC no SQL v15).
   Antes do SQL, falha em silêncio — nada quebra. */
async function notifyEpisodeNewToday(rows) {
  if (!currentUser()) return;
  const today = localDateKey(new Date());
  const todayWeekday = weekdayIndexOfDateKey(today);
  const due = rows.filter(({ info }) => info?.kind === "weekly"
    && (info.date === today
      || (!info.date && info.weekday === todayWeekday)));
  for (const { item } of due.slice(0, 20)) {
    const guardKey = `animstar.episode-reminder.${item.media_type}.${item.external_id}.${today}`;
    try {
      if (localStorage.getItem(guardKey)) continue;
      localStorage.setItem(guardKey, "1");
    } catch { /* segue sem trava local; o banco deduplica */ }
    restFetch("/rest/v1/rpc/notify_episode_new", {
      method: "POST",
      body: {
        p_media_type: item.media_type,
        p_source: item.source,
        p_external_id: String(item.external_id),
        p_title: item.title_snapshot,
        p_date: today,
      },
    }).then(() => refreshNotifications()).catch(() => {});
  }
}

async function showCalendarView({ scroll = true } = {}) {
  hideAllViews();
  currentView = "calendar";
  detailState = null;
  const section = document.getElementById("calendario");
  section.hidden = false;
  updateHelpButton();
  updateDrawerActive();
  if (scroll) section.scrollIntoView({ behavior: "smooth" });
  const box = document.getElementById("calendario-conteudo");
  box.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "comments__note";
  loading.textContent = "Montando sua semana de episódios…";
  box.appendChild(loading);
  if (!myItemsLoaded) await loadMyItems().catch(() => {});
  const wanted = [...myItems.values()]
    .filter((item) => ["watching", "want", "dropped"].includes(item.status))
    .slice(0, 80);
  const results = await Promise.all(wanted.map(async (item) => ({
    item, info: await calendarInfoFor(item),
  })));
  if (currentView !== "calendar") return;
  notifyEpisodeNewToday(results.filter((r) => r.info));
  box.replaceChildren();

  const today = localDateKey(new Date());
  const todayWeekday = weekdayIndexOfDateKey(today);
  const monday = addDaysToDateKey(today, -todayWeekday);
  const weekly = results.filter((r) => r.info?.kind === "weekly");
  const later = results.filter((r) => r.info?.kind === "later")
    .sort((a, b) => String(a.info.date || "9999")
      .localeCompare(String(b.info.date || "9999")));
  const airing = results.filter((r) => r.info?.kind === "airing");
  const failed = results.filter((r) => r.info === undefined).length;

  const renderRows = (rows, whenText) => {
    const list = document.createElement("ul");
    list.className = "calendar-list";
    rows.forEach(({ item, info }) => {
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "calendar-item";
      const when = document.createElement("span");
      when.className = "calendar-item__date";
      when.textContent = whenText(info);
      const texts = document.createElement("span");
      const name = document.createElement("span");
      name.className = "calendar-item__title";
      name.textContent = item.title_snapshot;
      const label = document.createElement("span");
      label.className = "calendar-item__label";
      label.textContent = `${info.label} · ${STATUS_LABELS[item.status]}`;
      texts.append(name, label);
      button.append(when, texts);
      button.addEventListener("click", () =>
        openDetail(snapshotFromListItem(item), MEDIA_TYPES[item.media_type]));
      li.appendChild(button);
      list.appendChild(li);
    });
    return list;
  };
  const groupTitle = (text) => {
    const title = document.createElement("h3");
    title.className = "friends-subtitle";
    title.textContent = text;
    return title;
  };

  if (!wanted.length) {
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent = "Sua lista está vazia por aqui. Adicione títulos em "
      + "Assistindo, Quero ver ou Dropado e os episódios novos deles "
      + "aparecem neste calendário. ✦";
    box.appendChild(note);
  } else if (!weekly.length && !later.length && !airing.length) {
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent = "Nada lançando episódio nesta semana entre os títulos "
      + "da sua lista — e a gente não inventa data. ✦";
    box.appendChild(note);
  }

  // Grade da semana: segunda a domingo, hoje destacado.
  for (let day = 0; day < 7; day += 1) {
    const rows = weekly.filter((r) => r.info.weekday === day)
      .sort((a, b) => String(a.info.time || "99")
        .localeCompare(String(b.info.time || "99")));
    if (!rows.length) continue;
    const dateKey = addDaysToDateKey(monday, day);
    const heading = groupTitle(
      `${day === todayWeekday ? "⭐ Hoje · " : ""}`
      + `${MAL_WEEKDAYS_PT[day]} (${formatDate(dateKey)})`);
    if (day === todayWeekday) heading.classList.add("calendar-today");
    box.append(heading, renderRows(rows,
      (info) => info.time || WEEKDAY_PT_SHORT[day]));
  }
  if (airing.length) {
    box.append(groupTitle("Em exibição agora"),
      renderRows(airing, () => "no ar"));
  }
  if (later.length) {
    box.append(groupTitle("🔭 Voltam depois"),
      renderRows(later, (info) => info.date ? formatDate(info.date) : "sem data"));
  }
  const sourceNote = document.createElement("p");
  sourceNote.className = "comments__note";
  sourceNote.textContent = MAL_CONFIG.clientId
    ? "Dia e horário dos animes: MyAnimeList (convertido para Brasília). Séries e filmes: TMDB."
    : "Séries e filmes: TMDB. O dia/horário dos animes liga com a chave gratuita do MyAnimeList (o dono do site configura uma vez).";
  box.appendChild(sourceNote);
  if (failed) {
    const note = document.createElement("p");
    note.className = "comments__note";
    note.textContent = `${failed} título(s) não puderam ser consultados agora (internet/fonte). Abra o calendário de novo em instantes.`;
    box.appendChild(note);
  }
}

/* ---------- Início ---------- */
let initDone = false;

/* ---------- Aplicativo instalável (PWA, v21 item 56) ----------
   O service worker guarda só a casca do site (HTML/CSS/JS,
   ícones e imagens do fundo) para abrir rápido e como app.
   Ele NUNCA intercepta Supabase/Kitsu/TMDB/YouTube — login,
   listas e dados sempre vêm da rede, fresquinhos.
   v29 item 126: o convite para instalar ficou bem visível
   no celular — cartão na página inicial (além do botão do
   rodapé), com caminho para iPhone (que não tem o botão
   automático) e um × para esconder por 30 dias. */
let deferredInstallPrompt = null;
const INSTALL_DISMISSED_KEY = "animstar.installDismissedAt";

function installCardDismissed() {
  try {
    const at = Number(localStorage.getItem(INSTALL_DISMISSED_KEY)) || 0;
    return at > 0 && Date.now() - at < 30 * 24 * 60 * 60 * 1000;
  } catch { return false; }
}
function isIosDevice() {
  const ua = navigator.userAgent || "";
  return /iphone|ipad|ipod/i.test(ua)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
function isMobileDevice() {
  return isIosDevice()
    || /android|mobile/i.test(navigator.userAgent || "")
    || window.matchMedia("(pointer: coarse)").matches;
}

let bgScrollTimer = 0;
window.addEventListener("scroll", () => {
  document.body.classList.add("is-scrolling");
  clearTimeout(bgScrollTimer);
  bgScrollTimer = setTimeout(() =>
    document.body.classList.remove("is-scrolling"), 160);
}, { passive: true });

function setupPwa() {
  if ("serviceWorker" in navigator
      && (location.protocol === "https:" || location.hostname === "localhost")) {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((r) => r.update()).catch(() => {}).catch(() => {
      /* sem service worker o site funciona igual, só não instala */
    });
  }
  const footerButton = document.getElementById("install-app");
  const card = document.getElementById("install-card");
  const cardButton = document.getElementById("install-card-btn");
  const cardHint = document.getElementById("install-card-hint");
  const dismiss = document.getElementById("install-card-dismiss");
  const standalone = window.matchMedia("(display-mode: standalone)").matches
    || window.navigator.standalone === true;
  if (standalone) return; // já é o aplicativo aberto

  const showInvite = () => {
    if (footerButton) footerButton.hidden = false;
    // O cartão grande é do celular; no computador fica só o
    // botão discreto do rodapé.
    if (card && isMobileDevice() && !installCardDismissed()) {
      card.hidden = false;
    }
  };
  const hideInvite = () => {
    if (footerButton) footerButton.hidden = true;
    if (card) card.hidden = true;
  };

  // iPhone/iPad não disparam beforeinstallprompt: mostra o
  // cartão com o caminho manual (Compartilhar → Adicionar à
  // Tela de Início). Android sem o evento ainda (o Chrome só
  // libera depois de um tempo de uso) também vê o cartão,
  // com a dica do menu do navegador.
  if (isMobileDevice() && card && !installCardDismissed()) {
    card.hidden = false;
    if (cardHint && isIosDevice()) {
      cardHint.textContent =
        "No iPhone: toque em Compartilhar e depois em “Adicionar à Tela de Início”.";
    }
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (cardHint) {
      cardHint.textContent = "Instale o aplicativo: abre em tela cheia, igual a um app.";
    }
    showInvite();
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    hideInvite();
    showToast("✦ ANIMSTAR instalado! Ele está na sua tela inicial.");
  });

  const install = async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      try { await deferredInstallPrompt.userChoice; } catch { /* pessoa desistiu */ }
      deferredInstallPrompt = null;
      hideInvite();
      return;
    }
    // Sem o botão automático do navegador: ensina o caminho.
    if (isIosDevice()) {
      showToast("📲 No iPhone: toque em Compartilhar (o quadradinho com seta) e depois em “Adicionar à Tela de Início”.");
      if (cardHint) {
        cardHint.textContent =
          "Toque em Compartilhar (quadradinho com seta, embaixo) → “Adicionar à Tela de Início” → Adicionar.";
      }
    } else {
      showToast("📲 Toque no menu do navegador (⋮) e escolha “Instalar aplicativo” ou “Adicionar à tela inicial”.");
      if (cardHint) {
        cardHint.textContent =
          "Menu do navegador (⋮, no canto) → “Instalar aplicativo” ou “Adicionar à tela inicial”.";
      }
    }
  };
  footerButton?.addEventListener("click", install);
  cardButton?.addEventListener("click", install);
  dismiss?.addEventListener("click", () => {
    try {
      localStorage.setItem(INSTALL_DISMISSED_KEY, String(Date.now()));
    } catch { /* segue */ }
    if (card) card.hidden = true;
  });
}


/* ============================================================
   3.4 — itens 150 a 157 (repaginada e personagens no CSS/HTML;
   aqui: sequência dos jogos, tempo do Quero ver, trocar senha,
   título original/traduzido, importar lista e card do perfil).
   ============================================================ */

/* ---------- 153: sequência dos jogos diários ----------
   Conta o dia quando a pessoa COMPLETA um jogo do dia:
   vence o Crossover Diário ou completa uma cruzadinha.
   Sem pontos e sem ranking — só a chamazinha. Fica neste
   aparelho (a cruzadinha também é local), com backfill dos
   registros que já existem (cruzadinha salva + Diário do
   Crossover no aparelho/banco). */
// STREAK_PURE_START
function streakFromDays(days, todayKey) {
  const set = new Set((days || []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)));
  const shift = (key, delta) => {
    const [y, m, d] = key.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1, d + delta, 12));
    return date.toISOString().slice(0, 10);
  };
  let cursor = set.has(todayKey) ? todayKey : shift(todayKey, -1);
  if (!set.has(cursor)) return { streak: 0, playedToday: false };
  let streak = 0;
  while (set.has(cursor)) {
    streak += 1;
    cursor = shift(cursor, -1);
  }
  return { streak, playedToday: set.has(todayKey) };
}
// STREAK_PURE_END
const GAMES_STREAK_KEY = "animstar.games.streak.v1";
function gamesStreakDays() {
  let days = [];
  try {
    days = JSON.parse(localStorage.getItem(GAMES_STREAK_KEY) || "[]") || [];
  } catch { days = []; }
  const set = new Set(Array.isArray(days) ? days : []);
  // Backfill: cruzadinhas completas salvas neste aparelho.
  try {
    Object.entries(cwLoadProgress()).forEach(([key, entry]) => {
      if (entry?.done) set.add(key.split("|")[0]);
    });
  } catch { /* sem registro antigo */ }
  // Backfill: Diário do Crossover TERMINADO (aparelho + banco).
  // Bug 2026-12-22: segunda jogada não contava — só vitória
  // entrava e o registro do banco ainda não tinha carregado
  // quando a tela de Jogos desenhava a sequência.
  try {
    Object.entries(crossoverDailyResultsMap()).forEach(([date, row]) => {
      if (row && (row.won !== undefined || row.score !== undefined)) set.add(date);
    });
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith("animstar.crossover.daily.")) continue;
      const map = JSON.parse(localStorage.getItem(key) || "{}") || {};
      Object.entries(map).forEach(([date, row]) => {
        if (row && (row.won !== undefined || row.score !== undefined)) set.add(date);
      });
    }
  } catch { /* idem */ }
  return [...set].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
}
function recordGamesStreakDay(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey || "")) return;
  try {
    const days = new Set(gamesStreakDays());
    days.add(dateKey);
    // Guarda no máximo ~2 anos de dias.
    const sorted = [...days].sort().slice(-730);
    localStorage.setItem(GAMES_STREAK_KEY, JSON.stringify(sorted));
  } catch { /* sequência é enfeite */ }
}
function renderGamesStreak() {
  const box = document.getElementById("jogos-streak");
  if (!box) return;
  const today = cwTodayKey();
  const days = gamesStreakDays();
  const { streak, playedToday } = streakFromDays(days, today);
  const set = new Set(days);
  box.replaceChildren();
  box.hidden = false;
  const flame = document.createElement("span");
  flame.className = "games-streak__flame";
  flame.innerHTML = streak > 0
    ? `🔥 <b>${streak} ${streak === 1 ? "dia" : "dias"} seguidos</b> de jogos`
    : "🔥 Sequência dos jogos diários";
  const dots = document.createElement("span");
  dots.className = "games-streak__dots";
  dots.setAttribute("aria-label", "Dias desta semana com jogo completo");
  const [y, m, d] = today.split("-").map(Number);
  const todayDate = new Date(Date.UTC(y, m - 1, d, 12));
  const mondayOffset = (todayDate.getUTCDay() + 6) % 7; // seg=0
  const labels = ["S", "T", "Q", "Q", "S", "S", "D"];
  for (let i = 0; i < 7; i += 1) {
    const date = new Date(todayDate);
    date.setUTCDate(date.getUTCDate() - mondayOffset + i);
    const key = date.toISOString().slice(0, 10);
    const dot = document.createElement("span");
    dot.className = "games-streak__dot"
      + (set.has(key) ? " is-done" : "")
      + (key === today ? " is-today" : "");
    dot.textContent = set.has(key) ? "✓" : labels[i];
    dot.title = key === today ? "Hoje" : key;
    dots.appendChild(dot);
  }
  const note = document.createElement("span");
  note.className = "games-streak__note";
  note.textContent = playedToday
    ? "Hoje já contou. Amanhã tem jogo novo! ✨"
    : "Termine o Crossover do dia ou complete uma cruzadinha para contar o dia. Sem pontos, só a sequência.";
  box.append(flame, dots, note);
}

/* ---------- 154: tempo total do Quero ver ---------- */
// WANT_TIME_PURE_START
function wantListMinutes(items, durationOf) {
  let minutes = 0;
  let unknown = 0;
  let counted = 0;
  (items || []).filter((item) => item.status === "want").forEach((item) => {
    const duration = durationOf(item);
    if (item.media_type === "movie") {
      if (duration) { minutes += duration; counted += 1; }
      else unknown += 1;
      return;
    }
    const episodes = Number(item.total_episodes)
      || (Array.isArray(item.season_counts)
        ? item.season_counts.reduce((sum, n) => sum + (Number(n) || 0), 0)
        : 0);
    if (duration && episodes) {
      minutes += duration * episodes;
      counted += 1;
    } else {
      unknown += 1;
    }
  });
  return { minutes, unknown, counted };
}
// WANT_TIME_PURE_END
function renderWantTime(allItems) {
  const el = document.getElementById("minha-lista-tempo");
  if (!el) return;
  const { minutes, unknown } = wantListMinutes(
    allItems, (item) => itemDurationMinutes(item));
  if (!minutes) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = `⏳ ${formatWatchTime(minutes)} de maratona te esperando no Quero ver`
    + (unknown ? ` (+${unknown} sem duração conhecida)` : "");
  el.title = "Soma dos episódios/filmes do Quero ver pela duração de cada um. Título sem duração ou sem total de episódios na fonte fica fora da conta.";
}

/* ---------- 150: trocar senha + 151: título ---------- */
function settingsMessage(id, text, ok = false) {
  const el = document.getElementById(id);
  if (!el) return;
  el.hidden = !text;
  el.textContent = text || "";
  el.style.color = ok ? "#6ee7b7" : "";
}
async function handleChangePassword() {
  const current = document.getElementById("senha-atual").value;
  const next = document.getElementById("senha-nova").value;
  const next2 = document.getElementById("senha-nova-2").value;
  const btn = document.getElementById("senha-trocar-btn");
  const fail = (text) => settingsMessage("senha-message", text);
  if (!currentUser()) return fail("Entre na sua conta para trocar a senha.");
  if (!current) return fail("Digite sua senha atual.");
  if (!next || next.length < 6) {
    return fail("A nova senha precisa de pelo menos 6 caracteres.");
  }
  if (next !== next2) return fail("A confirmação não bate com a nova senha.");
  if (next === current) return fail("A nova senha é igual à atual.");
  btn.disabled = true;
  settingsMessage("senha-message", "Trocando…", true);
  try {
    // Confirma a senha atual reautenticando (não guarda nada).
    await supabaseFetch("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: { email: currentUser().email, password: current },
    });
    await ensureFreshSession();
    await supabaseFetch("/auth/v1/user", {
      method: "PUT",
      body: { password: next },
      useAuth: true,
    });
    document.getElementById("senha-atual").value = "";
    document.getElementById("senha-nova").value = "";
    document.getElementById("senha-nova-2").value = "";
    settingsMessage("senha-message", "✓ Senha trocada!", true);
    showToast("🔑 Senha trocada!");
  } catch (error) {
    fail(error?.status === 400 || /invalid/i.test(String(error?.message || ""))
      ? "Senha atual incorreta. Confira e tente de novo."
      : "Não consegui trocar agora. Verifique sua internet e tente de novo.");
  } finally {
    btn.disabled = false;
  }
}
function setupSettings34() {
  const titleSelect = document.getElementById("config-titulo-modo");
  if (titleSelect) {
    titleSelect.value = titleMode();
    titleSelect.addEventListener("change", () => {
      setTitleMode(titleSelect.value);
      settingsMessage("config-titulo-message",
        titleSelect.value === "original"
          ? "✓ Títulos originais ligados (ex.: Shingeki no Kyojin)."
          : "✓ Títulos traduzidos ligados (ex.: Attack on Titan).",
        true);
      // Reaplica onde já está na tela.
      if (currentView === "list") renderMyList();
      if (detailState) renderDetail(detailState.detail || null);
      refreshCardButtons();
      // Cards do catálogo/busca pegam o modo novo ao recarregar a aba.
      if (typeof loadHomeSections === "function"
          && (currentView === "home" || currentView === "catalog")) {
        loadHomeSections(activeMedia(), { force: true });
      }
    });
  }
  document.getElementById("senha-trocar-btn")
    ?.addEventListener("click", handleChangePassword);
  setupImport34();
  document.getElementById("perfil-card-btn")
    ?.addEventListener("click", openProfileCard);
}

/* ---------- 152: importar lista (MyAnimeList / AniList) ----------
   MyAnimeList: usuário público pela API oficial, através da
   ponte mal-anime (a API do MAL não tem CORS; a ponte busca
   fora do navegador) — ou arquivo XML exportado do MAL.
   AniList: a API deles proíbe uso em tracker concorrente
   (termos), então a importação é pelo arquivo que a própria
   pessoa baixa da conta dela (gdpr_data.json), lido só no
   aparelho. Nos dois casos, cada título é casado com a Kitsu
   pelo mapeamento oficial (myanimelist/anime, anilist/anime),
   nada existente é apagado/trocado, e a pessoa confere o
   resumo antes de gravar. */
// IMPORT_PURE_START
const IMPORT_STATUS_MAP = {
  // MyAnimeList
  watching: "watching", completed: "completed",
  on_hold: "watching", dropped: "dropped", plan_to_watch: "want",
  // AniList
  CURRENT: "watching", COMPLETED: "completed", PAUSED: "watching",
  DROPPED: "dropped", PLANNING: "want", REPEATING: "watching",
  // XML do MAL (texto)
  "Watching": "watching", "Completed": "completed",
  "On-Hold": "watching", "Dropped": "dropped", "Plan to Watch": "want",
};
function normalizeImportEntry(raw) {
  const status = IMPORT_STATUS_MAP[raw?.status];
  const externalId = String(raw?.externalId || "").trim();
  if (!status || !/^\d+$/.test(externalId)) return null;
  let rating = Number(raw?.rating);
  if (!Number.isFinite(rating) || rating <= 0) rating = null;
  // AniList pode guardar nota 0-100; acima de 10 vira escala 10.
  if (rating !== null && rating > 10) rating = Math.round(rating / 10);
  if (rating !== null) rating = Math.min(10, Math.max(1, Math.round(rating)));
  const progress = Math.max(0, Math.floor(Number(raw?.progress) || 0));
  return {
    externalId,
    status,
    rating,
    progress,
    title: String(raw?.title || "").slice(0, 500) || null,
  };
}
function parseMalXmlEntries(xmlText) {
  const entries = [];
  const blocks = String(xmlText || "").match(/<anime>[\s\S]*?<\/anime>/g) || [];
  const pick = (block, tag) => {
    const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
    return match
      ? match[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim()
      : "";
  };
  blocks.forEach((block) => {
    const entry = normalizeImportEntry({
      externalId: pick(block, "series_animedb_id"),
      status: pick(block, "my_status"),
      rating: pick(block, "my_score"),
      progress: pick(block, "my_watched_episodes"),
      title: pick(block, "series_title"),
    });
    if (entry) entries.push(entry);
  });
  return entries;
}
function parseAnilistGdprEntries(data) {
  // O gdpr_data.json muda de formato entre versões; procura
  // recursivamente objetos que parecem item de lista de anime
  // (mediaId + status) e também listas com media embutida.
  const found = [];
  const seen = new Set();
  const visit = (node, depth) => {
    if (!node || depth > 8) return;
    if (Array.isArray(node)) {
      node.forEach((child) => visit(child, depth + 1));
      return;
    }
    if (typeof node !== "object") return;
    const mediaId = node.mediaId ?? node.media_id ?? node.media?.id;
    const status = node.status;
    const mediaType = node.media?.type || node.type;
    if (mediaId && status && IMPORT_STATUS_MAP[status]
        && (!mediaType || String(mediaType).toUpperCase() === "ANIME")) {
      const entry = normalizeImportEntry({
        externalId: mediaId,
        status,
        rating: node.scoreRaw ?? node.score,
        progress: node.progress,
        title: node.media?.title?.romaji
          || node.media?.title?.english || node.title || null,
      });
      if (entry && !seen.has(entry.externalId)) {
        seen.add(entry.externalId);
        found.push(entry);
      }
    }
    Object.values(node).forEach((child) => visit(child, depth + 1));
  };
  visit(data, 0);
  return found;
}
// IMPORT_PURE_END

let importState34 = null; // { source, entries, matched, skippedExisting, unmatched }
function importProgress34(fraction, text) {
  const box = document.getElementById("import-progress");
  const fill = document.getElementById("import-progress-fill");
  const label = document.getElementById("import-progress-text");
  if (!box) return;
  box.hidden = fraction === null;
  if (fraction !== null) {
    fill.style.width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
    label.textContent = text || "";
  }
}
function importFail34(text) {
  importProgress34(null);
  settingsMessage("import-message", text);
}
async function fetchMalListViaProxy(username, onProgress) {
  const entries = [];
  let offset = 0;
  for (let page = 0; page < 20; page += 1) {
    const url = `${MAL_CONFIG.proxy}?user=${encodeURIComponent(username)}`
      + `&offset=${offset}`;
    let response;
    try {
      response = await fetch(url);
    } catch {
      throw new Error("sem-conexao");
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || data.error) {
      const code = data?.error || `http_${response.status}`;
      if (code === "id_invalido" || code === "parametro_invalido") {
        throw new Error("ponte-antiga");
      }
      if (code === "mal_403" || code === "lista_privada") {
        throw new Error("privada-ou-inexistente");
      }
      if (code === "mal_404") throw new Error("privada-ou-inexistente");
      throw new Error("mal-indisponivel");
    }
    (data.data || []).forEach((row) => {
      const entry = normalizeImportEntry({
        externalId: row.node?.id,
        status: row.list_status?.status,
        rating: row.list_status?.score,
        progress: row.list_status?.num_episodes_watched,
        title: row.node?.title,
      });
      if (entry) entries.push(entry);
    });
    onProgress?.(entries.length);
    if (!data.paging?.next || !(data.data || []).length) break;
    offset += data.data.length;
  }
  return entries;
}
async function matchImportToKitsu(entries, site, onProgress) {
  // Casa em lote (20 por vez) pelo mapeamento da Kitsu,
  // já trazendo título/capa/total/duração do anime.
  const matched = new Map(); // externalId -> snapshot
  for (let start = 0; start < entries.length; start += 20) {
    const chunk = entries.slice(start, start + 20);
    const ids = chunk.map((e) => e.externalId).join(",");
    const url = "https://kitsu.io/api/edge/mappings"
      + `?filter[externalSite]=${encodeURIComponent(site)}`
      + `&filter[externalId]=${ids}&include=item&page[limit]=20`
      + "&fields[anime]=canonicalTitle,titles,episodeCount,episodeLength,posterImage,subtype,startDate,status,averageRating,userCount,ageRating,ageRatingGuide";
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/vnd.api+json" },
      });
      if (response.ok) {
        const json = await response.json();
        const included = new Map((json.included || [])
          .map((item) => [String(item.id), item]));
        (json.data || []).forEach((mapping) => {
          const kitsuId = mapping.relationships?.item?.data?.id;
          const item = included.get(String(kitsuId));
          if (!item) return;
          const snapshot = entrySnapshot(item, MEDIA_TYPES.anime);
          matched.set(String(mapping.attributes?.externalId), snapshot);
        });
      }
    } catch { /* lote falhou: esses contam como não encontrados */ }
    onProgress?.(Math.min(entries.length, start + 20), entries.length);
  }
  return matched;
}

/* ---------- 188: importar do Letterboxd (arquivo) ----------
   Zip exportado (watched/ratings/watchlist/diary.csv) ou os
   CSVs soltos, lidos só no aparelho. Casa na TMDB por
   título+ano; resumo antes; nunca sobrescreve o ANIMSTAR. */
// LETTERBOXD_PURE_START
function parseCsvRows(text) {
  const rows = [];
  let row = []; let field = ""; let quoted = false;
  const src = String(text || "").replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(field); field = "";
      if (row.some((c) => String(c).trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => String(c).trim())) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map((h) => String(h).trim().toLowerCase());
  return rows.slice(1).map((cells) => {
    const obj = {};
    head.forEach((h, i) => { obj[h] = String(cells[i] ?? "").trim(); });
    return obj;
  });
}
function letterboxdEntriesFromFiles(files) {
  // files: { nomeArquivo: textoCsv }
  const byKey = new Map();
  const get = (name, year) => {
    const title = String(name || "").trim();
    if (!title) return null;
    const y = Number(year) || null;
    const key = `${title.toLowerCase()}|${y || ""}`;
    if (!byKey.has(key)) {
      byKey.set(key, { title, year: y, status: null, rating: null, watchedDate: null });
    }
    return byKey.get(key);
  };
  const rating10 = (raw) => {
    const n = Number(String(raw || "").replace(",", "."));
    return n > 0 && n <= 5 ? Math.round(n * 2) : null;
  };
  Object.entries(files || {}).forEach(([fileName, text]) => {
    const base = String(fileName).split("/").pop().toLowerCase();
    const rows = parseCsvRows(text);
    rows.forEach((row) => {
      const entry = get(row.name || row.title, row.year);
      if (!entry) return;
      if (base === "watched.csv") entry.status = "completed";
      if (base === "watchlist.csv" && entry.status !== "completed") {
        entry.status = "want";
      }
      if (base === "ratings.csv" || base === "diary.csv" || base === "reviews.csv") {
        const r = rating10(row.rating);
        if (r) entry.rating = r;
      }
      if (base === "diary.csv") {
        entry.status = "completed";
        const date = row["watched date"] || row.date || "";
        if (/^\d{4}-\d{2}-\d{2}$/.test(date)
            && (!entry.watchedDate || date > entry.watchedDate)) {
          entry.watchedDate = date;
        }
      }
    });
  });
  return [...byKey.values()].filter((e) => e.status);
}
// LETTERBOXD_PURE_END
async function unzipCsvTexts(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("zip-invalido");
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const files = {};
  for (let n = 0; n < count; n += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = new TextDecoder().decode(
      bytes.subarray(offset + 46, offset + 46 + nameLen));
    offset += 46 + nameLen + extraLen + commentLen;
    if (!/\.csv$/i.test(name)) continue;
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const comp = bytes.subarray(dataStart, dataStart + compSize);
    let text;
    if (method === 0) {
      text = new TextDecoder().decode(comp);
    } else if (method === 8 && "DecompressionStream" in window) {
      const stream = new Blob([comp]).stream()
        .pipeThrough(new DecompressionStream("deflate-raw"));
      text = await new Response(stream).text();
    } else continue;
    files[name] = text;
  }
  return files;
}
async function readLetterboxdFiles(fileList) {
  const files = {};
  for (const file of [...(fileList || [])]) {
    if (/\.zip$/i.test(file.name)) {
      Object.assign(files, await unzipCsvTexts(await file.arrayBuffer()));
    } else if (/\.csv$/i.test(file.name)) {
      files[file.name] = await file.text();
    }
  }
  return files;
}
function pickLetterboxdMatch(results, entry) {
  const norm = (t) => normalizeDupTitle(t);
  const wanted = norm(entry.title);
  const yearOf = (r) => Number(String(r.release_date || "").slice(0, 4)) || null;
  const exact = (results || []).filter((r) =>
    (norm(r.title) === wanted || norm(r.original_title) === wanted)
    && (!entry.year || yearOf(r) === entry.year));
  if (exact.length) return exact[0];
  const yearExact = (results || []).filter((r) =>
    entry.year && yearOf(r) === entry.year
    && (norm(r.title).includes(wanted) || wanted.includes(norm(r.title))));
  return yearExact[0] || null;
}
async function prepareLetterboxdImport(entries) {
  if (!entries.length) {
    return importFail34("Não achei filmes nesse arquivo. Confira se é o zip exportado do Letterboxd.");
  }
  importProgress34(0.05, `Achei ${entries.length} filmes. Casando com o catálogo…`);
  if (!myItemsLoaded) await loadMyItems().catch(() => {});
  const matched = new Array(entries.length).fill(null);
  let cursor = 0; let done = 0;
  async function worker() {
    while (cursor < entries.length) {
      const i = cursor; cursor += 1;
      const entry = entries[i];
      try {
        const data = await tmdbFetch("search/movie", {
          query: entry.title,
          ...(entry.year ? { primary_release_year: String(entry.year) } : {}),
          include_adult: "false",
        });
        const hit = pickLetterboxdMatch(data.results, entry);
        if (hit) {
          matched[i] = entrySnapshot(hit, MEDIA_TYPES.movie);
          try {
            const detail = await tmdbFetch(`movie/${hit.id}`);
            matched[i].durationMinutes = detail.runtime || null;
            if (detail.genres?.length) {
              matched[i].genres = detail.genres.map((g) => g.name).filter(Boolean);
            }
          } catch { /* duração fica p/ enriquecimento depois */ }
        }
      } catch { /* conta como não encontrado */ }
      done += 1;
      importProgress34(0.05 + 0.85 * (done / entries.length),
        `Casando com o catálogo… ${done} de ${entries.length}`);
    }
  }
  await Promise.all(Array.from(
    { length: Math.min(4, entries.length) }, worker));
  let skippedExisting = 0; let unmatched = 0; let possibleDuplicates = 0;
  const ready = [];
  const existingDescriptors = [...myItems.values()].map(dupDescriptorForItem);
  const candidates = [];
  entries.forEach((entry, i) => {
    const snapshot = matched[i];
    if (!snapshot) { unmatched += 1; return; }
    if (myItems.has(itemKey("movie", "tmdb", snapshot.externalId))) {
      skippedExisting += 1; return;
    }
    candidates.push({ entry, snapshot,
      descriptor: dupDescriptorForSnapshot(snapshot, MEDIA_TYPES.movie, entry.title) });
  });
  await enrichDuplicateCoverHashes(
    [...existingDescriptors, ...candidates.map((c) => c.descriptor)])
    .catch(() => {});
  const seenReady = new Set();
  candidates.forEach(({ entry, snapshot, descriptor }) => {
    if (seenReady.has(snapshot.externalId)) { skippedExisting += 1; return; }
    let best = null;
    existingDescriptors.forEach((existing) => {
      const signals = duplicateSignals(descriptor, existing);
      if (signals.possible && (!best || (signals.confident && !best.confident))) {
        best = signals;
      }
    });
    // Filme-anime que já está como Anime não entra de novo.
    if (best?.possible) { possibleDuplicates += 1; return; }
    seenReady.add(snapshot.externalId);
    ready.push({ entry: { ...entry, progress: 0 }, snapshot });
  });
  importState34 = { source: "letterboxd", ready, skippedExisting,
    unmatched, possibleDuplicates, total: entries.length };
  importProgress34(null);
  settingsMessage("import-message", "");
  const resumo = document.getElementById("import-resumo");
  resumo.hidden = false;
  resumo.className = "import-resumo";
  const lines = [
    `Lista lida: <b>${entries.length} filmes</b> do Letterboxd.`,
    ready.length
      ? `<b>${ready.length}</b> vão entrar na sua lista (Já assisti/Quero ver, com nota e data).`
      : "Nenhum filme novo para entrar.",
    skippedExisting
      ? `${skippedExisting} já estavam na sua lista e ficam como estão.` : "",
    possibleDuplicates
      ? `${possibleDuplicates} ${possibleDuplicates === 1 ? "parece duplicado" : "parecem duplicados"} de título que você já tem (ex.: filme-anime já como Anime) e ${possibleDuplicates === 1 ? "fica" : "ficam"} de fora.`
      : "",
    unmatched
      ? `${unmatched} não foram encontrados no catálogo e ficam de fora.` : "",
  ].filter(Boolean);
  resumo.innerHTML = lines.join("<br>");
  document.getElementById("import-confirmar-btn").hidden = !ready.length;
  document.getElementById("import-cancelar-btn").hidden = false;
  document.getElementById("import-buscar-btn").hidden = true;
}

async function prepareImport34(source, entries) {
  if (!entries.length) {
    return importFail34("Não achei nenhum anime nessa lista. Confira o usuário/arquivo e tente de novo.");
  }
  importProgress34(0.05, `Achei ${entries.length} títulos. Casando com o catálogo…`);
  const site = source === "mal" ? "myanimelist/anime" : "anilist/anime";
  const matched = await matchImportToKitsu(entries, site, (done, total) => {
    importProgress34(0.05 + 0.85 * (done / total),
      `Casando com o catálogo… ${done} de ${total}`);
  });
  if (!myItemsLoaded) await loadMyItems().catch(() => {});
  let skippedExisting = 0;
  let unmatched = 0;
  let possibleDuplicates = 0;
  const ready = [];
  // Item 158: título que já está na lista como série/filme
  // (outro catálogo) não entra de novo como anime.
  const existingDescriptors = [...myItems.values()].map(dupDescriptorForItem);
  const candidates = [];
  entries.forEach((entry) => {
    const snapshot = matched.get(entry.externalId);
    if (!snapshot) { unmatched += 1; return; }
    if (myItems.has(itemKey("anime", "kitsu", snapshot.externalId))) {
      skippedExisting += 1;
      return;
    }
    candidates.push({
      entry, snapshot,
      descriptor: dupDescriptorForSnapshot(snapshot, MEDIA_TYPES.anime, entry.title),
    });
  });
  await enrichDuplicateCoverHashes(
    [...existingDescriptors, ...candidates.map((c) => c.descriptor)])
    .catch(() => {});
  candidates.forEach(({ entry, snapshot, descriptor }) => {
    let best = null;
    existingDescriptors.forEach((existing) => {
      const signals = duplicateSignals(descriptor, existing);
      if (signals.possible && (!best || (signals.confident && !best.confident))) {
        best = signals;
      }
    });
    if (best?.confident) {
      skippedExisting += 1;
      return;
    }
    if (best?.possible) possibleDuplicates += 1;
    ready.push({ entry, snapshot });
  });
  importState34 = { source, ready, skippedExisting, unmatched, possibleDuplicates, total: entries.length };
  importProgress34(null);
  settingsMessage("import-message", "");
  const resumo = document.getElementById("import-resumo");
  resumo.hidden = false;
  resumo.className = "import-resumo";
  resumo.innerHTML = "";
  const lines = [
    `Lista lida: <b>${entries.length} títulos</b>.`,
    ready.length
      ? `<b>${ready.length}</b> vão entrar na sua lista (com pasta, progresso e nota).`
      : "Nenhum título novo para entrar.",
    skippedExisting
      ? `${skippedExisting} já estavam na sua lista e ficam como estão.`
      : "",
    unmatched
      ? `${unmatched} não foram encontrados no catálogo e ficam de fora.`
      : "",
    possibleDuplicates
      ? `${possibleDuplicates} ${possibleDuplicates === 1 ? "parece duplicado" : "parecem duplicados"} de título que você já tem — confira depois em Minha lista, em “Possíveis duplicados”.`
      : "",
  ].filter(Boolean);
  resumo.innerHTML = lines.join("<br>");
  document.getElementById("import-confirmar-btn").hidden = !ready.length;
  document.getElementById("import-cancelar-btn").hidden = false;
  document.getElementById("import-buscar-btn").hidden = true;
}
async function confirmImport34() {
  if (!importState34?.ready?.length || !currentUser()) return;
  const btn = document.getElementById("import-confirmar-btn");
  btn.disabled = true;
  const { ready } = importState34;
  let imported = 0;
  let failed = 0;
  // Grava em lotes pequenos; nunca apaga nem troca o que já existe.
  for (let start = 0; start < ready.length; start += 25) {
    const chunk = ready.slice(start, start + 25);
    const payloads = chunk.map(({ entry, snapshot }) => {
      const total = snapshot.totalEpisodes || null;
      const isLetterboxd = importState34?.source === "letterboxd";
      const payload = {
        user_id: currentUser().id,
        media_type: isLetterboxd ? "movie" : "anime",
        source: isLetterboxd ? "tmdb" : "kitsu",
        external_id: String(snapshot.externalId),
        title_snapshot: String(snapshot.title || entry.title || "").slice(0, 500),
        poster_url: isStableImageUrl(snapshot.poster)
          && snapshot.poster.length <= 2000 ? snapshot.poster : null,
        status: entry.status,
        current_episode: entry.status === "completed" && total
          ? total
          : Math.min(entry.progress, total || entry.progress),
        current_season: null,
        total_episodes: total,
        total_seasons: null,
      };
      // Mesmas chaves em todo o lote (o insert em massa do
      // PostgREST usa as chaves do primeiro objeto).
      payload.rating = entry.rating || null;
      if (isLetterboxd) {
        payload.started_at = entry.watchedDate || null;
        payload.finished_at = entry.watchedDate || null;
      }
      payload.episode_duration_minutes =
        snapshot.episodeDurationMinutes || null;
      payload.genres = snapshot.genres?.length
        ? snapshot.genres.slice(0, 30) : null;
      return payload;
    });
    try {
      const rows = await restFetch("/rest/v1/user_list_items", {
        method: "POST",
        body: payloads,
        prefer: "return=representation,resolution=ignore-duplicates",
      });
      const saved = Array.isArray(rows) ? rows : [];
      saved.forEach((row) => {
        myItems.set(itemKey(row.media_type, row.source, row.external_id), row);
      });
      imported += saved.length || chunk.length;
    } catch (error) {
      // Coluna nova faltando ou lote recusado: tenta um a um,
      // sem as colunas opcionais, para não perder a importação.
      for (const payload of payloads) {
        try {
          const lean = { ...payload };
          delete lean.episode_duration_minutes;
          delete lean.genres;
          delete lean.started_at;
          delete lean.finished_at;
          const rows = await restFetch("/rest/v1/user_list_items", {
            method: "POST",
            body: lean,
            prefer: "return=representation",
          });
          const row = Array.isArray(rows) ? rows[0] : null;
          if (row) {
            myItems.set(itemKey(row.media_type, row.source, row.external_id), row);
          }
          imported += 1;
        } catch (singleError) {
          if (singleError?.status === 409) imported += 0;
          else failed += 1;
        }
      }
    }
    importProgress34((start + chunk.length) / ready.length,
      `Importando… ${Math.min(ready.length, start + chunk.length)} de ${ready.length}`);
  }
  importProgress34(null);
  myItemsLoaded = true;
  refreshCardButtons();
  if (currentView === "list") renderMyList();
  const resumo = document.getElementById("import-resumo");
  resumo.innerHTML = `✅ <b>${imported} ${imported === 1 ? "título importado" : "títulos importados"}</b> para a sua lista.`
    + (failed ? `<br>${failed} não entraram (tente de novo depois).` : "")
    + "<br>É só abrir a Minha lista para ver. ✦";
  showToast(`📥 ${imported} ${imported === 1 ? "título importado" : "títulos importados"}!`);
  importState34 = null;
  btn.hidden = true;
  btn.disabled = false;
  document.getElementById("import-cancelar-btn").hidden = true;
  document.getElementById("import-buscar-btn").hidden = false;
}
function resetImport34() {
  importState34 = null;
  importProgress34(null);
  settingsMessage("import-message", "");
  const resumo = document.getElementById("import-resumo");
  resumo.hidden = true;
  resumo.innerHTML = "";
  document.getElementById("import-confirmar-btn").hidden = true;
  document.getElementById("import-cancelar-btn").hidden = true;
  document.getElementById("import-buscar-btn").hidden = false;
}
async function readImportFile34(file) {
  if (!file) return null;
  if (/\.gz$/i.test(file.name) && "DecompressionStream" in window) {
    const stream = file.stream()
      .pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).text();
  }
  return file.text();
}
function setupImport34() {
  let source = "mal";
  const malBtn = document.getElementById("import-src-mal");
  const aniBtn = document.getElementById("import-src-anilist");
  const lbBtn = document.getElementById("import-src-letterboxd");
  if (!malBtn || !aniBtn) return;
  const setSource = (next) => {
    source = next;
    malBtn.classList.toggle("is-active", next === "mal");
    aniBtn.classList.toggle("is-active", next === "anilist");
    lbBtn?.classList.toggle("is-active", next === "letterboxd");
    malBtn.setAttribute("aria-pressed", String(next === "mal"));
    aniBtn.setAttribute("aria-pressed", String(next === "anilist"));
    lbBtn?.setAttribute("aria-pressed", String(next === "letterboxd"));
    document.getElementById("import-mal-box").hidden = next !== "mal";
    document.getElementById("import-anilist-box").hidden = next !== "anilist";
    const lbBox = document.getElementById("import-letterboxd-box");
    if (lbBox) lbBox.hidden = next !== "letterboxd";
    resetImport34();
  };
  malBtn.addEventListener("click", () => setSource("mal"));
  aniBtn.addEventListener("click", () => setSource("anilist"));
  lbBtn?.addEventListener("click", () => setSource("letterboxd"));
  const nameOf = (inputId, labelId) => {
    const input = document.getElementById(inputId);
    input?.addEventListener("change", () => {
      document.getElementById(labelId).textContent =
        input.files?.[0]?.name || "";
    });
  };
  nameOf("import-mal-file", "import-mal-file-name");
  nameOf("import-anilist-file", "import-anilist-file-name");
  document.getElementById("import-letterboxd-file")
    ?.addEventListener("change", (event) => {
      document.getElementById("import-letterboxd-file-name").textContent =
        [...(event.target.files || [])].map((f) => f.name).join(", ");
    });
  document.getElementById("import-cancelar-btn")
    ?.addEventListener("click", resetImport34);
  document.getElementById("import-confirmar-btn")
    ?.addEventListener("click", confirmImport34);
  document.getElementById("import-buscar-btn")
    ?.addEventListener("click", async () => {
      if (!currentUser()) {
        return importFail34("Entre na sua conta para importar.");
      }
      settingsMessage("import-message", "");
      try {
        if (source === "mal") {
          const file = document.getElementById("import-mal-file").files?.[0];
          if (file) {
            importProgress34(0.05, "Lendo o arquivo…");
            const text = await readImportFile34(file);
            return prepareImport34("mal", parseMalXmlEntries(text));
          }
          const username = document.getElementById("import-mal-user")
            .value.trim().replace(/^@/, "");
          if (!username) {
            return importFail34("Digite seu usuário do MyAnimeList ou escolha o arquivo XML.");
          }
          importProgress34(0.05, "Buscando sua lista no MyAnimeList…");
          const entries = await fetchMalListViaProxy(username, (count) => {
            importProgress34(0.1, `Buscando… ${count} títulos até agora`);
          });
          return prepareImport34("mal", entries);
        }
        if (source === "letterboxd") {
          const files = document.getElementById("import-letterboxd-file").files;
          if (!files?.length) {
            return importFail34("Escolha o zip exportado do Letterboxd (ou os CSVs).");
          }
          importProgress34(0.05, "Lendo o arquivo…");
          const texts = await readLetterboxdFiles(files);
          return prepareLetterboxdImport(letterboxdEntriesFromFiles(texts));
        }
        const file = document.getElementById("import-anilist-file").files?.[0];
        if (!file) {
          return importFail34("Escolha o arquivo gdpr_data.json baixado do AniList.");
        }
        importProgress34(0.05, "Lendo o arquivo…");
        const text = await readImportFile34(file);
        let data = null;
        try { data = JSON.parse(text); } catch { /* arquivo errado */ }
        if (!data) {
          return importFail34("Esse arquivo não parece o gdpr_data.json do AniList.");
        }
        return prepareImport34("anilist", parseAnilistGdprEntries(data));
      } catch (error) {
        const messages = {
          "ponte-antiga": "A ponte do MyAnimeList precisa da atualização nova para importar por usuário. Enquanto isso, dá para importar pelo arquivo XML exportado do MAL.",
          "privada-ou-inexistente": "Não achei essa lista: confira o usuário e se a lista está pública no MyAnimeList.",
          "sem-conexao": "Sem conexão agora. Verifique sua internet e tente de novo.",
          "mal-indisponivel": "O MyAnimeList não respondeu agora. Tente de novo em instantes — ou importe pelo arquivo XML.",
        };
        importFail34(messages[error?.message]
          || "Não consegui ler essa lista agora. Tente de novo em instantes.");
      }
    });
}

/* ---------- 155: card do perfil para compartilhar ---------- */
function loadCardImage(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    let done = false;
    const finish = (img) => { if (!done) { done = true; resolve(img); } };
    const timer = setTimeout(() => finish(null), 9000);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => { clearTimeout(timer); finish(img); };
    img.onerror = async () => {
      // Fallback: fetch -> blob (fontes sem CORS no <img> mas
      // com CORS no fetch, e vice-versa). Só desiste depois.
      try {
        const response = await fetch(url, { mode: "cors" });
        if (!response.ok) throw new Error("http");
        const blobUrl = URL.createObjectURL(await response.blob());
        const img2 = new Image();
        img2.onload = () => { clearTimeout(timer); finish(img2); };
        img2.onerror = () => { clearTimeout(timer); finish(null); };
        img2.src = blobUrl;
      } catch { clearTimeout(timer); finish(null); }
    };
    img.src = url;
  });
}
/* Capa do favorito p/ card: poster_url salvo pode vir vazio
   (favorito criado de item importado sem capa) — resolve pela
   lista e, se precisar, busca na fonte (Kitsu/TMDB). */
async function resolveFavoritePoster(fav) {
  const candidates = [fav.poster_url];
  const mine = [...myItems.values()].find((item) =>
    item.media_type === fav.media_type
    && String(item.external_id) === String(fav.external_id));
  if (mine?.poster_url) candidates.push(mine.poster_url);
  for (const url of candidates.filter(Boolean)) {
    const img = await loadCardImage(url);
    if (img) return img;
  }
  try {
    if (fav.source === "tmdb") {
      const detail = await fetchTmdbDetail(
        MEDIA_TYPES[fav.media_type], fav.external_id);
      return await loadCardImage(detail?.poster);
    }
    const { items: entries } = await fetchAnimePage({
      "filter[id]": String(fav.external_id),
      "fields[anime]": "posterImage",
    });
    const urls = posterCandidatesFromAttrs(entries?.[0]?.attributes || {});
    for (const url of urls) {
      const img = await loadCardImage(url);
      if (img) return img;
    }
  } catch { /* gradiente só se tudo falhar */ }
  return null;
}
async function buildProfileCardCanvas() {
  const items = [...myItems.values()];
  const stats = achievementStatsFromItems(
    items, myActivities, myProfile?.created_at || currentUser()?.created_at);
  const result = computeAchievements(stats);
  const level = result.level;
  const hours = Math.floor(stats.minutes / 60);
  const favorites = (myFavorites
    || await fetchFavorites(currentUser().id).catch(() => null)
    || []).slice().sort((a, b) => Number(a.slot) - Number(b.slot));
  const featuredIds = typeof getMyFeaturedMedalIds === "function"
    ? pruneFeaturedMedals(getMyFeaturedMedalIds(), result.medals).kept
    : [];
  const featured = featuredIds.map((id) => medalById(id)).filter(Boolean);
  const medals = (featured.length ? featured : result.earnedMedals).slice(0, 3);

  const canvas = document.createElement("canvas");
  canvas.width = 800;
  canvas.height = 1000;
  const ctx = canvas.getContext("2d");
  const bg = ctx.createLinearGradient(0, 0, 800, 1000);
  bg.addColorStop(0, "#141d45");
  bg.addColorStop(0.55, "#0d1433");
  bg.addColorStop(1, "#070b1f");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 800, 1000);
  const glow = (x, y, r, color) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  glow(680, 90, 380, "rgba(139,92,246,0.5)");
  glow(80, 880, 380, "rgba(34,211,238,0.35)");
  // Estrelinhas determinísticas (mesmo card toda vez).
  let seed = 42;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  ctx.fillStyle = "#ffffff";
  for (let i = 0; i < 130; i += 1) {
    ctx.globalAlpha = 0.25 + rand() * 0.7;
    ctx.beginPath();
    ctx.arc(rand() * 800, rand() * 1000, 0.8 + rand() * 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = "rgba(167,139,250,0.65)";
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 18, 764, 964);

  ctx.textAlign = "center";
  // Texto que sempre cabe no card: encolhe a fonte e, se ainda
  // não couber, corta com … (nada vaza pelas bordas).
  const fitText = (text, y, weight, size, maxWidth = 700) => {
    let s2 = size;
    ctx.font = `${weight} ${s2}px system-ui, sans-serif`;
    while (ctx.measureText(text).width > maxWidth && s2 > 15) {
      s2 -= 1;
      ctx.font = `${weight} ${s2}px system-ui, sans-serif`;
    }
    let out = text;
    while (ctx.measureText(out).width > maxWidth && out.length > 4) {
      out = `${out.slice(0, -2).trimEnd()}…`;
    }
    ctx.fillText(out, 400, y);
  };
  ctx.fillStyle = "#fbbf24";
  ctx.font = "900 44px system-ui, sans-serif";
  ctx.fillText("✦ ANIMSTAR", 400, 92);

  // Avatar circular (foto ou inicial).
  const avatarImg = await loadCardImage(myProfile?.avatar_url);
  ctx.save();
  ctx.beginPath();
  ctx.arc(400, 238, 86, 0, Math.PI * 2);
  ctx.clip();
  if (avatarImg) {
    ctx.drawImage(avatarImg, 314, 152, 172, 172);
  } else {
    const ag = ctx.createLinearGradient(314, 152, 486, 324);
    ag.addColorStop(0, "#8b5cf6");
    ag.addColorStop(1, "#0ea5e9");
    ctx.fillStyle = ag;
    ctx.fillRect(314, 152, 172, 172);
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 92px system-ui, sans-serif";
    ctx.fillText(
      (profileDisplayName().charAt(0) || "✦").toUpperCase(), 400, 272);
  }
  ctx.restore();
  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(400, 238, 86, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = "#f4f6ff";
  ctx.font = "850 46px system-ui, sans-serif";
  const name = profileDisplayName().slice(0, 26);
  ctx.fillText(name, 400, 392);
  ctx.fillStyle = "#67e8f9";
  ctx.font = "700 32px system-ui, sans-serif";
  ctx.fillText(`@${myProfile?.username || "animstar"}`, 400, 438);
  ctx.fillStyle = "#fde68a";
  ctx.font = "800 34px system-ui, sans-serif";
  ctx.fillText(`${level.icon} ${level.name} · nível ${level.number}`, 400, 492);

  const statLine = `${hours.toLocaleString("pt-BR")}h assistidas`
    + ` · ${stats.completed} concluídos`
    + ` · ${stats.totalTitles} na lista`;
  ctx.fillStyle = "#c3cbf0";
  ctx.font = "700 30px system-ui, sans-serif";
  ctx.fillText(statLine, 400, 544);

  if (medals.length) {
    ctx.font = "44px system-ui, sans-serif";
    ctx.fillText(medals.map((m) => m.icon).join("  "), 400, 612);
    ctx.fillStyle = "#c3cbf0";
    fitText(medals.map((m) => m.title).join(" · "), 648, 650, 23);
  }

  // Favoritos: capas (quando a fonte deixa desenhar) ou títulos.
  const favY = 700;
  ctx.fillStyle = "#f4f6ff";
  ctx.font = "850 30px system-ui, sans-serif";
  ctx.fillText("⭐ Favoritos", 400, favY);
  const favs = favorites.slice(0, 5);
  if (favs.length) {
    const posterW = 118;
    const posterH = 165;
    const totalW = favs.length * posterW + (favs.length - 1) * 16;
    let x = (800 - totalW) / 2;
    const favImages = await Promise.all(favs.map(resolveFavoritePoster));
    for (let i = 0; i < favs.length; i += 1) {
      const img = favImages[i];
      ctx.save();
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, favY + 22, posterW, posterH, 12); else ctx.rect(x, favY + 22, posterW, posterH);
      ctx.clip();
      if (img) {
        ctx.drawImage(img, x, favY + 22, posterW, posterH);
      } else {
        const fg = ctx.createLinearGradient(x, favY, x, favY + posterH);
        fg.addColorStop(0, "#312e81");
        fg.addColorStop(1, "#0ea5e9");
        ctx.fillStyle = fg;
        ctx.fillRect(x, favY + 22, posterW, posterH);
        ctx.fillStyle = "#ffffff";
        ctx.font = "40px system-ui, sans-serif";
        ctx.fillText("✦", x + posterW / 2, favY + 105);
      }
      ctx.restore();
      x += posterW + 16;
    }
    ctx.fillStyle = "#c3cbf0";
    fitText(favs.map((f) => f.title_snapshot).join(" · "),
      favY + 228, 650, 24);
  } else {
    const topRated = items
      .filter((item) => Number(item.rating) >= 9)
      .slice(0, 3)
      .map((item) => displayTitleForItem(item));
    ctx.fillStyle = "#c3cbf0";
    fitText(topRated.length ? topRated.join(" · ")
      : "Minha constelação de animes, séries e filmes",
      favY + 52, 650, 27);
  }

  ctx.fillStyle = "#8f9bd6";
  ctx.font = "650 25px system-ui, sans-serif";
  ctx.fillText("animstar.animstar.workers.dev", 400, 952);
  return canvas;
}
async function openProfileCard() {
  if (!currentUser()) {
    showToast("Entre na sua conta para gerar seu card.");
    return;
  }
  const btn = document.getElementById("perfil-card-btn");
  btn.disabled = true;
  btn.textContent = "🃏 Gerando seu card…";
  try {
    if (!myItemsLoaded) await loadMyItems().catch(() => {});
    const canvas = await buildProfileCardCanvas();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("sem-imagem");
    const url = URL.createObjectURL(blob);
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.innerHTML = "";
    const modal = document.createElement("div");
    modal.className = "modal profile-card-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", "Card do seu perfil");
    const close = document.createElement("button");
    close.type = "button";
    close.className = "modal__close";
    close.setAttribute("aria-label", "Fechar");
    close.textContent = "×";
    const title = document.createElement("h3");
    title.className = "modal__title";
    title.textContent = "🃏 Seu card ANIMSTAR";
    const img = document.createElement("img");
    img.className = "profile-card-img";
    img.src = url;
    img.alt = "Card do seu perfil ANIMSTAR";
    const actions = document.createElement("div");
    actions.className = "profile-card-actions";
    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.className = "btn btn--amber";
    shareBtn.textContent = "📤 Compartilhar";
    const downloadBtn = document.createElement("button");
    downloadBtn.type = "button";
    downloadBtn.className = "btn btn--cyan";
    downloadBtn.textContent = "⬇️ Baixar imagem";
    const fileName = `animstar-${myProfile?.username || "perfil"}.png`;
    downloadBtn.addEventListener("click", () => {
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
    });
    shareBtn.addEventListener("click", async () => {
      const file = new File([blob], fileName, { type: "image/png" });
      try {
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: "Meu card ANIMSTAR",
            text: "✦ Minha constelação no ANIMSTAR",
          });
        } else if (navigator.share) {
          await navigator.share({
            title: "Meu card ANIMSTAR",
            text: "✦ Minha constelação no ANIMSTAR",
            url: `${location.origin}${location.pathname}`,
          });
          showToast("Baixe a imagem para mandar junto. 🃏");
        } else {
          downloadBtn.click();
        }
      } catch (error) {
        if (error?.name !== "AbortError") downloadBtn.click();
      }
    });
    const dismiss = () => {
      backdrop.remove();
      URL.revokeObjectURL(url);
    };
    close.addEventListener("click", dismiss);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) dismiss();
    });
    actions.append(shareBtn, downloadBtn);
    modal.append(close, title, img, actions);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
    close.focus();
  } catch (error) {
    console.error("ANIMSTAR: falha ao gerar card", error);
    showToast("Não consegui gerar o card agora. Tente de novo.");
  } finally {
    btn.disabled = false;
    btn.textContent = "🃏 Compartilhar meu card";
  }
}


/* ===== 3.8: setinhas das fileiras (178), atualização ao
   voltar (186) e Online agora do dono (184) ===== */
const HOME_ROW_IDS = ["pra-voce-grid", "temporada-grid", "populares-grid",
  "proxima-grid", "series-alta-grid", "series-populares-grid",
  "filmes-alta-grid", "filmes-cinema-grid"];
function refreshRowArrows(grid) {
  const wrap = grid?.closest?.(".row-wrap");
  if (!wrap) return;
  const prev = wrap.querySelector(".row-arrow--prev");
  const next = wrap.querySelector(".row-arrow--next");
  const max = grid.scrollWidth - grid.clientWidth;
  if (prev) prev.disabled = grid.scrollLeft <= 4;
  if (next) next.disabled = max <= 4 || grid.scrollLeft >= max - 4;
}
function setupRowArrows() {
  HOME_ROW_IDS.forEach((id) => {
    const grid = document.getElementById(id);
    if (!grid || grid.closest(".row-wrap")) return;
    const wrap = document.createElement("div");
    wrap.className = "row-wrap";
    wrap.dataset.row = id;
    grid.parentNode.insertBefore(wrap, grid);
    wrap.appendChild(grid);
    [["prev", "‹", "Voltar na fileira"], ["next", "›", "Avançar na fileira"]]
      .forEach(([dir, label, aria]) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `row-arrow row-arrow--${dir}`;
        btn.textContent = label;
        btn.setAttribute("aria-label", aria);
        btn.addEventListener("click", () => {
          grid.scrollBy({
            left: (dir === "next" ? 1 : -1) * Math.max(240, grid.clientWidth * 0.85),
            behavior: "smooth",
          });
        });
        wrap.appendChild(btn);
      });
    grid.addEventListener("scroll", () => refreshRowArrows(grid),
      { passive: true });
    new MutationObserver(() => refreshRowArrows(grid))
      .observe(grid, { childList: true });
    refreshRowArrows(grid);
  });
  window.addEventListener("resize", () => {
    HOME_ROW_IDS.forEach((id) =>
      refreshRowArrows(document.getElementById(id)));
  }, { passive: true });
}

/* 186: dados vencidos atualizam sozinhos ao voltar pra tela
   ou pra aba — silencioso, sem piscar nem perder rolagem.
   TTL curto p/ não virar tempestade de requisições. */
const AUTO_REFRESH_TTL_MS = 60000;
const autoRefreshAt = { ranking: 0, home: 0, list: 0, notifications: 0 };
function maybeAutoRefresh(view) {
  const now = Date.now();
  const stale = (key) => {
    if (!autoRefreshAt[key]) { autoRefreshAt[key] = now; return false; }
    return now - autoRefreshAt[key] > AUTO_REFRESH_TTL_MS;
  };
  if (view === "home" && stale("ranking")) {
    autoRefreshAt.ranking = now;
    if (rankingLoaded && !rankingLoading) {
      rankingLoaded = false;
      loadRanking();
    }
  }
  if (view === "home" && stale("home")) {
    autoRefreshAt.home = now;
    if (homeSectionsLoaded.size) {
      const mediaType = MEDIA_TYPES[activeMediaType] || MEDIA_TYPES.anime;
      homeSectionsLoaded.delete(mediaType.id);
      loadHomeSections(mediaType);
      loadForYou(mediaType);
    }
  }
  if (view === "list" && currentUser() && myItemsLoaded && stale("list")) {
    autoRefreshAt.list = now;
    const before = JSON.stringify([...myItems.values()]
      .map((i) => [i.id, i.status, i.rating, i.current_episode]));
    loadMyItems().then(() => {
      const after = JSON.stringify([...myItems.values()]
        .map((i) => [i.id, i.status, i.rating, i.current_episode]));
      if (after !== before && currentView === "list") renderMyList();
      refreshCardButtons();
    }).catch(() => {});
  }
  if ((view === "notifications" || view === "home")
      && currentUser() && stale("notifications")) {
    autoRefreshAt.notifications = now;
    refreshNotifications().catch(() => {});
  }
}
function setupAutoRefresh() {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) maybeAutoRefresh(currentView);
  });
}

/* 184: Online agora — SÓ o dono (@sizau) vê o botão e a
   lista. Presença já é broadcast efêmero (id de quem está
   logado; visitante anônimo). Aqui só foto + @ públicos,
   nada de e-mail/lista privada. */
function isSiteOwner() {
  return String(myProfile?.username || "").toLowerCase() === "sizau";
}
function syncOwnerOnlineButton() {
  const btn = document.getElementById("drawer-online-owner");
  if (!btn) return;
  btn.hidden = !isSiteOwner();
  const badge = document.getElementById("drawer-online-badge");
  if (badge) {
    const n = onlineUserIds(presenceState).size;
    badge.textContent = n ? String(n) : "";
    badge.hidden = !n || !isSiteOwner();
  }
}
let ownerOnlineOpen = false;
async function renderOwnerOnline() {
  if (!isSiteOwner()) return;
  const content = document.getElementById("people-content");
  const title = document.getElementById("people-title");
  if (!content || !title) return;
  title.textContent = "🟢 Online agora";
  const ids = [...onlineUserIds(presenceState)];
  const visitors = Math.max(0,
    Object.keys(presenceState || {}).filter((k) => k.startsWith("visitor:")).length);
  content.replaceChildren();
  const note = document.createElement("p");
  note.className = "comments__note";
  note.textContent = ids.length
    ? `${ids.length} ${ids.length === 1 ? "conta logada" : "contas logadas"} com o site aberto`
      + (visitors ? ` · +${visitors} visitante${visitors === 1 ? "" : "s"} sem conta` : "")
    : "Ninguém logado agora além de você.";
  content.appendChild(note);
  if (!ids.length) return;
  await fetchProfilesByIds(ids).catch(() => {});
  if (!ownerOnlineOpen) return;
  const grid = document.createElement("div");
  grid.className = "online-now__grid";
  ids.map((id) => friendProfiles.get(id)).filter(Boolean)
    .sort((a, b) => String(a.username).localeCompare(String(b.username)))
    .forEach((profile) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "online-now__person";
      btn.appendChild(createAvatarFor(profile, personDisplayName(profile)));
      const at = document.createElement("span");
      at.className = "online-now__at";
      at.textContent = `@${profile.username}`;
      btn.appendChild(at);
      btn.setAttribute("aria-label", `Ver perfil de @${profile.username}`);
      btn.addEventListener("click", () => {
        ownerOnlineOpen = false;
        closeModal("people");
        openPublicProfile(profile.username);
      });
      grid.appendChild(btn);
    });
  content.appendChild(grid);
}
function setupOwnerOnline() {
  document.getElementById("drawer-online-owner")
    ?.addEventListener("click", () => {
      if (!isSiteOwner()) return;
      ownerOnlineOpen = true;
      openModal("people");
      renderOwnerOnline();
    });
  document.getElementById("people-close")
    ?.addEventListener("click", () => { ownerOnlineOpen = false; });
  syncOwnerOnlineButton();
}

function init() {
  if (initDone) return; // handlers duplicados quebram a navegação
  initDone = true;
  makeStars();
  setupMediaTabs();
  setupSurprise();
  setupSearch();
  setupAuth();
  setupStatusPicker();
  renderFooterVersion();
  setupMyList();
  setupProfile();
  setupDetail();
  setupSeasonArchive();
  setupStats();
  setupHelp();
  setupDrawer();
  setupMainNav();
  setupCatalog();
  setupRatings();
  setupFriends();
  setupFavorites();
  setupGames();
  setupCrossover();
  setupHall();
  setupNotifications();
  setupCalendar();
  setupPresence();
  setupRowArrows();
  setupAutoRefresh();
  setupOwnerOnline();
  setupSettings34();
  setupPwa();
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

  // Primeira tela conforme o endereço (link direto funciona:
  // abas, detalhes, temporada, busca, lista, perfil, estatísticas).
  // As seções da página inicial carregam ao abrir cada aba.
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
