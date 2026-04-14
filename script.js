/**
 * CineVault - script.js
 * Features: TMDB API, lazy loading, IntersectionObserver, debounced search,
 *           offline detection, watchlist, watch history, tabs, modal preview
 */

'use strict';

// ── CONFIG ──────────────────────────────────────────────────────────────────
const API_KEY = '2cc850c5c02ffa1e779f62476c31b97e';
const BASE_URL = 'https://api.themoviedb.org/3';
const IMG_BASE = 'https://image.tmdb.org/t/p/';
const PLACEHOLDER_IMG = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 240"%3E%3Crect fill="%231c1c27" width="160" height="240"/%3E%3Ctext x="50%25" y="50%25" fill="%23555568" font-size="12" text-anchor="middle" dy=".3em"%3ENo Image%3C/text%3E%3C/svg%3E';

// ── STATE ────────────────────────────────────────────────────────────────────
let state = {
  currentTab: 'all',
  page: 1,
  isLoading: false,
  isFetching: false,
  hasMore: true,
  allMovies: [],
  allTv: [],
  allGames: [],
  currentStack: [],
  heroItem: null,
  modalItem: null,
  isWishlistView: false,
  searchActive: false,
  searchQuery: '',
  isOnline: navigator.onLine,
};

// localStorage keys
const LS_WISHLIST = 'cv_wishlist';
const LS_HISTORY  = 'cv_history';
const LS_USER     = 'cv_user';
const LS_CACHE    = 'cv_cache';

// ── STORAGE HELPERS ──────────────────────────────────────────────────────────
const getWishlist  = () => JSON.parse(localStorage.getItem(LS_WISHLIST) || '[]');
const getHistory   = () => JSON.parse(localStorage.getItem(LS_HISTORY)  || '[]');
const saveWishlist = (d) => localStorage.setItem(LS_WISHLIST, JSON.stringify(d));
const saveHistory  = (d) => localStorage.setItem(LS_HISTORY,  JSON.stringify(d));

// ── CACHE (for offline) ──────────────────────────────────────────────────────
const apiCache = {};
function getCacheKey(url) { return url; }
function setCache(url, data) { apiCache[url] = data; }
function getCache(url) { return apiCache[url] || null; }

// ── DOM REFS ─────────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);
const movieGrid       = $('movie-grid');
const heroSection     = $('hero-section');
const heroTitle       = $('hero-title');
const heroMeta        = $('hero-meta');
const heroOverview    = $('hero-overview');
const heroBackdrop    = $('hero-backdrop');
const sectionTitle    = $('section-title');
const sectionCount    = $('section-count');
const spinner         = $('spinner');
const wishlistCount   = $('wishlist-count');
const offlineBanner   = $('offline-banner');
const searchInput     = $('search-input');
const suggestionsBox  = $('suggestions-box');

// ── INIT ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  loadUserSession();
  setupOfflineDetection();
  setupScrollNavbar();
  setupInfiniteScroll();
  updateWishlistCount();
  fetchAndRender();
});

// ── USER SESSION ─────────────────────────────────────────────────────────────
function loadUserSession() {
  const user = JSON.parse(localStorage.getItem(LS_USER) || '{}');
  if (!user.name) {
    window.location.href = 'login.html';
    return;
  }
  const av = $('profile-avatar');
  if (av) { av.textContent = user.name[0].toUpperCase(); av.title = user.name; }
}

// ── OFFLINE DETECTION ────────────────────────────────────────────────────────
function setupOfflineDetection() {
  function update() {
    state.isOnline = navigator.onLine;
    if (!state.isOnline) {
      offlineBanner.classList.add('visible');
    } else {
      offlineBanner.classList.remove('visible');
      if (state.allMovies.length === 0) fetchAndRender();
    }
  }
  window.addEventListener('online',  update);
  window.addEventListener('offline', update);
  update();
}

// ── NAVBAR SCROLL ────────────────────────────────────────────────────────────
function setupScrollNavbar() {
  const nav = $('navbar');
  window.addEventListener('scroll', () => {
    nav.classList.toggle('scrolled', window.scrollY > 10);
  }, { passive: true });
}

// ── API FETCH (with cache + offline fallback) ─────────────────────────────────
async function apiFetch(url) {
  const cached = getCache(url);
  if (!state.isOnline) {
    if (cached) return cached;
    throw new Error('Offline and no cache available.');
  }
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    setCache(url, data);
    return data;
  } catch (err) {
    if (cached) return cached;
    throw err;
  }
}

// ── FETCH & RENDER ────────────────────────────────────────────────────────────
async function fetchAndRender(reset = false) {
  if (state.isLoading) return;
  if (reset) {
    state.page = 1;
    state.hasMore = true;
    state.currentStack = [];
    movieGrid.innerHTML = '';
  }
  if (!state.hasMore) return;

  state.isLoading = true;
  spinner.classList.add('visible');

  // Show skeletons on first load
  if (state.page === 1) showSkeletons(10);

  try {
    const results = await fetchPageData(state.currentTab, state.page);
    if (state.page === 1) {
      movieGrid.innerHTML = '';
      // Set hero
      if (results.length > 0) {
        state.heroItem = results[0];
        renderHero(state.heroItem);
      }
    }
    appendCards(results);
    state.currentStack = [...state.currentStack, ...results];
    state.page++;
    if (results.length < 10) state.hasMore = false;
  } catch (err) {
    console.error(err);
    if (state.page === 1) {
      movieGrid.innerHTML = `<div style="grid-column:1/-1;color:#8a8a9a;padding:40px;text-align:center;">
        Failed to load content. ${!state.isOnline ? 'You are offline.' : 'Check your connection.'}</div>`;
    }
  }

  state.isLoading = false;
  spinner.classList.remove('visible');
}

async function fetchPageData(tab, page) {
  const endpoints = {
    all:   `${BASE_URL}/trending/all/day?api_key=${API_KEY}&page=${page}`,
    movie: `${BASE_URL}/trending/movie/day?api_key=${API_KEY}&page=${page}`,
    tv:    `${BASE_URL}/trending/tv/day?api_key=${API_KEY}&page=${page}`,
    game:  `${BASE_URL}/discover/movie?api_key=${API_KEY}&with_genres=10770&page=${page}`,
  };
  const url = endpoints[tab] || endpoints.all;
  const data = await apiFetch(url);
  return (data.results || []).map(normalizeItem);
}

function normalizeItem(raw) {
  const type = raw.media_type || (raw.first_air_date ? 'tv' : 'movie');
  return {
    id:       raw.id,
    type:     type,
    title:    raw.title || raw.name || 'Unknown',
    poster:   raw.poster_path   ? `${IMG_BASE}w342${raw.poster_path}`   : '',
    backdrop: raw.backdrop_path ? `${IMG_BASE}w780${raw.backdrop_path}` : '',
    rating:   raw.vote_average  ? parseFloat(raw.vote_average).toFixed(1) : 'N/A',
    year:     (raw.release_date || raw.first_air_date || '').slice(0, 4) || 'N/A',
    overview: raw.overview || 'No description available.',
    genres:   raw.genre_ids || [],
  };
}

// ── HERO ─────────────────────────────────────────────────────────────────────
function renderHero(item) {
  heroTitle.textContent   = item.title;
  heroOverview.textContent = item.overview;
  heroMeta.innerHTML = `
    <span class="rating">&#9733; ${item.rating}</span>
    <span class="dot">•</span>
    <span>${item.year}</span>
    <span class="dot">•</span>
    <span style="text-transform:capitalize;">${item.type}</span>`;
  if (item.backdrop) {
    heroBackdrop.style.backgroundImage = `url(${item.backdrop})`;
  }
}

function openHeroPreview() { if (state.heroItem) openModal(state.heroItem); }
function addHeroToWishlist() { if (state.heroItem) addToWishlist(state.heroItem); }

// ── CARDS ─────────────────────────────────────────────────────────────────────
function showSkeletons(n) {
  movieGrid.innerHTML = '';
  for (let i = 0; i < n; i++) {
    const s = document.createElement('div');
    s.className = 'skeleton-card';
    movieGrid.appendChild(s);
  }
}

function appendCards(items) {
  // Remove skeletons first time
  movieGrid.querySelectorAll('.skeleton-card').forEach(s => s.remove());

  items.forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = 'movie-card';
    card.style.animationDelay = `${(idx % 10) * 40}ms`;

    const badgeClass = { movie: 'badge-movie', tv: 'badge-tv', game: 'badge-game' }[item.type] || 'badge-movie';

    card.innerHTML = `
      <span class="card-type-badge ${badgeClass}">${item.type}</span>
      <img
        class="lazy-img"
        data-src="${item.poster || PLACEHOLDER_IMG}"
        src="${PLACEHOLDER_IMG}"
        alt="${item.title}"
        loading="lazy"
      >
      <div class="card-overlay">
        <div class="card-title">${item.title}</div>
        <div class="card-meta-small">${item.year} &nbsp;|&nbsp; <span class="card-rating">&#9733; ${item.rating}</span></div>
        <div class="card-buttons">
          <button class="card-btn" onclick="event.stopPropagation();addToWishlist(${JSON.stringify(item).replace(/"/g,'&quot;')})">+ List</button>
          <button class="card-btn" onclick="event.stopPropagation();addToHistory(${JSON.stringify(item).replace(/"/g,'&quot;')})">&#10003;</button>
        </div>
      </div>
    `;

    card.addEventListener('click', () => openModal(item));
    movieGrid.appendChild(card);
    observeLazy(card.querySelector('.lazy-img'));
  });

  updateSectionLabel();
}

// ── LAZY LOAD (IntersectionObserver) ─────────────────────────────────────────
const lazyObserver = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      const img = entry.target;
      if (img.dataset.src) {
        img.src = img.dataset.src;
        img.removeAttribute('data-src');
        lazyObserver.unobserve(img);
      }
    }
  });
}, { rootMargin: '300px 0px' });

function observeLazy(img) {
  if (img) lazyObserver.observe(img);
}

// ── INFINITE SCROLL ───────────────────────────────────────────────────────────
function setupInfiniteScroll() {
  const sentinel = $('load-more-sentinel');
  const scrollObserver = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting && !state.isLoading && state.hasMore && !state.searchActive) {
      fetchAndRender();
    }
  }, { rootMargin: '400px 0px' });
  if (sentinel) scrollObserver.observe(sentinel);
}

// ── TABS ──────────────────────────────────────────────────────────────────────
function switchTab(tab) {
  if (state.currentTab === tab && !state.isWishlistView) return;
  state.currentTab = tab;
  state.searchActive = false;
  state.isWishlistView = false;
  searchInput.value = '';
  suggestionsBox.classList.remove('open');
  suggestionsBox.innerHTML = '';

  document.querySelectorAll('.nav-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.tab === tab);
  });

  const labels = { all: 'Trending Now', tv: 'Top TV Shows', movie: 'Top Movies', game: 'Video Games' };
  sectionTitle.textContent = labels[tab] || 'Content';
  heroSection.style.display = '';

  fetchAndRender(true);
}

function updateSectionLabel() {
  const cards = movieGrid.querySelectorAll('.movie-card').length;
  sectionCount.textContent = cards > 0 ? `${cards}+ titles` : '';
}

// ── SEARCH (debounced) ────────────────────────────────────────────────────────
let searchTimer = null;

function handleSearch(val) {
  clearTimeout(searchTimer);
  if (!val.trim()) {
    suggestionsBox.classList.remove('open');
    suggestionsBox.innerHTML = '';
    return;
  }
  searchTimer = setTimeout(() => runSearch(val.trim()), 350);
}

async function runSearch(query) {
  state.searchQuery = query;
  suggestionsBox.innerHTML = '<div class="sugg-empty">Searching…</div>';
  suggestionsBox.classList.add('open');

  try {
    const url = `${BASE_URL}/search/multi?api_key=${API_KEY}&query=${encodeURIComponent(query)}&page=1&include_adult=false`;
    const data = await apiFetch(url);
    const results = (data.results || []).slice(0, 8).map(normalizeItem);

    if (results.length === 0) {
      suggestionsBox.innerHTML = '<div class="sugg-empty">No results found</div>';
      return;
    }

    suggestionsBox.innerHTML = results.map(item => `
      <div class="sugg-item" onclick="selectSuggestion(${item.id}, '${item.type}')">
        <img class="sugg-thumb" src="${item.poster || PLACEHOLDER_IMG}" alt="${item.title}">
        <div class="sugg-info">
          <div class="sugg-name">${item.title}</div>
          <div class="sugg-meta">${item.type.toUpperCase()} &nbsp;•&nbsp; ${item.year} &nbsp;•&nbsp; ⭐ ${item.rating}</div>
        </div>
      </div>
    `).join('');

    // Also update main grid with search results
    state.searchActive = true;
    heroSection.style.display = 'none';
    sectionTitle.textContent = `Results for "${query}"`;
    movieGrid.innerHTML = '';
    appendCards(results);
    state.currentStack = results;
  } catch (err) {
    suggestionsBox.innerHTML = '<div class="sugg-empty">Search failed</div>';
  }
}

function selectSuggestion(id, type) {
  suggestionsBox.classList.remove('open');
  const item = state.currentStack.find(m => m.id === id && m.type === type);
  if (item) openModal(item);
}

// Close suggestions on outside click
document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-container')) {
    suggestionsBox.classList.remove('open');
  }
});

// ── MODAL ─────────────────────────────────────────────────────────────────────
function openModal(item) {
  state.modalItem = item;
  $('modal-title').textContent = item.title;
  $('modal-overview').textContent = item.overview;
  $('modal-poster').src = item.poster || PLACEHOLDER_IMG;
  $('modal-backdrop-img').src = item.backdrop || item.poster || PLACEHOLDER_IMG;
  $('modal-meta-row').innerHTML = `
    <span class="rating">&#9733; ${item.rating}</span>
    <span class="tag">${item.year}</span>
    <span class="tag" style="text-transform:capitalize;">${item.type}</span>
  `;
  $('modal-overlay').classList.add('open');
  document.body.style.overflow = 'hidden';

  // Fetch extra details
  fetchExtraDetails(item);
}

async function fetchExtraDetails(item) {
  if (!state.isOnline) return;
  try {
    const endpoint = item.type === 'tv'
      ? `${BASE_URL}/tv/${item.id}?api_key=${API_KEY}`
      : `${BASE_URL}/movie/${item.id}?api_key=${API_KEY}`;
    const data = await apiFetch(endpoint);
    const genres = (data.genres || []).map(g => `<span class="tag">${g.name}</span>`).join('');
    const extra = item.type === 'tv'
      ? `<span class="tag">Seasons: ${data.number_of_seasons || 'N/A'}</span>`
      : `<span class="tag">${data.runtime ? data.runtime + ' min' : ''}</span>`;
    $('modal-meta-row').innerHTML = `
      <span class="rating">&#9733; ${parseFloat(data.vote_average || 0).toFixed(1)}</span>
      <span class="tag">${item.year}</span>
      ${extra} ${genres}`;
  } catch (_) {}
}

function closeModal() {
  $('modal-overlay').classList.remove('open');
  document.body.style.overflow = '';
  state.modalItem = null;
}

function handleOverlayClick(e) {
  if (e.target === $('modal-overlay')) closeModal();
}

function addModalToWishlist() { if (state.modalItem) addToWishlist(state.modalItem); }
function addModalToHistory()  { if (state.modalItem) addToHistory(state.modalItem); }

// ── WISHLIST & HISTORY ────────────────────────────────────────────────────────
function addToWishlist(item) {
  const list = getWishlist();
  if (list.find(m => m.id === item.id)) { showToast(`"${item.title}" is already in your watchlist`); return; }
  list.unshift(item);
  saveWishlist(list);
  updateWishlistCount();
  showToast(`+ Added "${item.title}" to watchlist`);
}

function addToHistory(item) {
  const list = getHistory();
  if (!list.find(m => m.id === item.id)) {
    list.unshift(item);
    saveHistory(list);
  }
  showToast(`✓ Marked "${item.title}" as watched`);
}

function showWishlist() {
  const list = getWishlist();
  state.isWishlistView = true;
  state.searchActive = true;
  heroSection.style.display = 'none';
  sectionTitle.textContent = 'My Watchlist';
  movieGrid.innerHTML = '';

  if (list.length === 0) {
    movieGrid.innerHTML = `
      <div style="grid-column:1/-1;display:flex;flex-direction:column;align-items:center;gap:14px;padding:60px;color:#555568;text-align:center;">
        <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
        <p>Your watchlist is empty.<br>Start adding movies and shows!</p>
      </div>`;
    return;
  }
  appendCardsWithRemove(list);
}

function appendCardsWithRemove(items) {
  items.forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = 'movie-card';
    card.style.animationDelay = `${idx * 40}ms`;
    const badgeClass = { movie: 'badge-movie', tv: 'badge-tv', game: 'badge-game' }[item.type] || 'badge-movie';

    card.innerHTML = `
      <span class="card-type-badge ${badgeClass}">${item.type}</span>
      <img class="lazy-img" data-src="${item.poster || PLACEHOLDER_IMG}" src="${PLACEHOLDER_IMG}" alt="${item.title}">
      <div class="card-overlay">
        <div class="card-title">${item.title}</div>
        <div class="card-meta-small">${item.year}</div>
        <div class="card-buttons">
          <button class="card-btn danger" onclick="event.stopPropagation();removeFromWishlist(${item.id})">Remove</button>
        </div>
      </div>`;

    card.addEventListener('click', () => openModal(item));
    movieGrid.appendChild(card);
    observeLazy(card.querySelector('.lazy-img'));
  });
}

function removeFromWishlist(id) {
  const list = getWishlist().filter(m => m.id !== id);
  saveWishlist(list);
  updateWishlistCount();
  showToast('Removed from watchlist');
  showWishlist();
}

function updateWishlistCount() {
  const count = getWishlist().length;
  if (wishlistCount) wishlistCount.textContent = count;
}

// ── SIDENAV ───────────────────────────────────────────────────────────────────
function openNav()  { $('sidenav').classList.add('open'); }
function closeNav() { $('sidenav').classList.remove('open'); }

document.addEventListener('click', (e) => {
  const nav = $('sidenav');
  if (nav && nav.classList.contains('open') && !nav.contains(e.target) && !e.target.closest('.menu-btn')) {
    closeNav();
  }
});

// ── AUTH FUNCTIONS ────────────────────────────────────────────────────────────
// Shared across login/register/profile
const LS_USERS = 'cv_users';

function showError(msg, errorElId = 'error-msg') {
  const el = $(errorElId);
  if (el) {
    el.textContent = msg;
    el.style.display = 'block';
    setTimeout(() => { el.style.display = 'none'; }, 4000);
  }
}

function showSuccess(msg, successElId = 'success-msg') {
  const el = $(successElId);
  if (el) {
    el.textContent = msg;
    el.style.display = 'block';
  }
}

function togglePass(passwordId) {
  const inp = $(passwordId);
  if (!inp) return;
  const btn = inp.nextElementSibling;
  if (inp.type === 'password') {
    inp.type = 'text';
    if (btn) btn.textContent = 'Hide';
  } else {
    inp.type = 'password';
    if (btn) btn.textContent = 'Show';
  }
}

function updateInitials(fullnameId, initialsId) {
  const fullnameEl = $(fullnameId);
  const initialsEl = $(initialsId);
  if (!fullnameEl || !initialsEl) return;
  const val = fullnameEl.value;
  const initials = val.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2) || '?';
  initialsEl.textContent = initials;
}

function previewAvatar(fileInputId, imgId, initialsId) {
  const input = $(fileInputId);
  if (!input || !input.files || !input.files[0]) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = $(imgId);
    const initialsEl = $(initialsId);
    if (img) {
      img.src = e.target.result;
      img.style.display = 'block';
    }
    if (initialsEl) initialsEl.style.display = 'none';
  };
  reader.readAsDataURL(input.files[0]);
}

function handleLogin(e, emailId = 'email', passwordId = 'password', btnId = 'login-btn', spinnerId = 'btn-spinner') {
  e.preventDefault();
  const email = $(emailId)?.value.trim() || '';
  const pass = $(passwordId)?.value || '';
  const btn = $(btnId);
  const sp = $(spinnerId);

  if (!email || !pass) {
    showError('Please fill in all fields.');
    return;
  }
  if (pass.length < 6) {
    showError('Password must be at least 6 characters.');
    return;
  }

  if (btn) btn.disabled = true;
  if (sp) sp.style.display = 'inline-block';

  setTimeout(() => {
    const users = JSON.parse(localStorage.getItem(LS_USERS) || '[]');
    const match = users.find(u => u.email === email && u.password === pass);

    if (match || users.length === 0) {
      const name = match ? match.name : email.split('@')[0];
      localStorage.setItem(LS_USER, JSON.stringify({ name, email, isGuest: false }));
      window.location.href = 'index.html';
    } else {
      showError('Invalid email or password. Try registering first.');
      if (btn) btn.disabled = false;
      if (sp) sp.style.display = 'none';
    }
  }, 900);
}

function guestLogin() {
  localStorage.setItem(LS_USER, JSON.stringify({ name: 'Guest', email: '', isGuest: true }));
  window.location.href = 'index.html';
}

function handleRegister(e, fullnameId = 'fullname', emailId = 'email', passwordId = 'password', confirmId = 'confirm-password', regBtnId = 'reg-btn', spinnerId = 'btn-spinner') {
  e.preventDefault();
  const name = $(fullnameId)?.value.trim() || '';
  const email = $(emailId)?.value.trim() || '';
  const pass = $(passwordId)?.value || '';
  const confirm = $(confirmId)?.value || '';
  const gender = document.querySelector('input[name="gender"]:checked')?.value || '';

  if (pass !== confirm) {
    showError('Passwords do not match.');
    return;
  }
  if (pass.length < 6) {
    showError('Password must be at least 6 characters.');
    return;
  }

  const btn = $(regBtnId);
  const sp = $(spinnerId);
  if (btn) btn.disabled = true;
  if (sp) sp.style.display = 'inline-block';

  setTimeout(() => {
    const users = JSON.parse(localStorage.getItem(LS_USERS) || '[]');
    if (users.find(u => u.email === email)) {
      showError('An account with this email already exists.');
      if (btn) btn.disabled = false;
      if (sp) sp.style.display = 'none';
      return;
    }
    users.push({ name, email, password: pass, gender });
    localStorage.setItem(LS_USERS, JSON.stringify(users));
    localStorage.setItem(LS_USER, JSON.stringify({ name, email, isGuest: false }));
    showSuccess('Account created! Redirecting…', 'success-msg');
    setTimeout(() => window.location.href = 'index.html', 1200);
  }, 900);
}

// ── TOAST ─────────────────────────────────────────────────────────────────────
let toastTimer = null;
function showToast(msg) {
  const toast = $('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
}

