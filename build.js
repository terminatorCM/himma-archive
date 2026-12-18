#!/usr/bin/env node
/**
 * أرشيف دروس المسجد — سكربت البناء الموحد (الموقع + تطبيق أندرويد APK)
 *
 * الاستخدام:
 *   node build.js --name="اسم المسجد"
 *   node build.js --target=web --name="اسم المسجد"
 *   node build.js --target=apk --name="اسم المسجد"
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT_DIR = __dirname;
const CONTENT_DIR = path.join(ROOT_DIR, "content");
const TEMPLATE_PATH = path.join(ROOT_DIR, "src", "template.html");
const CONFIG_PATH = path.join(ROOT_DIR, "site.config.json");
const CAPACITOR_CONFIG_PATH = path.join(ROOT_DIR, "capacitor.config.json");
const DIST_WEB = path.join(ROOT_DIR, "dist", "web");
const DIST_APK = path.join(ROOT_DIR, "dist", "apk");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      args[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
    } else {
      const k = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args[k] = next;
        i++;
      } else {
        args[k] = true;
      }
    }
  }
  return args;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function cleanTitle(rawName) {
  return (
    rawName
      .replace(/\.(txt|md|markdown)$/i, "")
      .replace(/^\d+[\s._-]+/, "")
      .replace(/_/g, " ")
      .replace(/\s+/g, " ")
      .trim() || rawName
  ).normalize("NFC");
}

function naturalArabicSort(a, b) {
  return a.localeCompare(b, "ar", { numeric: true, sensitivity: "base" });
}

function readRootIntroInDir(dirPath) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  let mdFile = null;
  let txtFile = null;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (/^root\.(md|markdown)$/i.test(entry.name)) mdFile = entry.name;
    else if (/^root\.txt$/i.test(entry.name)) txtFile = entry.name;
  }
  const chosen = mdFile || txtFile;
  if (!chosen) return { rootContent: null, rootFormat: null };
  const text = fs.readFileSync(path.join(dirPath, chosen), "utf8").trim();
  return {
    rootContent: text || null,
    rootFormat: /\.(md|markdown)$/i.test(chosen) ? "md" : "txt"
  };
}

function scanContentDirectory(contentDir, archiveTitle) {
  if (!fs.existsSync(contentDir)) {
    throw new Error("لم يتم العثور على مجلد المحتوى: " + contentDir);
  }

  const { rootContent, rootFormat } = readRootIntroInDir(contentDir);
  const topEntries = fs.readdirSync(contentDir, { withFileTypes: true });
  const topicDirs = topEntries
    .filter(e => e.isDirectory() && !e.name.startsWith("."))
    .map(e => e.name)
    .sort(naturalArabicSort);

  const topics = [];
  const usedTopicIds = new Set();

  for (const dirName of topicDirs) {
    const topicPath = path.join(contentDir, dirName);
    const topicTitle = cleanTitle(dirName);
    let topicId = topicTitle;
    let suffix = 2;
    while (usedTopicIds.has(topicId)) {
      topicId = `${topicTitle}_${suffix++}`;
    }
    usedTopicIds.add(topicId);

    const topicRoot = readRootIntroInDir(topicPath);
    const fileEntries = fs.readdirSync(topicPath, { withFileTypes: true });
    const lessonFiles = fileEntries
      .filter(
        e =>
          e.isFile() &&
          !e.name.startsWith(".") &&
          /\.(txt|md|markdown)$/i.test(e.name) &&
          !/^root\.(txt|md|markdown)$/i.test(e.name)
      )
      .map(e => e.name)
      .sort(naturalArabicSort);

    const lessons = [];
    const usedLessonIds = new Set();

    for (const fileName of lessonFiles) {
      const lessonTitle = cleanTitle(fileName);
      // Stable ID without leading numbers so adding/reordering lessons never wipes user progress
      let lessonId = `${topicTitle}/${lessonTitle}`;
      let lSuffix = 2;
      while (usedLessonIds.has(lessonId)) {
        lessonId = `${topicTitle}/${lessonTitle}_${lSuffix++}`;
      }
      usedLessonIds.add(lessonId);

      lessons.push({
        id: lessonId,
        title: lessonTitle,
        format: /\.(md|markdown)$/i.test(fileName) ? "md" : "txt",
        content: fs.readFileSync(path.join(topicPath, fileName), "utf8").trim()
      });
    }

    topics.push({
      id: topicId,
      title: topicTitle,
      rootFormat: topicRoot.rootFormat,
      rootContent: topicRoot.rootContent,
      lessons
    });
  }

  return {
    name: archiveTitle,
    rootFormat,
    rootContent,
    topics
  };
}

function getIconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="#047857"/>
  <path d="M36 92a10 10 0 0 1 10-10h46V30H46a10 10 0 0 0-10 10v52z" fill="none" stroke="#ffffff" stroke-width="7" stroke-linejoin="round"/>
  <path d="M36 92a10 10 0 0 0 10 10h46V82" fill="none" stroke="#a7f3d0" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;
}

function loadCustomLogo(logoRelPath) {
  if (!logoRelPath) return null;
  const fullPath = path.isAbsolute(logoRelPath)
    ? logoRelPath
    : path.join(ROOT_DIR, logoRelPath);
  if (!fs.existsSync(fullPath)) {
    console.warn("  ! لم يتم العثور على ملف الشعار:", logoRelPath);
    return null;
  }
  const ext = path.extname(fullPath).toLowerCase();
  const mimeMap = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml"
  };
  const mime = mimeMap[ext] || "image/png";
  const buffer = fs.readFileSync(fullPath);
  const fileName = "logo" + (ext || ".png");
  return {
    buffer,
    mime,
    fileName,
    dataUri: `data:${mime};base64,${buffer.toString("base64")}`
  };
}

function getBrandLogoHtml(customLogo, archiveTitle) {
  if (customLogo) {
    return `<div class="w-9 h-9 rounded-xl bg-white border border-stone-200 dark:border-slate-700 p-0.5 flex items-center justify-center shadow-sm shrink-0 overflow-hidden">
                    <img src="${customLogo.dataUri}" alt="${escapeHtml(archiveTitle)}" class="w-full h-full" style="object-fit: contain;" />
                </div>`;
  }
  return `<div class="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-700 to-teal-600 text-white flex items-center justify-center shadow-sm shrink-0">
                    <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"/>
                    </svg>
                </div>`;
}

function getCdnTailwindHead(includeManifest, iconHref = "icon.svg", iconType = "image/svg+xml") {
  const manifestLine = includeManifest ? `    <link rel="manifest" href="manifest.json" />\n` : "";
  return `    <link rel="icon" type="${iconType}" href="${iconHref}" />
${manifestLine}    <!-- Google Fonts: IBM Plex Sans Arabic & Cairo -->
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@600;700&family=IBM+Plex+Sans+Arabic:wght@300;400;500;600;700&display=swap" rel="stylesheet" />

    <!-- Tailwind CSS -->
    <script src="https://cdn.tailwindcss.com"></script>
    <script>
        tailwind.config = {
            darkMode: 'class',
            theme: {
                extend: {
                    fontFamily: {
                        sans: ['"IBM Plex Sans Arabic"', '"Cairo"', 'system-ui', 'sans-serif'],
                    }
                }
            }
        };
    </script>`;
}

function tryBuildOfflineTailwindCss(outCssPath) {
  const binName = process.platform === "win32" ? "tailwindcss.cmd" : "tailwindcss";
  const localBin = path.join(ROOT_DIR, "node_modules", ".bin", binName);
  if (!fs.existsSync(localBin)) return false;

  try {
    execFileSync(
      localBin,
      [
        "-i",
        path.join(ROOT_DIR, "src", "tailwind-input.css"),
        "-o",
        outCssPath,
        "-c",
        path.join(ROOT_DIR, "tailwind.config.js"),
        "--minify"
      ],
      { cwd: ROOT_DIR, stdio: "pipe", shell: process.platform === "win32" }
    );
    return fs.existsSync(outCssPath);
  } catch (err) {
    console.warn("  ! تعذر تجميع Tailwind محلياً، سيتم استخدام CDN كبديل:", err.message);
    return false;
  }
}

function getGoogleAuthHtml() {
  return `            <div id="googleAuthWrap" class="relative flex items-center">
                <button id="googleSignInBtn" type="button" title="تسجيل الدخول بحساب Google لمزامنة التقدم" class="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-stone-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-100 border border-stone-200 dark:border-slate-700 text-xs font-semibold shadow-sm transition">
                    <svg class="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                        <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.6 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
                        <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
                        <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
                        <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.2-4.1 5.6l6.2 5.2C41 35.4 44 30.1 44 24c0-1.3-.1-2.4-.4-3.5z"/>
                    </svg>
                    <span class="hidden md:inline">دخول Google</span>
                </button>

                <button id="googleProfileBtn" type="button" class="hidden items-center gap-1.5 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-stone-100 dark:hover:bg-slate-700 border border-stone-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-100 transition">
                    <img id="googleAvatarImg" class="w-6 h-6 rounded-full object-cover hidden" alt="" />
                    <span id="googleAvatarFallback" class="w-6 h-6 rounded-full bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300 flex items-center justify-center font-bold text-[11px]">م</span>
                    <span id="googleShortName" class="hidden md:inline max-w-[90px] truncate">حسابي</span>
                </button>

                <div id="googleMenu" class="hidden absolute top-full left-0 mt-2 w-60 rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-700 shadow-xl p-3 z-50 space-y-2.5 text-right">
                    <div>
                        <div id="googleUserName" class="text-xs font-bold text-slate-900 dark:text-white truncate"></div>
                        <div id="googleUserEmail" class="text-[11px] text-slate-500 dark:text-slate-400 truncate" dir="ltr"></div>
                    </div>
                    <div class="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-stone-50 dark:bg-slate-800 text-[11px] text-slate-600 dark:text-slate-300">
                        <span id="googleSyncDot" class="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
                        <span id="googleSyncText">تمت المزامنة السحابية</span>
                    </div>
                    <button id="googleSignOutBtn" type="button" class="w-full py-1.5 px-2 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 transition">
                        تسجيل الخروج
                    </button>
                </div>
            </div>`;
}

function getFirebaseAndPwaScripts() {
  return `
    <!-- ==================== GOOGLE ACCOUNT SYNC (WEB ONLY) ==================== -->
    <script type="module">
        const cfg = window.__APP_CONFIG__ || {};
        const fbCfg = cfg.firebase || {};
        const bridge = window.__MOSQUE_BRIDGE__;

        const signInBtn = document.getElementById('googleSignInBtn');
        const profileBtn = document.getElementById('googleProfileBtn');
        const avatarImg = document.getElementById('googleAvatarImg');
        const avatarFallback = document.getElementById('googleAvatarFallback');
        const shortNameEl = document.getElementById('googleShortName');
        const menuEl = document.getElementById('googleMenu');
        const userNameEl = document.getElementById('googleUserName');
        const userEmailEl = document.getElementById('googleUserEmail');
        const syncDotEl = document.getElementById('googleSyncDot');
        const syncTextEl = document.getElementById('googleSyncText');
        const signOutBtn = document.getElementById('googleSignOutBtn');

        function setSyncStatus(syncing, text) {
            if (!syncDotEl || !syncTextEl) return;
            syncDotEl.className = 'w-2 h-2 rounded-full shrink-0 ' + (syncing ? 'bg-amber-500' : 'bg-emerald-500');
            syncTextEl.textContent = text;
        }

        if (profileBtn && menuEl) {
            profileBtn.addEventListener('click', e => {
                e.stopPropagation();
                menuEl.classList.toggle('hidden');
            });
            document.addEventListener('click', e => {
                if (!menuEl.contains(e.target) && e.target !== profileBtn) {
                    menuEl.classList.add('hidden');
                }
            });
        }

        const isConfigured = Boolean(fbCfg.apiKey && fbCfg.projectId && fbCfg.authDomain);

        if (!isConfigured) {
            if (signInBtn) {
                signInBtn.addEventListener('click', () => {
                    bridge.showToast('لتفعيل دخول Google أضف بيانات Firebase في site.config.json وأعد البناء.', 'info');
                });
            }
        } else {
            try {
                const [
                    { initializeApp },
                    { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut, onAuthStateChanged },
                    { getFirestore, doc, getDoc, setDoc, onSnapshot }
                ] = await Promise.all([
                    import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js'),
                    import('https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js'),
                    import('https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js')
                ]);

                const app = initializeApp(fbCfg);
                const auth = getAuth(app);
                const db = getFirestore(app);
                const provider = new GoogleAuthProvider();
                provider.setCustomParameters({ prompt: 'select_account' });

                let currentUser = null;
                let unsubscribeDoc = null;

                function userDocRef(uid) {
                    return doc(db, 'users', uid, 'archives', cfg.archiveKey || 'mosque_main');
                }

                window.__mosqueCloudSync = {
                    async pushLessonStatus(lessonId, status, updatedAt) {
                        if (!currentUser) return;
                        setSyncStatus(true, 'جارٍ الحفظ...');
                        try {
                            await setDoc(userDocRef(currentUser.uid), {
                                statuses: { [lessonId]: { status, updatedAt } },
                                updatedAt
                            }, { merge: true });
                            setSyncStatus(false, 'تمت المزامنة السحابية');
                        } catch (err) {
                            console.error('Cloud save error:', err);
                            setSyncStatus(false, 'محفوظ محلياً');
                        }
                    }
                };

                getRedirectResult(auth).catch(() => {});

                onAuthStateChanged(auth, async user => {
                    if (unsubscribeDoc) { unsubscribeDoc(); unsubscribeDoc = null; }
                    currentUser = user;

                    if (!user) {
                        signInBtn.classList.remove('hidden');
                        signInBtn.classList.add('flex');
                        profileBtn.classList.add('hidden');
                        profileBtn.classList.remove('flex');
                        menuEl.classList.add('hidden');
                        return;
                    }

                    signInBtn.classList.add('hidden');
                    signInBtn.classList.remove('flex');
                    profileBtn.classList.remove('hidden');
                    profileBtn.classList.add('flex');

                    const name = user.displayName || 'مستخدم Google';
                    userNameEl.textContent = name;
                    userEmailEl.textContent = user.email || '';
                    shortNameEl.textContent = name.split(' ')[0];

                    if (user.photoURL) {
                        avatarImg.src = user.photoURL;
                        avatarImg.classList.remove('hidden');
                        avatarFallback.classList.add('hidden');
                    } else {
                        avatarImg.classList.add('hidden');
                        avatarFallback.classList.remove('hidden');
                        avatarFallback.textContent = name.charAt(0);
                    }

                    setSyncStatus(true, 'جارٍ المزامنة...');
                    const ref = userDocRef(user.uid);
                    try {
                        const snap = await getDoc(ref);
                        const cloudStatuses = snap.exists() ? (snap.data().statuses || {}) : {};
                        const res = bridge.mergeCloudProgress(cloudStatuses);
                        if (res.needsPushToCloud || !snap.exists()) {
                            await setDoc(ref, { statuses: res.merged, updatedAt: Date.now() }, { merge: true });
                        }
                        setSyncStatus(false, 'تمت المزامنة السحابية');
                    } catch (err) {
                        console.error('Sync error:', err);
                        setSyncStatus(false, 'محفوظ محلياً');
                    }

                    unsubscribeDoc = onSnapshot(ref, snap => {
                        if (!snap.exists() || snap.metadata.hasPendingWrites) return;
                        bridge.mergeCloudProgress(snap.data().statuses || {});
                        setSyncStatus(false, 'تمت المزامنة السحابية');
                    });
                });

                signInBtn.addEventListener('click', async () => {
                    try {
                        await signInWithPopup(auth, provider);
                        bridge.showToast('تم تسجيل الدخول ومزامنة التقدم بنجاح.', 'success');
                    } catch (err) {
                        if (err && (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment')) {
                            await signInWithRedirect(auth, provider);
                        } else if (err && err.code !== 'auth/popup-closed-by-user') {
                            console.error(err);
                            bridge.showToast('تعذر تسجيل الدخول بحساب Google.', 'error');
                        }
                    }
                });

                signOutBtn.addEventListener('click', async () => {
                    menuEl.classList.add('hidden');
                    await signOut(auth);
                    bridge.showToast('تم تسجيل الخروج مع حفظ التقدم محلياً.', 'info');
                });
            } catch (err) {
                console.error('Firebase init error:', err);
            }
        }
    </script>`;
}

function renderTemplate(template, replacements) {
  let out = template;
  for (const [token, value] of Object.entries(replacements)) {
    out = out.split(token).join(value);
  }
  return out;
}

function ensureCleanDir(dirPath) {
  fs.rmSync(dirPath, { recursive: true, force: true });
  fs.mkdirSync(dirPath, { recursive: true });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));

  const titlePrefix = (config.titlePrefix || "أرشيف دروس").trim();
  const mosqueName = (args.name !== undefined ? String(args.name) : String(config.mosqueName || "")).trim();
  const archiveTitle = mosqueName ? `${titlePrefix} ${mosqueName}` : "أرشيف دروس";
  const appId = (args["app-id"] || config.appId || "com.mosque.lessons.archive").trim();
  const archiveKey = (config.archiveKey || "mosque_main").trim();
  const target = (args.target || "all").toLowerCase();

  if (!["all", "web", "apk"].includes(target)) {
    throw new Error("قيمة --target يجب أن تكون web أو apk أو all");
  }

  const library = scanContentDirectory(CONTENT_DIR, archiveTitle);
  const template = fs.readFileSync(TEMPLATE_PATH, "utf8");
  const customLogo = loadCustomLogo(config.logo);
  const brandLogoHtml = getBrandLogoHtml(customLogo, archiveTitle);
  const iconHref = customLogo ? customLogo.fileName : "icon.svg";
  const iconType = customLogo ? customLogo.mime : "image/svg+xml";
  const totalLessons = library.topics.reduce((acc, t) => acc + t.lessons.length, 0);

  console.log(`\n✓ تم بناء الأرشيف: ${archiveTitle}`);
  console.log(`  - المواضيع: ${library.topics.length} | الدروس: ${totalLessons}`);

  if (target === "all" || target === "web") {
    ensureCleanDir(DIST_WEB);

    const webConfig = {
      target: "web",
      archiveTitle,
      archiveKey,
      firebase: config.firebase || {}
    };

    const webHtml = renderTemplate(template, {
      "{{ARCHIVE_TITLE}}": escapeHtml(archiveTitle),
      "{{BRAND_LOGO_HTML}}": brandLogoHtml,
      "{{HEAD_ASSETS}}": getCdnTailwindHead(true, iconHref, iconType),
      "{{GOOGLE_AUTH_HTML}}": getGoogleAuthHtml(),
      "{{BUILD_DATA_SCRIPTS}}":
        `    <script>window.__APP_CONFIG__ = ${safeJsonForScript(webConfig)};</script>\n` +
        `    <script>window.__BUILT_LIBRARY__ = ${safeJsonForScript(library)};</script>`,
      "{{EXTRA_SCRIPTS}}": getFirebaseAndPwaScripts()
    });

    const manifest = {
      name: archiveTitle,
      short_name: archiveTitle,
      lang: "ar",
      dir: "rtl",
      start_url: "./index.html",
      display: "standalone",
      background_color: "#f8f9f7",
      theme_color: "#047857",
      icons: [{ src: iconHref, sizes: "any", type: iconType, purpose: "any maskable" }]
    };

    fs.writeFileSync(path.join(DIST_WEB, "index.html"), webHtml, "utf8");
    fs.writeFileSync(path.join(DIST_WEB, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
    if (customLogo) {
      fs.writeFileSync(path.join(DIST_WEB, customLogo.fileName), customLogo.buffer);
    } else {
      fs.writeFileSync(path.join(DIST_WEB, "icon.svg"), getIconSvg(), "utf8");
    }
    console.log(`  - نسخة الموقع جاهزة في: dist/web/index.html`);
  }

  if (target === "all" || target === "apk") {
    ensureCleanDir(DIST_APK);

    const apkConfig = {
      target: "apk",
      archiveTitle,
      archiveKey,
      firebase: null
    };

    const compiledOfflineCss = tryBuildOfflineTailwindCss(path.join(DIST_APK, "tailwind.css"));
    const apkHead = compiledOfflineCss
      ? `    <link rel="icon" type="${iconType}" href="${iconHref}" />\n    <link rel="stylesheet" href="tailwind.css" />`
      : getCdnTailwindHead(false, iconHref, iconType);

    const apkHtml = renderTemplate(template, {
      "{{ARCHIVE_TITLE}}": escapeHtml(archiveTitle),
      "{{BRAND_LOGO_HTML}}": brandLogoHtml,
      "{{HEAD_ASSETS}}": apkHead,
      "{{GOOGLE_AUTH_HTML}}": "",
      "{{BUILD_DATA_SCRIPTS}}":
        `    <script>window.__APP_CONFIG__ = ${safeJsonForScript(apkConfig)};</script>\n` +
        `    <script>window.__BUILT_LIBRARY__ = ${safeJsonForScript(library)};</script>`,
      "{{EXTRA_SCRIPTS}}": ""
    });

    fs.writeFileSync(path.join(DIST_APK, "index.html"), apkHtml, "utf8");
    if (customLogo) {
      fs.writeFileSync(path.join(DIST_APK, customLogo.fileName), customLogo.buffer);
    } else {
      fs.writeFileSync(path.join(DIST_APK, "icon.svg"), getIconSvg(), "utf8");
    }

    const capConfig = {
      appId,
      appName: archiveTitle,
      webDir: "dist/apk",
      android: { allowMixedContent: false }
    };
    fs.writeFileSync(CAPACITOR_CONFIG_PATH, JSON.stringify(capConfig, null, 2) + "\n", "utf8");
    console.log(
      `  - نسخة تطبيق أندرويد جاهزة في: dist/apk/index.html` +
        (compiledOfflineCss ? " (مع Tailwind محلي بدون إنترنت)" : " (شغّل npm install لتجميع CSS للعمل بدون إنترنت)")
    );
  }

  console.log("");
}

main();
