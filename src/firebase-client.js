// Firestore 实时订阅层 + Firebase Auth 管理员鉴权（所有敏感写操作收口至后端 API，未配置 .env.local 时自动降级到本地模式）

const FIREBASE_SDK_VERSION = "11.1.0";

let appInstance = null;
let dbInstance = null;
let authInstance = null;
let firestoreMod = null;
let authMod = null;
let lastCallbacks = null;
let lastConfigSignature = "";
let isFirestoreActive = false;
let connectTimer = null;
const activeUnsubscribes = new Set();

function registerUnsubscribe(fn) {
  if (typeof fn === "function") {
    activeUnsubscribes.add(fn);
  }
  return fn;
}

export function cleanupRealtimeSubscriptions() {
  if (connectTimer !== null) {
    clearTimeout(connectTimer);
    connectTimer = null;
  }
  for (const unsub of activeUnsubscribes) {
    try {
      unsub();
    } catch {
      // 忽略单条清理异常，确保全部订阅释放
    }
  }
  activeUnsubscribes.clear();
}

function attachSubscriptions(callbacks) {
  if (!dbInstance || !firestoreMod || !authInstance || !authMod || !callbacks) return;
  const { onNews, onCompanies, onSkills, onAuthChange, onStatusChange, onError } = callbacks;
  cleanupRealtimeSubscriptions();

  const channelReady = { news: false, companies: false, skills: false };
  let hasChannelError = false;

  const markReady = (channel) => {
    channelReady[channel] = true;
    if (!hasChannelError && channelReady.news && channelReady.companies && channelReady.skills) {
      if (connectTimer !== null) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
      onStatusChange?.("firestore");
    }
  };

  const handleChannelError = (channel, err) => {
    if (connectTimer !== null) {
      clearTimeout(connectTimer);
      connectTimer = null;
    }
    hasChannelError = true;
    onStatusChange?.("error");
    onError?.(channel, err);
  };

  onStatusChange?.("connecting");
  connectTimer = setTimeout(() => {
    if (!hasChannelError && !(channelReady.news && channelReady.companies && channelReady.skills)) {
      handleChannelError("timeout", new Error("Firestore 实时连接超时（10s），请检查网络或索引部署"));
    }
  }, 10000);

  // 1. 订阅已发布新闻（置顶优先，其次按发布时间倒序；仅在服务端确认快照后标记实时就绪）
  const newsQuery = firestoreMod.query(
    firestoreMod.collection(dbInstance, "news"),
    firestoreMod.where("status", "==", "published"),
    firestoreMod.orderBy("featured", "desc"),
    firestoreMod.orderBy("publishedAt", "desc"),
    firestoreMod.limit(30)
  );
  const unsubNews = firestoreMod.onSnapshot(
    newsQuery,
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata?.fromCache && !channelReady.news) {
        return;
      }
      const items = snap.docs.map((doc) => normalizeNewsDoc(doc.id, doc.data()));
      onNews?.(items);
      if (!snap.metadata?.fromCache) {
        markReady("news");
      }
    },
    (err) => handleChannelError("news", err)
  );
  registerUnsubscribe(unsubNews);

  // 2. 订阅已发布 AI 公司图谱
  const compQuery = firestoreMod.query(
    firestoreMod.collection(dbInstance, "companies"),
    firestoreMod.where("status", "==", "published"),
    firestoreMod.orderBy("sortOrder", "asc")
  );
  const unsubCompanies = firestoreMod.onSnapshot(
    compQuery,
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata?.fromCache && !channelReady.companies) {
        return;
      }
      const items = snap.docs.map((doc) => normalizeCompanyDoc(doc.id, doc.data()));
      onCompanies?.(items);
      if (!snap.metadata?.fromCache) {
        markReady("companies");
      }
    },
    (err) => handleChannelError("companies", err)
  );
  registerUnsubscribe(unsubCompanies);

  // 3. 订阅已发布 Skill 资产
  const skillsQuery = firestoreMod.query(
    firestoreMod.collection(dbInstance, "skills"),
    firestoreMod.where("status", "==", "published"),
    firestoreMod.orderBy("addedWeek", "desc")
  );
  const unsubSkills = firestoreMod.onSnapshot(
    skillsQuery,
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata?.fromCache && !channelReady.skills) {
        return;
      }
      const items = snap.docs.map((doc) => normalizeSkillDoc(doc.id, doc.data()));
      onSkills?.(items);
      if (!snap.metadata?.fromCache) {
        markReady("skills");
      }
    },
    (err) => handleChannelError("skills", err)
  );
  registerUnsubscribe(unsubSkills);

  // 4. 监听管理员登录态与 ID Token 刷新（严格校验 Custom Claims admin === true）
  const unsubAuth = authMod.onIdTokenChanged(authInstance, async (user) => {
    if (!user) {
      onAuthChange?.({ signedIn: false, isAdmin: false, email: "" });
      return;
    }
    try {
      const tokenResult = await user.getIdTokenResult();
      onAuthChange?.({
        signedIn: true,
        isAdmin: tokenResult.claims?.admin === true,
        email: user.email || "",
      });
    } catch {
      onAuthChange?.({ signedIn: true, isAdmin: false, email: user.email || "" });
    }
  });
  registerUnsubscribe(unsubAuth);
}

// 页面离开时清理实时监听；从浏览器 BFCache 返回时自动恢复订阅
window.addEventListener("pagehide", cleanupRealtimeSubscriptions);
window.addEventListener("beforeunload", cleanupRealtimeSubscriptions);
window.addEventListener("pageshow", (event) => {
  if (event.persisted && isFirestoreActive && lastCallbacks && activeUnsubscribes.size === 0) {
    attachSubscriptions(lastCallbacks);
  }
});

function normalizeTimestamp(val) {
  if (!val) return "";
  if (typeof val === "string") return val;
  if (typeof val.toDate === "function") {
    const d = val.toDate();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(
      d.getHours()
    ).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  return String(val);
}

function normalizeNewsDoc(id, d = {}) {
  return {
    id: String(id || ""),
    slug: String(d.slug || id || ""),
    title: String(d.title || "未命名情报"),
    summary: String(d.summary || ""),
    keyPoints: Array.isArray(d.keyPoints) ? d.keyPoints.map(String) : [],
    category: String(d.category || "industry"),
    companySlugs: Array.isArray(d.companySlugs) ? d.companySlugs.map(String) : [],
    skillSlugs: Array.isArray(d.skillSlugs) ? d.skillSlugs.map(String) : [],
    sourceType: String(d.sourceType || "article"),
    sourceName: String(d.sourceName || ""),
    sourceUrl: String(d.sourceUrl || ""),
    featured: Boolean(d.featured),
    status: String(d.status || "published"),
    publishedAt: normalizeTimestamp(d.publishedAt),
  };
}

function normalizeCompanyDoc(id, d = {}) {
  return {
    id: String(id || ""),
    slug: String(d.slug || id || ""),
    name: String(d.name || "未命名公司"),
    tagline: String(d.tagline || ""),
    region: String(d.region || "US"),
    focusAreas: Array.isArray(d.focusAreas) ? d.focusAreas.map(String) : [],
    foundedYear: Number.isFinite(Number(d.foundedYear)) ? Number(d.foundedYear) : 2020,
    websiteUrl: String(d.websiteUrl || ""),
    overview: String(d.overview || ""),
    products: Array.isArray(d.products) ? d.products : [],
    milestones: Array.isArray(d.milestones) ? d.milestones : [],
    sortOrder: Number.isFinite(Number(d.sortOrder)) ? Number(d.sortOrder) : 100,
    status: String(d.status || "published"),
  };
}

function normalizeSkillDoc(id, d = {}) {
  return {
    id: String(id || ""),
    slug: String(d.slug || id || ""),
    name: String(d.name || d.slug || id || ""),
    title: String(d.title || ""),
    kind: String(d.kind || "skill"),
    category: String(d.category || "能力工作流"),
    trigger: String(d.trigger || ""),
    summary: String(d.summary || ""),
    workflowSteps: Array.isArray(d.workflowSteps) ? d.workflowSteps.map(String) : [],
    installPrompt: String(d.installPrompt || ""),
    sourceNote: String(d.sourceNote || ""),
    featured: Boolean(d.featured),
    status: String(d.status || "published"),
    addedWeek: String(d.addedWeek || ""),
  };
}

export async function fetchPublicConfig() {
  try {
    let resp = await fetch(`/api/public-config?t=${Date.now()}`, { cache: "no-store" });
    if (resp.status === 404) {
      // 纯静态托管环境（如 GitHub Pages）无 /api 端点时，回退读取同目录公开配置
      resp = await fetch(`./public-config.json?t=${Date.now()}`, { cache: "no-store" });
    }
    if (!resp.ok) {
      return { ok: false, error: `配置接口返回 HTTP ${resp.status}` };
    }
    const data = await resp.json();
    if (!data || typeof data.enabled !== "boolean") {
      return { ok: false, error: "配置接口返回格式非法" };
    }
    return { ok: true, enabled: data.enabled, config: data.config || {} };
  } catch (err) {
    return { ok: false, error: err?.message || "无法连接配置接口" };
  }
}

export async function fetchSyncedSkills() {
  try {
    let resp = await fetch(`/api/synced-skills?t=${Date.now()}`, { cache: "no-store" });
    if (resp.status === 404) {
      resp = await fetch(`./synced-skills.json?t=${Date.now()}`, { cache: "no-store" });
    }
    if (!resp.ok) return null;
    const data = await resp.json();
    return Array.isArray(data?.skills) ? data : null;
  } catch {
    return null;
  }
}

export async function fetchSyncedQuotes() {
  try {
    let resp = await fetch(`/api/synced-quotes?t=${Date.now()}`, { cache: "no-store" });
    if (resp.status === 404) {
      resp = await fetch(`./synced-quotes.json?t=${Date.now()}`, { cache: "no-store" });
    }
    if (!resp.ok) return null;
    const data = await resp.json();
    return Array.isArray(data?.quotes) ? data : null;
  } catch {
    return null;
  }
}

export async function initFirebaseRealtime(callbacks) {
  lastCallbacks = callbacks;
  const cfg = await fetchPublicConfig();
  if (!cfg.ok) {
    isFirestoreActive = false;
    callbacks?.onStatusChange?.("error");
    callbacks?.onError?.("config", new Error(cfg.error));
    return { mode: "error", unsubscribe: cleanupRealtimeSubscriptions };
  }
  if (!cfg.enabled || !cfg.config?.apiKey || !cfg.config?.projectId) {
    isFirestoreActive = false;
    callbacks?.onStatusChange?.("local");
    return { mode: "local", unsubscribe: cleanupRealtimeSubscriptions };
  }

  try {
    const [appSdk, fsSdk, authSdk] = await Promise.all([
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`),
    ]);

    firestoreMod = fsSdk;
    authMod = authSdk;
    const nextSig = JSON.stringify(cfg.config);
    if (appInstance && lastConfigSignature && lastConfigSignature !== nextSig) {
      cleanupRealtimeSubscriptions();
      await appSdk.deleteApp(appInstance).catch(() => {});
      appInstance = null;
    }
    appInstance = appSdk.getApps().length ? appSdk.getApps()[0] : appSdk.initializeApp(cfg.config);
    lastConfigSignature = nextSig;
    dbInstance = fsSdk.getFirestore(appInstance);
    authInstance = authSdk.getAuth(appInstance);
    isFirestoreActive = true;

    attachSubscriptions(callbacks);

    return { mode: "connecting", unsubscribe: cleanupRealtimeSubscriptions };
  } catch (err) {
    isFirestoreActive = false;
    callbacks?.onStatusChange?.("error");
    callbacks?.onError?.("init", err);
    return { mode: "error", unsubscribe: cleanupRealtimeSubscriptions };
  }
}

export async function reconnectFirebaseRealtime() {
  cleanupRealtimeSubscriptions();
  if (!lastCallbacks) {
    return { mode: "local", unsubscribe: cleanupRealtimeSubscriptions };
  }
  return initFirebaseRealtime(lastCallbacks);
}

export async function signInAdminWithGoogle() {
  if (!authInstance || !authMod) {
    throw new Error("当前为本地模式，尚未配置 Firebase 凭证");
  }
  const provider = new authMod.GoogleAuthProvider();
  const cred = await authMod.signInWithPopup(authInstance, provider);
  const tokenResult = await cred.user.getIdTokenResult(true);
  if (tokenResult.claims?.admin !== true) {
    await authMod.signOut(authInstance);
    throw new Error("当前账号未授予管理员权限（缺少 admin=true 声明）");
  }
  return { email: cred.user.email || "", isAdmin: true };
}

export async function signOutAdmin() {
  if (authInstance && authMod) {
    await authMod.signOut(authInstance);
  }
}

async function callAdminApi(endpoint, method, body) {
  if (!authInstance?.currentUser) {
    throw new Error("请先使用管理员账号登录");
  }
  const idToken = await authInstance.currentUser.getIdToken();
  const resp = await fetch(endpoint, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(body),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || `后端接口返回 HTTP ${resp.status}`);
  }
  return data;
}

// 所有管理员写入均收口至后端 API，前端不直接写 Firestore
export async function createNewsViaApi(payload) {
  return callAdminApi("/api/admin/news", "POST", payload);
}

export async function updateNewsFeaturedViaApi(id, featured) {
  return callAdminApi("/api/admin/news/featured", "PATCH", {
    id: String(id),
    featured: Boolean(featured),
  });
}
