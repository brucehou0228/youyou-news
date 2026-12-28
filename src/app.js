import { CATEGORY_META, COMPANIES, NEWS_ITEMS, SKILL_KIND_META, SKILLS } from "./data.js";
import {
  createNewsViaApi,
  fetchSyncedQuotes,
  fetchSyncedSkills,
  initFirebaseRealtime,
  reconnectFirebaseRealtime,
  signInAdminWithGoogle,
  signOutAdmin,
  updateNewsFeaturedViaApi,
} from "./firebase-client.js";

const STORAGE_SAVED_KEY = "youdian_saved_ids_v1";

const state = {
  tab: "overview",
  newsCategory: "all",
  newsCompany: "all",
  newsOnlySaved: false,
  companyRegion: "all",
  quoteMode: "quotes", // quotes | entries
  quoteThinker: "all",
  quoteCategory: "all",
  skillKind: "all",
  auth: "guest", // guest | admin
  authEmail: "",
  dataMode: "local", // local | connecting | firestore | error
  syncedVaultCount: 0,
  viewState: "normal", // normal | loading | empty | error
  theme: "dark", // dark | light
  openInfoKey: null,
  newsList: sortNews([...NEWS_ITEMS]),
  companyList: [...COMPANIES],
  quoteList: [],
  quoteEntries: [],
  thinkerList: [],
  skillList: [...SKILLS],
  savedIds: new Set(loadSavedIds()),
};

function sortNews(list) {
  return [...list].sort((a, b) => {
    const featDiff = Number(Boolean(b.featured)) - Number(Boolean(a.featured));
    if (featDiff !== 0) return featDiff;
    return String(b.publishedAt || "").localeCompare(String(a.publishedAt || ""));
  });
}

function countTodayNews(list) {
  const now = new Date();
  const todayPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
  return list.filter((item) => String(item.publishedAt || "").startsWith(todayPrefix)).length;
}

function loadSavedIds() {
  try {
    const raw = localStorage.getItem(STORAGE_SAVED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistSavedIds() {
  try {
    localStorage.setItem(STORAGE_SAVED_KEY, JSON.stringify([...state.savedIds]));
  } catch {
    // 忽略隐私模式写入限制
  }
}

function esc(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHref(url = "") {
  const s = String(url || "").trim();
  if (/^https?:\/\//i.test(s)) return esc(s);
  return "#";
}

function companyNameBySlug(slug) {
  return state.companyList.find((c) => c.slug === slug)?.name || slug;
}

function skillNameBySlug(slug) {
  return state.skillList.find((s) => s.slug === slug)?.name || slug;
}

let toastTimer = null;
function showToast(message) {
  const el = document.getElementById("toastEl");
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2400);
}

async function copyText(text, label = "内容") {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`已复制${label}`);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    showToast(`已复制${label}`);
  }
}

function renderInfoTrigger(key, title, body) {
  const expanded = state.openInfoKey === key;
  return `
    <button class="info-trigger" data-info-key="${esc(key)}" aria-expanded="${expanded}" aria-label="${esc(title)}说明" title="查看说明">i</button>
    ${
      expanded
        ? `<div class="info-popover" role="tooltip"><strong>${esc(title)}</strong>${esc(body)}</div>`
        : ""
    }
  `;
}

function renderStateFallback(channelLabel) {
  if (state.viewState === "loading") {
    return `
      <div class="skeleton-grid" aria-busy="true">
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
      </div>
    `;
  }
  if (state.viewState === "error") {
    return `
      <div class="state-box error">
        <h3 class="state-title">${esc(channelLabel)}同步异常</h3>
        <p class="state-desc">未能连接实时数据源，请检查网络或稍后重试。</p>
        <button class="btn-primary" data-action="retry-state">重新加载</button>
      </div>
    `;
  }
  if (state.viewState === "empty") {
    return `
      <div class="state-box">
        <h3 class="state-title">暂无匹配的 ${esc(channelLabel)}</h3>
        <p class="state-desc">当前筛选条件下没有可展示的条目。</p>
        <button class="btn-secondary" data-action="reset-all">恢复默认视图</button>
      </div>
    `;
  }
  return null;
}

function renderNewsCard(item) {
  const cat = CATEGORY_META[item.category] || { label: item.category, tone: "slate" };
  const isSaved = state.savedIds.has(item.id);
  const safeId = esc(item.id);
  return `
    <article class="news-card ${item.featured ? "featured" : ""}" data-open-news="${safeId}">
      <div class="card-meta-row">
        <div class="meta-left">
          <span class="badge badge-${esc(cat.tone)}">${esc(cat.label)}</span>
          ${item.featured ? `<span class="badge badge-cyan">置顶</span>` : ""}
          <span class="meta-time">${esc(item.sourceName)}</span>
        </div>
        <span class="meta-time">${esc(item.publishedAt)}</span>
      </div>
      <h3 class="news-title">${esc(item.title)}</h3>
      <p class="news-summary">${esc(item.summary)}</p>
      <div class="card-footer">
        <div class="tag-row">
          ${(Array.isArray(item.companySlugs) ? item.companySlugs : [])
            .map(
              (slug) =>
                `<button class="link-pill" data-jump-company="${esc(slug)}">@${esc(companyNameBySlug(slug))}</button>`
            )
            .join("")}
          ${(Array.isArray(item.skillSlugs) ? item.skillSlugs : [])
            .map(
              (slug) =>
                `<button class="link-pill mono" data-jump-skill="${esc(slug)}">${esc(skillNameBySlug(slug))}</button>`
            )
            .join("")}
        </div>
        <div class="action-inline">
          ${
            state.auth === "admin"
              ? `<button class="mini-btn" data-toggle-featured="${safeId}">${item.featured ? "取消置顶" : "置顶"}</button>`
              : ""
          }
          <button class="mini-btn ${isSaved ? "saved" : ""}" data-toggle-save="${safeId}">
            ${isSaved ? "★ 已收藏" : "☆ 收藏"}
          </button>
        </div>
      </div>
    </article>
  `;
}

function renderOverview() {
  const fallback = renderStateFallback("情报总览");
  const todayCount = countTodayNews(state.newsList);
  const totalProducts = state.companyList.reduce(
    (acc, c) => acc + (Array.isArray(c.products) ? c.products.length : 0),
    0
  );
  const mobileSlogan = `
    <div class="mobile-slogan-bar">
      <span><strong>Youdian</strong> · 愿我们与AI共同进步</span>
      <span class="mono">${state.dataMode === "firestore" ? "LIVE" : "SYNC"}</span>
    </div>
  `;
  const kpis = `
    ${mobileSlogan}
    <section class="kpi-strip" aria-label="核心指标">
      <div class="kpi-card">
        <div class="kpi-label"><span>实时情报</span><span class="mono">NEWS</span></div>
        <div class="kpi-value">${state.newsList.length}</div>
        <div class="kpi-delta">${todayCount > 0 ? `今日 +${todayCount} 条更新` : "最近 30 条实时窗口"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>追踪 AI 公司</span><span class="mono">COMPANIES</span></div>
        <div class="kpi-value">${state.companyList.length}</div>
        <div class="kpi-delta">覆盖 ${totalProducts} 款核心产品</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>大佬语录</span><span class="mono">QUOTES</span></div>
        <div class="kpi-value">${state.quoteList.length}</div>
        <div class="kpi-delta">${state.thinkerList.length} 位人物 · ${state.quoteEntries.length} 篇深研</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Skill 资产</span><span class="mono">SKILLS</span></div>
        <div class="kpi-value">${state.skillList.filter((s) => s.kind !== "candidate").length}</div>
        <div class="kpi-delta">+${state.skillList.filter((s) => s.kind === "candidate").length} 项候选提案</div>
      </div>
    </section>
  `;

  if (fallback) return kpis + fallback;

  const topNews = state.newsList.slice(0, 4);
  const topQuotes = state.quoteList.slice(0, 2);
  const featuredSkills = state.skillList.filter((s) => s.featured || s.kind === "candidate").slice(0, 4);
  const hotCompanies = state.companyList.slice(0, 4);

  return `
    ${kpis}
    <div class="overview-grid">
      <section>
        <div class="section-head">
          <div class="section-title-group">
            <h2 class="section-title">最新情报流</h2>
            ${renderInfoTrigger("overview-news", "情报流口径", "聚合高信噪比 AI 模型、Agent 与产品动态，置顶优先展示，支持点击查看要点及关联公司/Skill。")}
          </div>
          <button class="mini-btn" data-nav="news">全部新闻 →</button>
        </div>
        <div class="news-list">
          ${
            topNews.length
              ? topNews.map(renderNewsCard).join("")
              : `<div class="state-box"><h3 class="state-title">暂无已发布情报</h3><p class="state-desc">新情报发布后将实时推送至此。</p></div>`
          }
        </div>
      </section>

      <aside class="sidebar-stack">
        <section class="panel">
          <div class="section-head">
            <div class="section-title-group">
              <h2 class="section-title">精选大佬语录</h2>
              ${renderInfoTrigger("overview-quotes", "大佬语录同步", "同步自 Thinker Vault（/yulu），沉淀一线 AI 领袖中英对照金句与深度访谈观点。")}
            </div>
            <button class="mini-btn" data-nav="quotes">全部 →</button>
          </div>
          <div>
            ${
              topQuotes.length
                ? topQuotes
                    .map(
                      (q) => `
                        <div class="compact-item" data-open-quote-entry="${esc(q.entryId)}">
                          <div class="card-meta-row">
                            <span class="badge badge-cyan">${esc(q.thinker)}</span>
                            <span class="meta-time">${esc(q.date)}</span>
                          </div>
                          <div class="compact-title">“${esc(q.zh)}”</div>
                          <div class="compact-sub">${esc(q.thinkerRole)} · ${esc(q.context)}</div>
                        </div>
                      `
                    )
                    .join("")
                : `<div class="compact-sub">运行 sync_yulu_vault.py 后即可同步语录</div>`
            }
          </div>
        </section>

        <section class="panel">
          <div class="section-head">
            <div class="section-title-group">
              <h2 class="section-title">核心 AI 公司</h2>
              ${renderInfoTrigger("overview-comp", "公司图谱", "聚焦主流大模型与智能体公司，追踪产品矩阵与关键里程碑。")}
            </div>
            <button class="mini-btn" data-nav="companies">全部 →</button>
          </div>
          <div>
            ${
              hotCompanies.length
                ? hotCompanies
                    .map((c) => {
                      const milestones = Array.isArray(c.milestones) ? c.milestones : [];
                      const latest = milestones[0] || null;
                      return `
                        <div class="compact-item" data-open-company="${esc(c.slug)}">
                          <div class="card-meta-row">
                            <span class="badge badge-slate mono">${esc(c.region)}</span>
                            <span class="meta-time">${esc(latest?.date || "")}</span>
                          </div>
                          <div class="compact-title">${esc(c.name)}</div>
                          <div class="compact-sub">${esc(latest?.title || c.tagline || "暂无里程碑记录")}</div>
                        </div>
                      `;
                    })
                    .join("")
                : `<div class="compact-sub">暂无公司档案</div>`
            }
          </div>
        </section>

        <section class="panel">
          <div class="section-head">
            <div class="section-title-group">
              <h2 class="section-title">精选 Skill 能力</h2>
              ${renderInfoTrigger("overview-skills", "Skill 能力库", "同步 content-vault 正式 Skill、安全 Hook、自动化脚本与候选提案，支持一键复制触发词。")}
            </div>
            <button class="mini-btn" data-nav="skills">全部 →</button>
          </div>
          <div>
            ${
              featuredSkills.length
                ? featuredSkills
                    .map((s) => {
                      const km = SKILL_KIND_META[s.kind] || { label: s.kind, tone: "slate" };
                      return `
                        <div class="compact-item" data-open-skill="${esc(s.slug)}">
                          <div class="card-meta-row">
                            <span class="badge badge-${esc(km.tone)}">${esc(km.label)}</span>
                            <span class="meta-time">${esc(s.addedWeek)}</span>
                          </div>
                          <div class="compact-title mono">${esc(s.name)} · ${esc(s.title)}</div>
                          <div class="compact-sub">${esc(s.trigger)}</div>
                        </div>
                      `;
                    })
                    .join("")
                : `<div class="compact-sub">暂无 Skill 资产</div>`
            }
          </div>
        </section>
      </aside>
    </div>
  `;
}

function renderNewsChannel() {
  const header = `
    <div class="section-head">
      <div class="section-title-group">
        <h2 class="section-title">新闻中心</h2>
        ${renderInfoTrigger("news-info", "新闻中心说明", "所有条目均按去水化标准提炼核心要点与原文出处；兼容 /youyou 收件箱半自动沉淀结构。")}
      </div>
      <div class="action-inline">
        <button class="chip ${state.newsOnlySaved ? "active" : ""}" data-action="toggle-saved-filter">
          ${state.newsOnlySaved ? "★ 仅看收藏" : "☆ 仅看收藏"} (${state.newsList.filter((n) => state.savedIds.has(n.id)).length})
        </button>
      </div>
    </div>
    <div class="filter-bar">
      <button class="chip ${state.newsCategory === "all" ? "active" : ""}" data-news-cat="all">全部分类</button>
      ${Object.entries(CATEGORY_META)
        .map(
          ([key, meta]) =>
            `<button class="chip ${state.newsCategory === key ? "active" : ""}" data-news-cat="${esc(key)}">${esc(meta.label)}</button>`
        )
        .join("")}
    </div>
    <div class="filter-bar">
      <button class="chip ${state.newsCompany === "all" ? "active" : ""}" data-news-comp="all">全部公司</button>
      ${state.companyList
        .map(
          (c) =>
            `<button class="chip ${state.newsCompany === c.slug ? "active" : ""}" data-news-comp="${esc(c.slug)}">${esc(c.name)}</button>`
        )
        .join("")}
    </div>
  `;

  const fallback = renderStateFallback("新闻");
  if (fallback) return header + fallback;

  const filtered = state.newsList.filter((item) => {
    if (state.newsCategory !== "all" && item.category !== state.newsCategory) return false;
    if (state.newsCompany !== "all" && !(Array.isArray(item.companySlugs) ? item.companySlugs : []).includes(state.newsCompany)) {
      return false;
    }
    if (state.newsOnlySaved && !state.savedIds.has(item.id)) return false;
    return true;
  });

  if (filtered.length === 0) {
    return (
      header +
      `
      <div class="state-box">
        <h3 class="state-title">没有符合条件的情报</h3>
        <p class="state-desc">可切换分类或公司标签重新检索。</p>
        <button class="btn-secondary" data-action="reset-news-filters">重置筛选</button>
      </div>
    `
    );
  }

  return `${header}<div class="news-list">${filtered.map(renderNewsCard).join("")}</div>`;
}

function renderCompaniesChannel() {
  const header = `
    <div class="section-head">
      <div class="section-title-group">
        <h2 class="section-title">AI 公司与产品发展图谱</h2>
        ${renderInfoTrigger("comp-info", "图谱收录标准", "收录对模型能力、开发工具链与产业格局具有持续影响力的核心 AI 公司，点击卡片查看完整产品矩阵与发展时间线。")}
      </div>
    </div>
    <div class="filter-bar">
      <button class="chip ${state.companyRegion === "all" ? "active" : ""}" data-comp-region="all">全部地区</button>
      <button class="chip ${state.companyRegion === "US" ? "active" : ""}" data-comp-region="US">美国</button>
      <button class="chip ${state.companyRegion === "CN" ? "active" : ""}" data-comp-region="CN">中国</button>
    </div>
  `;

  const fallback = renderStateFallback("AI 公司档案");
  if (fallback) return header + fallback;

  const filtered = state.companyList.filter(
    (c) => state.companyRegion === "all" || c.region === state.companyRegion
  );

  if (filtered.length === 0) {
    return (
      header +
      `
      <div class="state-box">
        <h3 class="state-title">暂无匹配的 AI 公司档案</h3>
        <p class="state-desc">可切换地区筛选条件查看全部公司。</p>
      </div>
    `
    );
  }

  return `
    ${header}
    <div class="company-grid">
      ${filtered
        .map((c) => {
          const milestones = Array.isArray(c.milestones) ? c.milestones : [];
          const products = Array.isArray(c.products) ? c.products : [];
          const focusAreas = Array.isArray(c.focusAreas) ? c.focusAreas : [];
          const latest = milestones[0] || null;
          const relatedCount = state.newsList.filter((n) =>
            (Array.isArray(n.companySlugs) ? n.companySlugs : []).includes(c.slug)
          ).length;
          return `
            <article class="company-card" data-open-company="${esc(c.slug)}">
              <div class="company-head">
                <div>
                  <h3 class="company-name">${esc(c.name)}</h3>
                  <p class="company-tagline">${esc(c.tagline)}</p>
                </div>
                <span class="badge badge-slate mono">${esc(c.region)} · ${esc(c.foundedYear)}</span>
              </div>
              <div class="tag-row">
                ${focusAreas.map((f) => `<span class="badge badge-cyan">${esc(f)}</span>`).join("")}
              </div>
              <div class="product-chips">
                ${products.map((p) => `<span class="product-chip">${esc(p?.name || "")}</span>`).join("")}
              </div>
              <div class="milestone-preview">
                <span class="mono" style="color:var(--accent)">${esc(latest?.date || "—")}</span>
                <span>${esc(latest?.title || "暂无里程碑记录")}</span>
              </div>
              <div class="card-footer">
                <span class="meta-time">${products.length} 款产品 · ${milestones.length} 个里程碑</span>
                <span class="meta-time" style="color:var(--accent)">${relatedCount} 条关联情报 →</span>
              </div>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderQuotesChannel() {
  const thinkers = Array.from(
    new Map(
      state.quoteList.map((q) => [q.thinkerSlug || q.thinker, { slug: q.thinkerSlug || q.thinker, name: q.thinker }])
    ).values()
  );
  const categories = Array.from(new Set(state.quoteList.map((q) => q.category).filter(Boolean)));

  const header = `
    <div class="section-head">
      <div class="section-title-group">
        <h2 class="section-title">大佬语录</h2>
        ${renderInfoTrigger("quotes-info", "语录同步口径", "同步自本机 Thinker Vault（/yulu），按人物与议题双维度沉淀中英对照金句与深度访谈观点，支持一键复制金句。")}
      </div>
      <div class="action-inline">
        <button class="chip ${state.quoteMode === "quotes" ? "active" : ""}" data-quote-mode="quotes">双语金句 (${state.quoteList.length})</button>
        <button class="chip ${state.quoteMode === "entries" ? "active" : ""}" data-quote-mode="entries">深度长文 (${state.quoteEntries.length})</button>
      </div>
    </div>
    <div class="filter-bar">
      <button class="chip ${state.quoteThinker === "all" ? "active" : ""}" data-quote-thinker="all">全部人物</button>
      ${thinkers
        .map(
          (t) =>
            `<button class="chip ${state.quoteThinker === t.slug ? "active" : ""}" data-quote-thinker="${esc(t.slug)}">${esc(t.name)}</button>`
        )
        .join("")}
    </div>
    ${
      categories.length > 1
        ? `
      <div class="filter-bar">
        <button class="chip ${state.quoteCategory === "all" ? "active" : ""}" data-quote-cat="all">全部议题</button>
        ${categories
          .map(
            (cat) =>
              `<button class="chip ${state.quoteCategory === cat ? "active" : ""}" data-quote-cat="${esc(cat)}">${esc(cat)}</button>`
          )
          .join("")}
      </div>`
        : ""
    }
  `;

  const fallback = renderStateFallback("大佬语录");
  if (fallback) return header + fallback;

  if (state.quoteMode === "entries") {
    const filteredEntries = state.quoteEntries.filter((e) => {
      if (state.quoteThinker !== "all" && (e.thinkerSlug || e.thinker) !== state.quoteThinker) return false;
      if (state.quoteCategory !== "all" && e.category !== state.quoteCategory) return false;
      return true;
    });

    if (!filteredEntries.length) {
      return (
        header +
        `<div class="state-box"><h3 class="state-title">暂无匹配的深度观点</h3><p class="state-desc">使用 /yulu 沉淀后运行同步脚本即可更新。</p></div>`
      );
    }

    return `
      ${header}
      <div class="news-list">
        ${filteredEntries
          .map(
            (e) => `
            <article class="news-card" data-open-quote-entry="${esc(e.id)}">
              <div class="card-meta-row">
                <div class="meta-left">
                  <span class="badge badge-cyan">${esc(e.thinker)}</span>
                  <span class="badge badge-slate">${esc(e.category)}</span>
                  <span class="meta-time">${esc(e.thinkerRole)}</span>
                </div>
                <span class="meta-time">${esc(e.publishedAt)}</span>
              </div>
              <h3 class="news-title">${esc(e.title)}</h3>
              <p class="news-summary">${esc(e.summary)}</p>
              <div class="card-footer">
                <div class="tag-row">
                  ${(Array.isArray(e.topics) ? e.topics : [])
                    .map((tp) => `<span class="link-pill">#${esc(tp)}</span>`)
                    .join("")}
                </div>
                <span class="meta-time" style="color:var(--accent)">${e.quoteCount || 0} 条精选金句 · 阅读全文 →</span>
              </div>
            </article>
          `
          )
          .join("")}
      </div>
    `;
  }

  const filteredQuotes = state.quoteList.filter((q) => {
    if (state.quoteThinker !== "all" && (q.thinkerSlug || q.thinker) !== state.quoteThinker) return false;
    if (state.quoteCategory !== "all" && q.category !== state.quoteCategory) return false;
    return true;
  });

  if (!filteredQuotes.length) {
    return (
      header +
      `<div class="state-box"><h3 class="state-title">暂无匹配的大佬语录</h3><p class="state-desc">可切换人物或议题筛选，或通过 /yulu 同步新语录。</p></div>`
    );
  }

  return `
    ${header}
    <div class="quote-grid">
      ${filteredQuotes
        .map((q) => {
          const copyPayload = `${q.zh}${q.en ? `\n${q.en}` : ""}\n—— ${q.thinker}（${q.thinkerRole}）`;
          return `
            <article class="quote-card" data-open-quote-entry="${esc(q.entryId)}">
              <div class="card-meta-row">
                <div class="meta-left">
                  <span class="badge badge-cyan">${esc(q.thinker)}</span>
                  <span class="badge badge-slate">${esc(q.category)}</span>
                </div>
                <span class="meta-time">${esc(q.date)}</span>
              </div>
              <blockquote class="quote-zh">${esc(q.zh)}</blockquote>
              ${q.en ? `<p class="quote-en">${esc(q.en)}</p>` : ""}
              <div class="quote-context">${esc(q.thinkerRole)}${q.context ? ` · ${esc(q.context)}` : ""}</div>
              <div class="card-footer">
                <span class="meta-time" style="color:var(--accent)">查看完整解读 →</span>
                <button class="mini-btn" data-copy-quote="${esc(copyPayload)}">复制双语</button>
              </div>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderSkillsChannel() {
  const header = `
    <div class="section-head">
      <div class="section-title-group">
        <h2 class="section-title">Skill 能力中心</h2>
        ${renderInfoTrigger("skills-info", "Skill 数据口径", "兼容本地 content-vault 资产结构，集中管理已落地 Skill、安全 Hook、自动化脚本与待评估候选提案。")}
      </div>
    </div>
    <div class="filter-bar">
      <button class="chip ${state.skillKind === "all" ? "active" : ""}" data-skill-kind="all">全部资产 (${state.skillList.length})</button>
      ${Object.entries(SKILL_KIND_META)
        .map(([key, meta]) => {
          const count = state.skillList.filter((s) => s.kind === key).length;
          return `<button class="chip ${state.skillKind === key ? "active" : ""}" data-skill-kind="${esc(key)}">${esc(meta.label)} (${count})</button>`;
        })
        .join("")}
    </div>
  `;

  const fallback = renderStateFallback("Skill 资产");
  if (fallback) return header + fallback;

  const filtered = state.skillList.filter((s) => state.skillKind === "all" || s.kind === state.skillKind);

  if (filtered.length === 0) {
    return (
      header +
      `
      <div class="state-box">
        <h3 class="state-title">暂无匹配的 Skill 资产</h3>
        <p class="state-desc">可切换资产类型标签或同步 content-vault。</p>
      </div>
    `
    );
  }

  return `
    ${header}
    <div class="skill-grid">
      ${filtered
        .map((s) => {
          const km = SKILL_KIND_META[s.kind] || { label: s.kind, tone: "slate" };
          return `
            <article class="skill-card" data-open-skill="${esc(s.slug)}">
              <div class="card-meta-row">
                <div class="meta-left">
                  <span class="badge badge-${esc(km.tone)}">${esc(km.label)}</span>
                  <span class="badge badge-slate">${esc(s.category)}</span>
                </div>
                <span class="meta-time">${esc(s.addedWeek)}</span>
              </div>
              <h3 class="news-title"><span class="mono" style="color:var(--accent)">${esc(s.name)}</span> · ${esc(s.title)}</h3>
              <p class="news-summary">${esc(s.summary)}</p>
              <div class="card-footer">
                <span class="code-inline" title="${esc(s.trigger)}">${esc(s.trigger)}</span>
                <button class="mini-btn" data-copy-prompt="${esc(s.installPrompt)}">复制指令</button>
              </div>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}

function openDrawer(title, html) {
  document.getElementById("drawerTitle").textContent = title;
  document.getElementById("drawerBody").innerHTML = html;
  document.getElementById("detailOverlay").classList.remove("hidden");
}

function closeDrawer() {
  document.getElementById("detailOverlay").classList.add("hidden");
}

function openNewsDetail(id) {
  const item = state.newsList.find((n) => n.id === id);
  if (!item) return;
  const cat = CATEGORY_META[item.category] || { label: item.category, tone: "slate" };
  const isSaved = state.savedIds.has(item.id);
  const keyPoints = Array.isArray(item.keyPoints) ? item.keyPoints : [];
  openDrawer(
    "情报详情",
    `
      <div class="card-meta-row">
        <div class="meta-left">
          <span class="badge badge-${esc(cat.tone)}">${esc(cat.label)}</span>
          <span class="meta-time">${esc(item.sourceName)}</span>
        </div>
        <span class="meta-time">${esc(item.publishedAt)}</span>
      </div>
      <h2 style="margin:0;font-size:20px;line-height:1.35;">${esc(item.title)}</h2>
      <div class="panel" style="padding:14px;">
        <div class="meta-time" style="margin-bottom:6px;">一句话结论</div>
        <div>${esc(item.summary)}</div>
      </div>
      <div>
        <h3 style="margin:0 0 10px;font-size:15px;">核心要点</h3>
        <ul class="detail-list">
          ${keyPoints.map((kp) => `<li>${esc(kp)}</li>`).join("")}
        </ul>
      </div>
      <div class="tag-row">
        ${(Array.isArray(item.companySlugs) ? item.companySlugs : [])
          .map((slug) => `<button class="link-pill" data-jump-company="${esc(slug)}">查看公司：${esc(companyNameBySlug(slug))}</button>`)
          .join("")}
        ${(Array.isArray(item.skillSlugs) ? item.skillSlugs : [])
          .map((slug) => `<button class="link-pill mono" data-jump-skill="${esc(slug)}">关联 Skill：${esc(skillNameBySlug(slug))}</button>`)
          .join("")}
      </div>
      <div class="dock-row" style="padding-top:12px;border-top:1px solid var(--border-subtle);">
        <button class="btn-secondary" data-toggle-save="${esc(item.id)}">${isSaved ? "★ 已收藏" : "☆ 收藏此情报"}</button>
        <a class="btn-primary" href="${safeHref(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">阅读原文 ↗</a>
      </div>
    `
  );
}

function openCompanyDetail(slug) {
  const c = state.companyList.find((item) => item.slug === slug);
  if (!c) return;
  const products = Array.isArray(c.products) ? c.products : [];
  const milestones = Array.isArray(c.milestones) ? c.milestones : [];
  const relatedNews = state.newsList.filter((n) =>
    (Array.isArray(n.companySlugs) ? n.companySlugs : []).includes(c.slug)
  );
  openDrawer(
    `${c.name} — 公司档案`,
    `
      <div class="card-meta-row">
        <div class="meta-left">
          <span class="badge badge-cyan mono">${esc(c.region)}</span>
          <span class="badge badge-slate mono">成立于 ${esc(c.foundedYear)}</span>
        </div>
        <a class="mini-btn" href="${safeHref(c.websiteUrl)}" target="_blank" rel="noopener noreferrer">官网 ↗</a>
      </div>
      <div>
        <h2 style="margin:0 0 6px;font-size:22px;">${esc(c.name)}</h2>
        <p class="news-summary">${esc(c.overview)}</p>
      </div>
      <div>
        <h3 style="margin:0 0 10px;font-size:15px;">核心产品矩阵</h3>
        <div class="news-list">
          ${
            products.length
              ? products
                  .map(
                    (p) => `
                    <div class="panel" style="padding:12px 14px;">
                      <div class="card-meta-row" style="margin-bottom:4px;">
                        <strong>${esc(p?.name || "")}</strong>
                        <span class="badge badge-slate">${esc(p?.category || "")} · ${esc(p?.status || "")}</span>
                      </div>
                      <div class="compact-sub">${esc(p?.summary || "")}</div>
                    </div>
                  `
                  )
                  .join("")
              : `<div class="compact-sub">暂无产品条目</div>`
          }
        </div>
      </div>
      <div>
        <h3 style="margin:0 0 12px;font-size:15px;">发展时间线</h3>
        <div class="timeline">
          ${
            milestones.length
              ? milestones
                  .map(
                    (m) => `
                    <div class="timeline-node ${m?.highlight ? "highlight" : ""}">
                      <div class="mono" style="font-size:12px;color:var(--accent);">${esc(m?.date || "")}</div>
                      <div style="font-weight:600;margin:2px 0;">${esc(m?.title || "")}</div>
                      <div class="compact-sub">${esc(m?.impact || "")}</div>
                    </div>
                  `
                  )
                  .join("")
              : `<div class="compact-sub">暂无里程碑记录</div>`
          }
        </div>
      </div>
      <div>
        <h3 style="margin:0 0 10px;font-size:15px;">关联最新情报 (${relatedNews.length})</h3>
        ${
          relatedNews.length
            ? relatedNews
                .map(
                  (n) => `
                  <div class="compact-item" data-open-news="${esc(n.id)}">
                    <div class="meta-time">${esc(n.publishedAt)}</div>
                    <div class="compact-title">${esc(n.title)}</div>
                  </div>
                `
                )
                .join("")
            : `<div class="compact-sub">暂无关联情报</div>`
        }
      </div>
    `
  );
}

function renderMarkdownSimple(md = "") {
  const lines = String(md || "").split("\n");
  const blocks = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("## ")) {
      blocks.push(`<h4>${esc(line.slice(3))}</h4>`);
    } else if (line.startsWith("> ")) {
      blocks.push(`<blockquote>${esc(line.slice(2).replace(/\*\*/g, ""))}</blockquote>`);
    } else {
      blocks.push(`<p>${esc(line.replace(/\*\*/g, ""))}</p>`);
    }
  }
  return `<div class="entry-prose">${blocks.join("")}</div>`;
}

function openQuoteEntryDetail(entryId) {
  const entry = state.quoteEntries.find((e) => e.id === entryId);
  if (!entry) return;
  openDrawer(
    `${entry.thinker} — 深度观点`,
    `
      <div class="card-meta-row">
        <div class="meta-left">
          <span class="badge badge-cyan">${esc(entry.thinker)}</span>
          <span class="badge badge-slate">${esc(entry.category)}</span>
        </div>
        <span class="meta-time">${esc(entry.publishedAt)}</span>
      </div>
      <div>
        <h2 style="margin:0 0 6px;font-size:20px;line-height:1.4;">${esc(entry.title)}</h2>
        <div class="meta-time">${esc(entry.thinkerRole)}</div>
      </div>
      <div class="tag-row">
        ${(Array.isArray(entry.topics) ? entry.topics : [])
          .map((tp) => `<span class="link-pill">#${esc(tp)}</span>`)
          .join("")}
      </div>
      ${renderMarkdownSimple(entry.content || entry.summary)}
      <div class="dock-row" style="padding-top:12px;border-top:1px solid var(--border-subtle);">
        <span class="meta-time">来源：Thinker Vault</span>
        <a class="btn-primary" href="${safeHref(entry.sourceUrl)}" target="_blank" rel="noopener noreferrer">查看原文 ↗</a>
      </div>
    `
  );
}

function openSkillDetail(slug) {
  const s = state.skillList.find((item) => item.slug === slug);
  if (!s) return;
  const km = SKILL_KIND_META[s.kind] || { label: s.kind, tone: "slate" };
  const steps = Array.isArray(s.workflowSteps) ? s.workflowSteps : [];
  openDrawer(
    `${s.name} — Skill 详情`,
    `
      <div class="card-meta-row">
        <div class="meta-left">
          <span class="badge badge-${esc(km.tone)}">${esc(km.label)}</span>
          <span class="badge badge-slate">${esc(s.category)}</span>
        </div>
        <span class="meta-time">${esc(s.addedWeek)}</span>
      </div>
      <div>
        <h2 style="margin:0 0 6px;font-size:20px;">${esc(s.title)}</h2>
        <p class="news-summary">${esc(s.summary)}</p>
      </div>
      <div class="panel" style="padding:14px;">
        <div class="card-meta-row" style="margin-bottom:8px;">
          <span class="meta-time">触发词 / 调用指令</span>
          <button class="btn-primary" style="height:28px;font-size:12px;" data-copy-prompt="${esc(s.installPrompt)}">一键复制</button>
        </div>
        <code class="mono" style="font-size:13px;word-break:break-all;">${esc(s.installPrompt)}</code>
      </div>
      <div>
        <h3 style="margin:0 0 10px;font-size:15px;">核心执行步骤</h3>
        ${
          steps.length
            ? `<ol class="detail-list">${steps.map((step) => `<li>${esc(step)}</li>`).join("")}</ol>`
            : `<div class="compact-sub">该条目为轻量指令/提案，可直接复制上方指令调用。</div>`
        }
      </div>
      <div class="meta-time">归属来源：${esc(s.sourceNote)}</div>
    `
  );
}

function renderSearchResults(query) {
  const q = query.trim().toLowerCase();
  const container = document.getElementById("searchResults");
  if (!q) {
    container.innerHTML = `<div class="compact-sub" style="padding:12px;">输入关键词即时检索新闻、AI 公司与 Skill 资产。</div>`;
    return;
  }

  const newsHits = state.newsList.filter(
    (n) => String(n.title || "").toLowerCase().includes(q) || String(n.summary || "").toLowerCase().includes(q)
  );
  const compHits = state.companyList.filter(
    (c) =>
      String(c.name || "").toLowerCase().includes(q) ||
      String(c.tagline || "").toLowerCase().includes(q) ||
      (Array.isArray(c.products) ? c.products : []).some((p) => String(p?.name || "").toLowerCase().includes(q))
  );
  const quoteHits = state.quoteList.filter(
    (item) =>
      String(item.thinker || "").toLowerCase().includes(q) ||
      String(item.zh || "").toLowerCase().includes(q) ||
      String(item.en || "").toLowerCase().includes(q) ||
      String(item.entryTitle || "").toLowerCase().includes(q)
  );
  const skillHits = state.skillList.filter(
    (s) =>
      String(s.name || "").toLowerCase().includes(q) ||
      String(s.title || "").toLowerCase().includes(q) ||
      String(s.summary || "").toLowerCase().includes(q)
  );

  if (!newsHits.length && !compHits.length && !quoteHits.length && !skillHits.length) {
    container.innerHTML = `<div class="compact-sub" style="padding:16px;text-align:center;">未找到与“${esc(query)}”匹配的内容</div>`;
    return;
  }

  container.innerHTML = [
    ...newsHits.map(
      (n) => `
      <div class="news-card" style="padding:12px;" data-search-news="${esc(n.id)}">
        <div class="card-meta-row"><span class="badge badge-cyan">新闻</span><span class="meta-time">${esc(n.publishedAt)}</span></div>
        <div style="font-weight:600;">${esc(n.title)}</div>
      </div>`
    ),
    ...compHits.map(
      (c) => `
      <div class="news-card" style="padding:12px;" data-search-company="${esc(c.slug)}">
        <div class="card-meta-row"><span class="badge badge-emerald">AI 公司</span><span class="meta-time">${esc(c.region)}</span></div>
        <div style="font-weight:600;">${esc(c.name)} — ${esc(c.tagline)}</div>
      </div>`
    ),
    ...quoteHits.map(
      (item) => `
      <div class="news-card" style="padding:12px;" data-search-quote="${esc(item.entryId)}">
        <div class="card-meta-row"><span class="badge badge-cyan">大佬语录 · ${esc(item.thinker)}</span><span class="meta-time">${esc(item.date)}</span></div>
        <div style="font-weight:600;">“${esc(item.zh)}”</div>
      </div>`
    ),
    ...skillHits.map(
      (s) => `
      <div class="news-card" style="padding:12px;" data-search-skill="${esc(s.slug)}">
        <div class="card-meta-row"><span class="badge badge-amber">Skill</span><span class="meta-time">${esc(s.category)}</span></div>
        <div style="font-weight:600;" class="mono">${esc(s.name)} · ${esc(s.title)}</div>
      </div>`
    ),
  ].join("");
}

function syncChrome() {
  document.documentElement.setAttribute("data-theme", state.theme);
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === state.tab);
  });
  document.getElementById("openPublishBtn").classList.toggle("hidden", state.auth !== "admin");
  const liveLabel = document.getElementById("liveModeLabel");
  if (liveLabel) {
    const labelMap = {
      firestore: "FIRESTORE",
      connecting: "CONNECTING",
      error: "OFFLINE ERR",
      local: "LOCAL",
    };
    liveLabel.textContent = labelMap[state.dataMode] || "LOCAL";
  }

  document.querySelectorAll(".dock-pills").forEach((group) => {
    const key = group.dataset.control;
    const lockedAuth = key === "auth" && state.dataMode !== "local";
    group.querySelectorAll(".dock-pill").forEach((pill) => {
      pill.classList.toggle("active", pill.dataset.val === state[key]);
      pill.disabled = lockedAuth;
      pill.style.opacity = lockedAuth ? "0.45" : "";
      pill.style.cursor = lockedAuth ? "not-allowed" : "";
    });
  });
}

function render() {
  syncChrome();
  const root = document.getElementById("appRoot");
  if (state.tab === "overview") root.innerHTML = renderOverview();
  else if (state.tab === "news") root.innerHTML = renderNewsChannel();
  else if (state.tab === "companies") root.innerHTML = renderCompaniesChannel();
  else if (state.tab === "quotes") root.innerHTML = renderQuotesChannel();
  else if (state.tab === "skills") root.innerHTML = renderSkillsChannel();
}

// 事件委托
document.addEventListener("click", (e) => {
  const target = e.target;

  const infoBtn = target.closest("[data-info-key]");
  if (infoBtn) {
    e.stopPropagation();
    const key = infoBtn.dataset.infoKey;
    state.openInfoKey = state.openInfoKey === key ? null : key;
    render();
    return;
  }

  if (state.openInfoKey && !target.closest(".info-popover")) {
    state.openInfoKey = null;
    render();
  }

  const navBtn = target.closest("[data-tab], [data-nav]");
  if (navBtn) {
    state.tab = navBtn.dataset.tab || navBtn.dataset.nav;
    window.scrollTo({ top: 0, behavior: "smooth" });
    render();
    return;
  }

  const newsCat = target.closest("[data-news-cat]");
  if (newsCat) {
    state.newsCategory = newsCat.dataset.newsCat;
    render();
    return;
  }

  const newsComp = target.closest("[data-news-comp]");
  if (newsComp) {
    state.newsCompany = newsComp.dataset.newsComp;
    render();
    return;
  }

  const compRegion = target.closest("[data-comp-region]");
  if (compRegion) {
    state.companyRegion = compRegion.dataset.compRegion;
    render();
    return;
  }

  const quoteModeBtn = target.closest("[data-quote-mode]");
  if (quoteModeBtn) {
    state.quoteMode = quoteModeBtn.dataset.quoteMode;
    render();
    return;
  }

  const quoteThinkerBtn = target.closest("[data-quote-thinker]");
  if (quoteThinkerBtn) {
    state.quoteThinker = quoteThinkerBtn.dataset.quoteThinker;
    render();
    return;
  }

  const quoteCatBtn = target.closest("[data-quote-cat]");
  if (quoteCatBtn) {
    state.quoteCategory = quoteCatBtn.dataset.quoteCat;
    render();
    return;
  }

  const copyQuoteBtn = target.closest("[data-copy-quote]");
  if (copyQuoteBtn) {
    e.stopPropagation();
    copyText(copyQuoteBtn.dataset.copyQuote, "双语金句");
    return;
  }

  const openQuoteEntry = target.closest("[data-open-quote-entry]");
  if (openQuoteEntry) {
    openQuoteEntryDetail(openQuoteEntry.dataset.openQuoteEntry);
    return;
  }

  const searchQuote = target.closest("[data-search-quote]");
  if (searchQuote) {
    document.getElementById("searchOverlay").classList.add("hidden");
    openQuoteEntryDetail(searchQuote.dataset.searchQuote);
    return;
  }

  const skillKind = target.closest("[data-skill-kind]");
  if (skillKind) {
    state.skillKind = skillKind.dataset.skillKind;
    render();
    return;
  }

  const saveBtn = target.closest("[data-toggle-save]");
  if (saveBtn) {
    e.stopPropagation();
    const id = saveBtn.dataset.toggleSave;
    if (state.savedIds.has(id)) {
      state.savedIds.delete(id);
      showToast("已取消收藏");
    } else {
      state.savedIds.add(id);
      showToast("已加入本地收藏");
    }
    persistSavedIds();
    render();
    if (!document.getElementById("detailOverlay").classList.contains("hidden")) {
      openNewsDetail(id);
    }
    return;
  }

  const featBtn = target.closest("[data-toggle-featured]");
  if (featBtn) {
    e.stopPropagation();
    const id = featBtn.dataset.toggleFeatured;
    const item = state.newsList.find((n) => n.id === id);
    if (!item) return;

    if (state.dataMode !== "firestore" && state.dataMode !== "local") {
      showToast("实时库尚未就绪或连接异常，已禁止修改置顶状态");
      return;
    }

    const prev = item.featured;
    item.featured = !prev;
    state.newsList = sortNews(state.newsList);
    render();

    if (state.dataMode === "firestore") {
      updateNewsFeaturedViaApi(id, item.featured)
        .then(() => showToast(item.featured ? "已同步置顶并重排" : "已取消置顶"))
        .catch((err) => {
          item.featured = prev;
          state.newsList = sortNews(state.newsList);
          render();
          showToast(`更新失败已回滚：${err?.message || "权限不足"}`);
        });
    } else {
      showToast(item.featured ? "已置顶并提前展示（本地模式）" : "已取消置顶（本地模式）");
    }
    return;
  }

  const copyBtn = target.closest("[data-copy-prompt]");
  if (copyBtn) {
    e.stopPropagation();
    copyText(copyBtn.dataset.copyPrompt, "调用指令");
    return;
  }

  const jumpComp = target.closest("[data-jump-company]");
  if (jumpComp) {
    e.stopPropagation();
    openCompanyDetail(jumpComp.dataset.jumpCompany);
    return;
  }

  const jumpSkill = target.closest("[data-jump-skill]");
  if (jumpSkill) {
    e.stopPropagation();
    openSkillDetail(jumpSkill.dataset.jumpSkill);
    return;
  }

  const openNews = target.closest("[data-open-news]");
  if (openNews) {
    openNewsDetail(openNews.dataset.openNews);
    return;
  }

  const openComp = target.closest("[data-open-company]");
  if (openComp) {
    openCompanyDetail(openComp.dataset.openCompany);
    return;
  }

  const openSk = target.closest("[data-open-skill]");
  if (openSk) {
    openSkillDetail(openSk.dataset.openSkill);
    return;
  }

  const searchNews = target.closest("[data-search-news]");
  if (searchNews) {
    document.getElementById("searchOverlay").classList.add("hidden");
    openNewsDetail(searchNews.dataset.searchNews);
    return;
  }

  const searchComp = target.closest("[data-search-company]");
  if (searchComp) {
    document.getElementById("searchOverlay").classList.add("hidden");
    openCompanyDetail(searchComp.dataset.searchCompany);
    return;
  }

  const searchSk = target.closest("[data-search-skill]");
  if (searchSk) {
    document.getElementById("searchOverlay").classList.add("hidden");
    openSkillDetail(searchSk.dataset.searchSkill);
    return;
  }

  const actionBtn = target.closest("[data-action]");
  if (actionBtn) {
    const act = actionBtn.dataset.action;
    if (act === "toggle-saved-filter") state.newsOnlySaved = !state.newsOnlySaved;
    if (act === "reset-news-filters") {
      state.newsCategory = "all";
      state.newsCompany = "all";
      state.newsOnlySaved = false;
    }
    if (act === "retry-state") {
      if (state.dataMode === "error" || state.dataMode === "connecting") {
        state.viewState = "loading";
        render();
        showToast("正在重新建立实时连接...");
        reconnectFirebaseRealtime();
        return;
      }
      state.viewState = "normal";
      showToast("已恢复正常视图");
    }
    if (act === "reset-all") {
      state.viewState = "normal";
      showToast("已恢复正常视图");
    }
    render();
    return;
  }

  const dockPill = target.closest(".dock-pill");
  if (dockPill) {
    const group = dockPill.closest(".dock-pills");
    const control = group.dataset.control;
    if (control === "auth" && state.dataMode !== "local") {
      showToast("实时模式下管理员身份由 Firebase Auth 鉴权决定，不可手动切换");
      return;
    }
    state[control] = dockPill.dataset.val;
    render();
  }
});

// 顶栏与弹窗交互
document.getElementById("brandHomeBtn").addEventListener("click", () => {
  state.tab = "overview";
  render();
});

document.getElementById("themeToggleBtn").addEventListener("click", () => {
  state.theme = state.theme === "dark" ? "light" : "dark";
  render();
});

document.getElementById("closeDrawerBtn").addEventListener("click", closeDrawer);
document.getElementById("detailOverlay").addEventListener("click", (e) => {
  if (e.target.id === "detailOverlay") closeDrawer();
});

const searchOverlay = document.getElementById("searchOverlay");
const searchInput = document.getElementById("globalSearchInput");

function openSearch() {
  searchOverlay.classList.remove("hidden");
  searchInput.value = "";
  renderSearchResults("");
  setTimeout(() => searchInput.focus(), 30);
}

document.getElementById("openSearchBtn").addEventListener("click", openSearch);
document.getElementById("closeSearchBtn").addEventListener("click", () => searchOverlay.classList.add("hidden"));
searchOverlay.addEventListener("click", (e) => {
  if (e.target.id === "searchOverlay") searchOverlay.classList.add("hidden");
});
searchInput.addEventListener("input", (e) => renderSearchResults(e.target.value));

// 键盘快捷键 ⌘K / ESC
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    openSearch();
  } else if (e.key === "Escape") {
    searchOverlay.classList.add("hidden");
    document.getElementById("publishOverlay").classList.add("hidden");
    closeDrawer();
  }
});

// 管理员发布表单（Firestore 模式下经受保护后端 API 写入，失败自动回滚）
const publishOverlay = document.getElementById("publishOverlay");
document.getElementById("openPublishBtn").addEventListener("click", () => publishOverlay.classList.remove("hidden"));
document.getElementById("closePublishBtn").addEventListener("click", () => publishOverlay.classList.add("hidden"));
document.getElementById("cancelPublishBtn").addEventListener("click", () => publishOverlay.classList.add("hidden"));
document.getElementById("publishForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (state.dataMode !== "firestore" && state.dataMode !== "local") {
    showToast("实时库尚未就绪或连接异常，已禁止发布写入");
    return;
  }
  const title = document.getElementById("pubTitle").value.trim();
  const summary = document.getElementById("pubSummary").value.trim();
  const category = document.getElementById("pubCategory").value;
  const company = document.getElementById("pubCompany").value;
  if (!title || !summary) return;
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  const draftDoc = {
    id: `news-${Date.now()}`,
    slug: `manual-${Date.now()}`,
    title,
    summary,
    keyPoints: [summary],
    category,
    companySlugs: [company],
    skillSlugs: [],
    sourceType: "official",
    sourceName: "Youdian 编辑部",
    sourceUrl: "https://example.com",
    featured: true,
    status: "published",
    publishedAt: stamp,
  };

  if (state.dataMode === "firestore") {
    state.newsList = sortNews([draftDoc, ...state.newsList]);
    render();
    try {
      await createNewsViaApi({
        slug: draftDoc.slug,
        title: draftDoc.title,
        summary: draftDoc.summary,
        keyPoints: draftDoc.keyPoints,
        category: draftDoc.category,
        companySlugs: draftDoc.companySlugs,
        skillSlugs: draftDoc.skillSlugs,
        sourceType: draftDoc.sourceType,
        sourceName: draftDoc.sourceName,
        sourceUrl: draftDoc.sourceUrl,
        featured: draftDoc.featured,
      });
      e.target.reset();
      publishOverlay.classList.add("hidden");
      showToast("已通过后端 API 写入并实时同步");
    } catch (err) {
      state.newsList = state.newsList.filter((n) => n.id !== draftDoc.id);
      render();
      showToast(`发布失败已回滚，表单内容已保留：${err?.message || "需要管理员权限"}`);
    }
  } else {
    state.newsList = sortNews([draftDoc, ...state.newsList]);
    e.target.reset();
    publishOverlay.classList.add("hidden");
    render();
    showToast("新情报已实时发布（本地模式）");
  }
});

// 状态控制台展开/收起
const dockExpandBtn = document.getElementById("dockExpandBtn");
const dockPanel = document.getElementById("dockPanel");
dockExpandBtn.addEventListener("click", () => {
  dockExpandBtn.classList.add("hidden");
  dockPanel.classList.remove("hidden");
});
document.getElementById("dockCollapseBtn").addEventListener("click", () => {
  dockPanel.classList.add("hidden");
  dockExpandBtn.classList.remove("hidden");
});

async function bootstrap() {
  render();

  // 1. 合并本机 content-vault Skill 快照与 thinker-vault 大佬语录快照（若存在）
  const [synced, syncedQuotes] = await Promise.all([fetchSyncedSkills(), fetchSyncedQuotes()]);
  if (synced?.skills?.length) {
    const bySlug = new Map(state.skillList.map((item) => [item.slug, item]));
    for (const s of synced.skills) {
      const existing = bySlug.get(s.slug);
      bySlug.set(
        s.slug,
        existing
          ? {
              ...existing,
              ...s,
              workflowSteps: s.workflowSteps?.length ? s.workflowSteps : existing.workflowSteps,
            }
          : s
      );
    }
    state.skillList = [...bySlug.values()];
    state.syncedVaultCount = synced.skills.length;
  }
  if (syncedQuotes) {
    if (Array.isArray(syncedQuotes.quotes)) state.quoteList = syncedQuotes.quotes;
    if (Array.isArray(syncedQuotes.entries)) state.quoteEntries = syncedQuotes.entries;
    if (Array.isArray(syncedQuotes.thinkers)) state.thinkerList = syncedQuotes.thinkers;
  }
  render();

  // 2. 初始化 Firestore 实时订阅（若已配置 .env.local）；仅在全部集合收到首个有效快照后切换为 firestore 模式
  await initFirebaseRealtime({
    onNews: (items) => {
      state.newsList = sortNews(items);
      render();
    },
    onCompanies: (items) => {
      state.companyList = items;
      render();
    },
    onSkills: (items) => {
      state.skillList = items;
      render();
    },
    onAuthChange: ({ isAdmin, email }) => {
      state.auth = isAdmin ? "admin" : "guest";
      state.authEmail = email || "";
      render();
    },
    onStatusChange: (status) => {
      state.dataMode = status;
      if (status === "error") {
        state.viewState = "error";
      } else if (status === "firestore" || status === "local") {
        if (state.viewState === "error" || state.viewState === "loading") {
          state.viewState = "normal";
        }
      }
      render();
    },
    onError: (_channel, err) => {
      console.error("[youyou-news] Firestore 订阅异常:", err);
      showToast("实时库连接异常，请点击重新加载或检查配置与规则");
    },
  });
}

window.youyouAdminLogin = async () => {
  try {
    const info = await signInAdminWithGoogle();
    showToast(`管理员已登录：${info.email}`);
  } catch (err) {
    showToast(err?.message || "管理员登录失败");
  }
};
window.youyouAdminLogout = async () => {
  await signOutAdmin();
  showToast("已退出管理员登录");
};

bootstrap();
