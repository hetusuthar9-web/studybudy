/**
 * StudyBuddy Frontend JavaScript State & API Controller
 * 100% Native Web App — Zero Streamlit Quirks
 */

let currentTab = 'dashboard';
let activeSessionId = null;
let currentPageNumber = 6;
let totalPages = 55;
let autoSaveTimer = null;

// PDF.js & Tree State
if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}
let currentPdfDoc = null;
let currentPdfUrl = null;
let activeRenderTask = null;
let currentZoomScale = 1.0;
let isAutoFit = true;
let treeExpandedNodes = new Set();

// Timer State
let timerInterval = null;
let timerSecondsRemaining = 50 * 60;
let isTimerRunning = false;
let currentTimerModeMinutes = 50;

// Initialize on Load
document.addEventListener('DOMContentLoaded', () => {
  // Sync tab from URL hash if present
  const hash = window.location.hash.replace('#', '');
  if (hash && document.getElementById(`tab-${hash}`)) {
    switchTab(hash);
  } else {
    switchTab('dashboard');
  }

  // Always start in Reading Only Drive Mode on app open
  if (typeof openReadingOnlyMode === 'function') {
    openReadingOnlyMode();
  }

  // Load Data in background
  loadExamRadar();
  loadCourseTree();
  loadActiveWorkspace();
  loadTasks();
  loadFocusStats();
  updateAudioUI();
  if (typeof loadEyeCarePrefs === 'function') loadEyeCarePrefs();
  if (typeof setupPdfZoomInteractions === 'function') setupPdfZoomInteractions();
  if (typeof loadTelegramStatus === 'function') loadTelegramStatus();
  if (typeof startKeepAliveHeartbeat === 'function') startKeepAliveHeartbeat();
  renderFormulaLive();
  updateClock();
  setInterval(updateClock, 60000);
});

// ----------------------------------------------------------------------------
// Mobile Responsive Drawer & Navigation
// ----------------------------------------------------------------------------
function toggleMobileSidebar(force) {
  const sidebar = document.getElementById('main-sidebar');
  const backdrop = document.getElementById('mobile-sidebar-backdrop');
  if (!sidebar) return;
  const isClosed = sidebar.classList.contains('-translate-x-full');
  const shouldOpen = typeof force === 'boolean' ? force : isClosed;
  if (shouldOpen) {
    sidebar.classList.remove('-translate-x-full');
    if (backdrop) backdrop.classList.remove('hidden');
  } else {
    sidebar.classList.add('-translate-x-full');
    if (backdrop) backdrop.classList.add('hidden');
  }
}

// ----------------------------------------------------------------------------
// Tab Switching
// ----------------------------------------------------------------------------
function switchTab(tabId) {
  currentTab = tabId;
  window.location.hash = tabId;

  // Toggle pane visibility
  document.querySelectorAll('.tab-pane').forEach(el => el.classList.add('hidden'));
  const activePane = document.getElementById(`tab-${tabId}`);
  if (activePane) activePane.classList.remove('hidden');

  // Highlight sidebar item
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.remove('bg-indigo-600/15', 'text-white', 'border-l-2', 'border-indigo-500');
    btn.classList.add('text-zinc-350');
  });
  const activeBtn = document.getElementById(`nav-${tabId}`);
  if (activeBtn) {
    activeBtn.classList.add('bg-indigo-600/15', 'text-white', 'border-l-2', 'border-indigo-500');
  }

  // Close mobile sidebar on navigation & sync mobile bottom nav
  if (window.innerWidth < 768) {
    toggleMobileSidebar(false);
  }
  document.querySelectorAll('.mob-nav-btn').forEach(btn => {
    if (btn.id && btn.id.startsWith('mob-nav-')) {
      btn.classList.remove('text-indigo-400');
      btn.classList.add('text-zinc-400');
    }
  });
  const activeMobBtn = document.getElementById(`mob-nav-${tabId}`);
  if (activeMobBtn) {
    activeMobBtn.classList.remove('text-zinc-400');
    activeMobBtn.classList.add('text-indigo-400');
  }

  // Re-render icons if needed
  if (window.lucide) lucide.createIcons();

  if (tabId === 'workspace') {
    loadCourseTree();
    loadActiveWorkspace();
  }
}

// Mobile Workspace Tab Switcher (PDF Page / Notes & AI / Folders)
function switchMobileWsPane(paneName) {
  const cols = {
    pdf: document.getElementById('col-pdf-canvas'),
    notes: document.getElementById('col-solution-studio'),
    tree: document.getElementById('col-course-tree')
  };
  const btns = {
    pdf: document.getElementById('mob-ws-btn-pdf'),
    notes: document.getElementById('mob-ws-btn-notes'),
    tree: document.getElementById('mob-ws-btn-tree')
  };

  Object.keys(cols).forEach(k => {
    const el = cols[k];
    const btn = btns[k];
    if (el) {
      if (k === paneName) {
        el.classList.remove('hidden');
        el.classList.add('flex');
      } else {
        el.classList.add('hidden');
        el.classList.remove('flex');
      }
      // Keep desktop lg:flex intact
      if (!el.classList.contains('lg:flex')) el.classList.add('lg:flex');
    }
    if (btn) {
      if (k === paneName) {
        btn.classList.add('bg-indigo-600', 'text-white', 'font-bold', 'shadow-sm');
        btn.classList.remove('text-zinc-400', 'font-semibold');
      } else {
        btn.classList.remove('bg-indigo-600', 'text-white', 'font-bold', 'shadow-sm');
        btn.classList.add('text-zinc-400', 'font-semibold');
      }
    }
  });

  if (paneName === 'pdf' && isAutoFit && currentPdfUrl) {
    setTimeout(() => renderVisualPdfPage(currentPdfUrl, currentPageNumber), 50);
  }
  if (window.lucide) lucide.createIcons();
}

// ----------------------------------------------------------------------------
// Clock & IST Time
// ----------------------------------------------------------------------------
function updateClock() {
  const options = { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true, month: 'short', day: 'numeric' };
  const formatter = new Intl.DateTimeFormat('en-IN', options);
  const el = document.getElementById('ist-clock');
  if (el) el.textContent = 'IST ' + formatter.format(new Date());
}

// ----------------------------------------------------------------------------
// Top HUD & Exam Radar
// ----------------------------------------------------------------------------
async function loadExamRadar() {
  try {
    const res = await fetch('/api/exam/active');
    const data = await res.json();
    if (!data.exam) return;

    const exam = data.exam;
    document.getElementById('hud-subject').textContent = exam.subject;
    document.getElementById('hud-exam-title').textContent = exam.exam_title;
    document.getElementById('hud-exam-date').textContent = exam.exam_date;

    const daysLeft = data.days_left;
    const effectiveDays = data.effective_days;
    const holidaysCount = data.holidays ? data.holidays.length : 0;

    let pillText = `⏳ ${daysLeft} DAYS LEFT`;
    if (daysLeft === 0) pillText = "🔥 EXAM TODAY";
    else if (daysLeft < 3) pillText = `🚨 ${daysLeft} DAYS LEFT`;
    else if (daysLeft <= 7) pillText = `⚠️ ${daysLeft} DAYS LEFT`;

    document.getElementById('hud-days-pill').textContent = pillText;
    document.getElementById('hud-effective-days').textContent = `${effectiveDays}d focused study (${holidaysCount} offs)`;

    // Pre-populate target exam form
    document.getElementById('target-subject').value = exam.subject;
    document.getElementById('target-exam-title').value = exam.exam_title;
    document.getElementById('target-exam-date').value = exam.exam_date;
    document.getElementById('target-exam-time').value = exam.exam_time;
    document.getElementById('target-syllabus').value = exam.syllabus_topics || '';
  } catch (err) {
    console.error('Failed to load exam radar:', err);
  }
}

async function saveTargetExam() {
  const subject = document.getElementById('target-subject').value;
  const exam_title = document.getElementById('target-exam-title').value;
  const exam_date = document.getElementById('target-exam-date').value;
  const exam_time = document.getElementById('target-exam-time').value;
  const syllabus_topics = document.getElementById('target-syllabus').value;

  if (!subject || !exam_date) {
    alert('Please enter subject and date.');
    return;
  }

  const res = await fetch('/api/exam/set', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subject, exam_title, exam_date, exam_time, syllabus_topics })
  });
  if (res.ok) {
    alert('✅ Exam schedule saved! HUD bar updated.');
    loadExamRadar();
  }
}

async function toggleStrategyModal() {
  const modal = document.getElementById('modal-strategy');
  if (modal.classList.contains('hidden')) {
    modal.classList.remove('hidden');
    document.getElementById('strategy-content').textContent = 'Loading tactical 2-hour battle plan from Gemini...';
    try {
      const res = await fetch('/api/exam/strategy');
      const data = await res.json();
      document.getElementById('strategy-content').textContent = data.strategy;
    } catch (e) {
      document.getElementById('strategy-content').textContent = 'Could not load strategy: ' + e;
    }
  } else {
    modal.classList.add('hidden');
  }
}

// ----------------------------------------------------------------------------
// Persistent Assignment Workspace (1:1 Visual PDF Page & 3-Column Cockpit)
// ----------------------------------------------------------------------------
async function loadActiveWorkspace(pageOverride = null) {
  try {
    let url = '/api/workspace/active';
    if (pageOverride) url += `?page=${pageOverride}`;

    const res = await fetch(url);
    const data = await res.json();
    if (!data.session) return;

    activeSessionId = data.session.id;
    totalPages = data.session.total_pages || 1;
    currentPageNumber = data.page.page_number || 1;

    // Update Dashboard card
    const dashTitle = document.getElementById('dash-assign-title');
    if (dashTitle) dashTitle.textContent = data.session.title;
    const dashSubject = document.getElementById('dash-assign-subject');
    if (dashSubject) dashSubject.textContent = `${data.session.subject} • ${totalPages} Discrete Pages`;
    const pct = Math.round((currentPageNumber / totalPages) * 100);
    const dashPage = document.getElementById('dash-assign-page');
    if (dashPage) dashPage.textContent = `Page ${currentPageNumber} of ${totalPages} (${pct}%)`;
    const dashBar = document.getElementById('dash-assign-bar');
    if (dashBar) dashBar.style.width = `${pct}%`;
    const badgePage = document.getElementById('badge-page-indicator');
    if (badgePage) badgePage.textContent = `P${currentPageNumber}/${totalPages}`;

    // Update Workspace Tab Header
    const wsTitle = document.getElementById('ws-title');
    if (wsTitle) wsTitle.textContent = data.session.title;
    const wsSubPill = document.getElementById('ws-subject-pill');
    if (wsSubPill) wsSubPill.textContent = data.session.subject;
    const wsPageInd = document.getElementById('ws-page-indicator');
    if (wsPageInd) wsPageInd.textContent = `Page ${currentPageNumber} of ${totalPages} (${pct}% Complete)`;
    const wsTotalLabel = document.getElementById('ws-total-pages-label');
    if (wsTotalLabel) wsTotalLabel.textContent = `/ ${totalPages}`;
    
    const jumpInput = document.getElementById('input-jump-page');
    if (jumpInput) {
      jumpInput.value = currentPageNumber;
      jumpInput.max = totalPages;
    }

    const canvasTitle = document.getElementById('canvas-header-title');
    if (canvasTitle) canvasTitle.textContent = `${data.session.subject} — Page ${currentPageNumber}`;
    const canvasInfo = document.getElementById('canvas-page-info');
    if (canvasInfo) canvasInfo.textContent = `Page ${currentPageNumber} / ${totalPages}`;

    // Update Notes & Checkbox
    const notesEditor = document.getElementById('ws-notes-editor');
    if (notesEditor) notesEditor.value = data.page.student_notes || '';
    const isCompleted = document.getElementById('ws-is-completed');
    if (isCompleted) isCompleted.checked = Boolean(data.page.is_completed);

    const prevBtn = document.getElementById('btn-prev-page');
    if (prevBtn) prevBtn.disabled = (currentPageNumber <= 1);
    const nextBtn = document.getElementById('btn-next-page');
    if (nextBtn) nextBtn.disabled = (currentPageNumber >= totalPages);

    const saveStatus = document.getElementById('ws-save-status');
    if (saveStatus) saveStatus.textContent = `🛡️ Auto-saved at ${data.page.updated_at.slice(11, 19)}`;

    // Sync Fullscreen Elements if Fullscreen Modal is Active
    if (isFullscreenPdf) {
      const fsPageInd = document.getElementById('fs-page-indicator');
      if (fsPageInd) fsPageInd.textContent = `Page ${currentPageNumber} of ${totalPages}`;
      const fsJump = document.getElementById('fs-jump-page');
      if (fsJump) {
        fsJump.value = currentPageNumber;
        fsJump.max = totalPages;
      }
      const fsTotal = document.getElementById('fs-total-pages-label');
      if (fsTotal) fsTotal.textContent = `/ ${totalPages}`;
      const fsNotes = document.getElementById('fs-notes-editor');
      if (fsNotes) fsNotes.value = data.page.student_notes || '';
      const fsComp = document.getElementById('fs-is-completed');
      if (fsComp) fsComp.checked = Boolean(data.page.is_completed);

      if (data.session.has_pdf) {
        renderFullscreenPdfPage();
      }
    }

    // RENDER 1:1 VISUAL PDF PAGE VIA CANVAS
    if (data.session.has_pdf && data.session.pdf_url) {
      renderVisualPdfPage(data.session.pdf_url, currentPageNumber);
    } else {
      // Fallback text view
      const canvas = document.getElementById('pdf-page-canvas');
      const fallbackView = document.getElementById('fallback-text-view');
      if (canvas) canvas.classList.add('hidden');
      if (fallbackView) {
        fallbackView.classList.remove('hidden');
        fallbackView.textContent = data.page.content;
      }
    }
  } catch (err) {
    console.error('Failed to load active workspace:', err);
  }
}

function startKeepAliveHeartbeat() {
  // Quiet client heartbeat every 8 minutes while tab is active so Render never sleeps mid-study
  setInterval(() => {
    if (!document.hidden) {
      fetch('/health').catch(() => {});
    }
  }, 8 * 60 * 1000);
}

// ----------------------------------------------------------------------------
// 1:1 Visual PDF Rendering Engine (Continuous Scroll + 1-Page Mode)
// ----------------------------------------------------------------------------
let isContinuousScroll = true;
let wsScrollObserver = null;
let fsScrollObserver = null;
let scrollSyncTimer = null;
let isProgrammaticScroll = false;

function toggleScrollMode() {
  isContinuousScroll = !isContinuousScroll;
  const wsLbl = document.getElementById('ws-label-scroll-mode');
  const fsLbl = document.getElementById('fs-label-scroll-mode');
  const wsBtn = document.getElementById('ws-btn-scroll-mode');
  const fsBtn = document.getElementById('fs-btn-scroll-mode');

  const label = isContinuousScroll ? 'Scroll' : '1-Page';
  if (wsLbl) wsLbl.textContent = label;
  if (fsLbl) fsLbl.textContent = label;

  [wsBtn, fsBtn].forEach(b => {
    if (!b) return;
    b.classList.toggle('bg-emerald-500/15', isContinuousScroll);
    b.classList.toggle('border-emerald-500/40', isContinuousScroll);
    b.classList.toggle('text-emerald-300', isContinuousScroll);
    b.classList.toggle('bg-zinc-900', !isContinuousScroll);
    b.classList.toggle('border-zinc-700', !isContinuousScroll);
    b.classList.toggle('text-zinc-300', !isContinuousScroll);
  });

  if (isFullscreenPdf) {
    renderFullscreenPdfPage();
  } else if (currentPdfUrl) {
    renderVisualPdfPage(currentPdfUrl, currentPageNumber);
  }
}

async function renderScrollPageSlot(slotEl, pageNum, scale, isFs) {
  const canvas = slotEl.querySelector('canvas');
  if (!canvas || !currentPdfDoc) return;
  if (slotEl.dataset.rendering === '1') return;

  const has4KEnhanced = Boolean(enhancedPagesCache[pageNum] && !showOriginalPages[pageNum]);
  const renderKey = `${scale.toFixed(3)}_${getPdfOutputScale()}_${has4KEnhanced ? '4k' : 'vec'}`;
  if (slotEl.dataset.renderedKey === renderKey) return;

  slotEl.dataset.rendering = '1';
  try {
    const page = await currentPdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale });
    const outputScale = getPdfOutputScale();
    const context = canvas.getContext('2d');

    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);
    canvas.style.width = Math.floor(viewport.width) + 'px';
    canvas.style.height = Math.floor(viewport.height) + 'px';

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';

    if (has4KEnhanced) {
      await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.imageSmoothingEnabled = true;
          context.imageSmoothingQuality = 'high';
          context.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve();
        };
        img.onerror = resolve;
        img.src = enhancedPagesCache[pageNum].image;
      });
    } else {
      const transform = [outputScale, 0, 0, outputScale, 0, 0];
      await page.render({ canvasContext: context, viewport, transform }).promise;
    }

    slotEl.dataset.renderedKey = renderKey;
  } catch (err) {
    if (!err || err.name !== 'RenderingCancelledException') {
      console.warn(`Scroll page ${pageNum} render:`, err);
    }
  } finally {
    delete slotEl.dataset.rendering;
  }
}

async function renderContinuousPdf(pdfUrl, isFs, targetPage) {
  const wrapper = document.getElementById(isFs ? 'fs-canvas-wrapper' : 'pdf-canvas-wrapper');
  const singleCanvas = document.getElementById(isFs ? 'fs-page-canvas' : 'pdf-page-canvas');
  const scrollContainer = document.getElementById(isFs ? 'fs-scroll-container' : 'pdf-scroll-container');
  const fallbackView = !isFs ? document.getElementById('fallback-text-view') : null;
  const spinner = document.getElementById(isFs ? 'fs-render-spinner' : 'pdf-render-spinner');

  if (!wrapper || !scrollContainer || !window.pdfjsLib) return;
  if (spinner) spinner.classList.remove('hidden');

  try {
    if (pdfUrl && (currentPdfUrl !== pdfUrl || !currentPdfDoc)) {
      currentPdfUrl = pdfUrl;
      const loadingTask = pdfjsLib.getDocument({
        url: pdfUrl,
        cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',
        cMapPacked: true,
      });
      currentPdfDoc = await loadingTask.promise;
    }
    if (!currentPdfDoc) return;

    // Hide single-page canvas, show scroll container
    if (singleCanvas) singleCanvas.classList.add('hidden');
    if (fallbackView) fallbackView.classList.add('hidden');
    scrollContainer.classList.remove('hidden');

    const numPages = currentPdfDoc.numPages || totalPages || 1;
    const firstPage = await currentPdfDoc.getPage(Math.min(targetPage || 1, numPages));
    const unscaledViewport = firstPage.getViewport({ scale: 1.0 });

    let scale = isFs ? fsZoomScale : currentZoomScale;
    if (isFs) {
      if (isFsAutoFit && wrapper.clientWidth > 0) {
        if (fsFitMode === 'page' && wrapper.clientHeight > 0) {
          const availW = Math.max(250, wrapper.clientWidth - 40);
          const availH = Math.max(250, wrapper.clientHeight - 40);
          fsZoomScale = Math.min(2.5, Math.max(0.3, Math.min(availW / unscaledViewport.width, availH / unscaledViewport.height)));
        } else {
          const availW = Math.max(260, wrapper.clientWidth - 40);
          fsZoomScale = Math.min(2.5, Math.max(0.4, availW / unscaledViewport.width));
        }
        scale = fsZoomScale;
        const zoomLabel = document.getElementById('fs-zoom-label');
        if (zoomLabel) zoomLabel.textContent = Math.round(scale * 100) + '%';
      }
    } else {
      if (isAutoFit && wrapper.clientWidth > 0) {
        const availW = Math.max(260, wrapper.clientWidth - 32);
        currentZoomScale = Math.min(2.0, Math.max(0.4, availW / unscaledViewport.width));
        scale = currentZoomScale;
        const zoomLabel = document.getElementById('ws-zoom-label');
        if (zoomLabel) zoomLabel.textContent = Math.round(scale * 100) + '%';
      }
    }

    const estViewport = firstPage.getViewport({ scale });
    const estWidth = Math.floor(estViewport.width);
    const estHeight = Math.floor(estViewport.height);
    const activeFilterMeta = EYE_PDF_FILTERS.find(f => f.id === eyeCareState.pdfFilter) || EYE_PDF_FILTERS[0];

    // Disconnect old observer
    if (isFs && fsScrollObserver) { fsScrollObserver.disconnect(); fsScrollObserver = null; }
    if (!isFs && wsScrollObserver) { wsScrollObserver.disconnect(); wsScrollObserver = null; }

    // Build / Reuse slots
    const existingSlots = scrollContainer.querySelectorAll('.pdf-page-slot');
    if (existingSlots.length !== numPages || scrollContainer.dataset.docUrl !== currentPdfUrl) {
      scrollContainer.innerHTML = '';
      scrollContainer.dataset.docUrl = currentPdfUrl;
      for (let p = 1; p <= numPages; p++) {
        const slot = document.createElement('div');
        slot.className = 'pdf-page-slot flex flex-col items-center gap-1.5';
        slot.dataset.page = String(p);

        const c = document.createElement('canvas');
        c.className = `pdf-scroll-canvas shadow-2xl rounded border border-zinc-800 block m-auto cursor-zoom-in ${activeFilterMeta.cssClass}`;
        c.style.width = `${estWidth}px`;
        c.style.height = `${estHeight}px`;
        c.title = `Page ${p} — Double click to zoom, Pinch/Ctrl+Scroll to zoom`;
        c.addEventListener('dblclick', (e) => {
          e.preventDefault();
          if (isFs) {
            if (fsZoomScale >= 1.4) resetFullscreenZoom();
            else { isFsAutoFit = false; fsFitMode = 'manual'; fsZoomScale = 1.6; const zl = document.getElementById('fs-zoom-label'); if (zl) zl.textContent = '160%'; renderFullscreenPdfPage(); }
          } else {
            if (currentZoomScale >= 1.4) resetZoom();
            else { isAutoFit = false; currentZoomScale = 1.6; const zl = document.getElementById('ws-zoom-label'); if (zl) zl.textContent = '160%'; renderVisualPdfPage(currentPdfUrl, currentPageNumber); }
          }
        });

        const tag = document.createElement('div');
        tag.className = 'text-[10px] font-mono text-zinc-500 px-2 py-0.5 rounded bg-zinc-900/80 border border-zinc-800/80';
        tag.textContent = `Page ${p} of ${numPages}`;

        slot.appendChild(c);
        slot.appendChild(tag);
        scrollContainer.appendChild(slot);
      }
    } else {
      // Update placeholder dimensions for zoomed slots
      existingSlots.forEach(slot => {
        const c = slot.querySelector('canvas');
        if (c) {
          c.style.width = `${estWidth}px`;
          c.style.height = `${estHeight}px`;
        }
        delete slot.dataset.renderedKey;
      });
    }

    // IntersectionObserver lazy-renders visible pages + nearby buffer
    const obs = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const pNum = parseInt(entry.target.dataset.page, 10);
          renderScrollPageSlot(entry.target, pNum, scale, isFs);
        }
      });
    }, { root: wrapper, rootMargin: '700px 0px', threshold: 0.01 });

    scrollContainer.querySelectorAll('.pdf-page-slot').forEach(slot => obs.observe(slot));
    if (isFs) fsScrollObserver = obs; else wsScrollObserver = obs;

    // Attach throttled scroll tracker to sync active page & notes smoothly while reading
    if (!wrapper.dataset.scrollTrackerBound) {
      wrapper.dataset.scrollTrackerBound = '1';
      wrapper.addEventListener('scroll', () => {
        if (!isContinuousScroll || isProgrammaticScroll) return;
        clearTimeout(scrollSyncTimer);
        scrollSyncTimer = setTimeout(() => {
          const wRect = wrapper.getBoundingClientRect();
          const midY = wRect.top + wRect.height * 0.38;
          let bestPage = currentPageNumber;
          let bestDist = Infinity;
          scrollContainer.querySelectorAll('.pdf-page-slot').forEach(slot => {
            const r = slot.getBoundingClientRect();
            const center = r.top + r.height / 2;
            const dist = Math.abs(center - midY);
            if (dist < bestDist) {
              bestDist = dist;
              bestPage = parseInt(slot.dataset.page, 10);
            }
          });
          if (bestPage && bestPage !== currentPageNumber) {
            syncScrolledPageState(bestPage);
          }
        }, 160);
      }, { passive: true });
    }

    // Jump to target page slot cleanly
    scrollToPageSlot(targetPage || currentPageNumber, isFs, false);
    const activeSlot = scrollContainer.querySelector(`.pdf-page-slot[data-page="${targetPage || currentPageNumber}"]`);
    if (activeSlot) await renderScrollPageSlot(activeSlot, targetPage || currentPageNumber, scale, isFs);

    if (typeof updateEnhancedBadges === 'function') {
      const pg = targetPage || currentPageNumber;
      updateEnhancedBadges(pg, Boolean(enhancedPagesCache[pg] && !showOriginalPages[pg]));
    }
  } catch (err) {
    console.error('Continuous PDF Render Error:', err);
  } finally {
    if (spinner) spinner.classList.add('hidden');
  }
}

function scrollToPageSlot(pageNum, isFs, smooth = true) {
  const wrapper = document.getElementById(isFs ? 'fs-canvas-wrapper' : 'pdf-canvas-wrapper');
  const scrollContainer = document.getElementById(isFs ? 'fs-scroll-container' : 'pdf-scroll-container');
  if (!wrapper || !scrollContainer) return;
  const slot = scrollContainer.querySelector(`.pdf-page-slot[data-page="${pageNum}"]`);
  if (!slot) return;
  isProgrammaticScroll = true;
  wrapper.scrollTo({ top: Math.max(0, slot.offsetTop - 8), left: 0, behavior: smooth ? 'smooth' : 'auto' });
  setTimeout(() => { isProgrammaticScroll = false; }, smooth ? 450 : 120);
}

async function syncScrolledPageState(newPage) {
  if (!activeSessionId || newPage === currentPageNumber) return;
  autoSaveNotesImmediately();
  currentPageNumber = newPage;

  // Update UI labels immediately
  const pct = Math.round((currentPageNumber / (totalPages || 1)) * 100);
  const wsPageInd = document.getElementById('ws-page-indicator');
  if (wsPageInd) wsPageInd.textContent = `Page ${currentPageNumber} of ${totalPages} (${pct}% Complete)`;
  const jumpInput = document.getElementById('input-jump-page');
  if (jumpInput) jumpInput.value = currentPageNumber;
  const canvasInfo = document.getElementById('canvas-page-info');
  if (canvasInfo) canvasInfo.textContent = `Page ${currentPageNumber} / ${totalPages}`;
  const badgePage = document.getElementById('badge-page-indicator');
  if (badgePage) badgePage.textContent = `P${currentPageNumber}/${totalPages}`;
  const fsPageInd = document.getElementById('fs-page-indicator');
  if (fsPageInd) fsPageInd.textContent = `Page ${currentPageNumber} of ${totalPages}`;
  const fsJump = document.getElementById('fs-jump-page');
  if (fsJump) fsJump.value = currentPageNumber;

  if (typeof updateEnhancedBadges === 'function') {
    updateEnhancedBadges(currentPageNumber, Boolean(enhancedPagesCache[currentPageNumber] && !showOriginalPages[currentPageNumber]));
  }

  // Fetch notes for the newly scrolled-to page without re-rendering PDF
  try {
    const res = await fetch(`/api/workspace/active?page=${currentPageNumber}`);
    const data = await res.json();
    if (data && data.page) {
      const notesEditor = document.getElementById('ws-notes-editor');
      if (notesEditor) notesEditor.value = data.page.student_notes || '';
      const isCompleted = document.getElementById('ws-is-completed');
      if (isCompleted) isCompleted.checked = Boolean(data.page.is_completed);
      const fsNotes = document.getElementById('fs-notes-editor');
      if (fsNotes) fsNotes.value = data.page.student_notes || '';
      const fsComp = document.getElementById('fs-is-completed');
      if (fsComp) fsComp.checked = Boolean(data.page.is_completed);
    }
  } catch (e) {}
}

async function renderVisualPdfPage(pdfUrl, pageNum) {
  if (isContinuousScroll) {
    return renderContinuousPdf(pdfUrl, false, pageNum);
  }
  const scrollContainer = document.getElementById('pdf-scroll-container');
  if (scrollContainer) scrollContainer.classList.add('hidden');
  const canvas = document.getElementById('pdf-page-canvas');
  const fallbackView = document.getElementById('fallback-text-view');
  const spinner = document.getElementById('pdf-render-spinner');

  if (!canvas || !window.pdfjsLib) return;

  // Cancel prior in-flight render task (prevents RenderingCancelledException & overlaps)
  if (activeRenderTask) {
    try {
      activeRenderTask.cancel();
    } catch (e) {}
    activeRenderTask = null;
  }

  if (spinner) spinner.classList.remove('hidden');

  try {
    if (currentPdfUrl !== pdfUrl || !currentPdfDoc) {
      currentPdfUrl = pdfUrl;
      const loadingTask = pdfjsLib.getDocument({
        url: pdfUrl,
        cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',
        cMapPacked: true,
      });
      currentPdfDoc = await loadingTask.promise;
    }

    const page = await currentPdfDoc.getPage(pageNum);
    const unscaledViewport = page.getViewport({ scale: 1.0 });

    const wrapper = document.getElementById('pdf-canvas-wrapper');
    // Calculate optimal fit scale so left & right margins are 100% visible
    if (isAutoFit && wrapper && wrapper.clientWidth > 0) {
      const availWidth = Math.max(280, wrapper.clientWidth - 36);
      currentZoomScale = Math.min(2.0, Math.max(0.4, availWidth / unscaledViewport.width));
      const zoomLabel = document.getElementById('ws-zoom-label');
      if (zoomLabel) zoomLabel.textContent = Math.round(currentZoomScale * 100) + '%';
    }

    const viewport = page.getViewport({ scale: currentZoomScale });

    // High-Clarity Super-Sampling (Eliminates text blur & pixelation)
    const outputScale = getPdfOutputScale();
    const context = canvas.getContext('2d');

    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);
    canvas.style.width = Math.floor(viewport.width) + 'px';
    canvas.style.height = Math.floor(viewport.height) + 'px';

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';

    // Check if this page has an active 4K AI Enhanced version
    const has4KEnhanced = Boolean(enhancedPagesCache[pageNum] && !showOriginalPages[pageNum]);
    if (typeof updateEnhancedBadges === 'function') updateEnhancedBadges(pageNum, has4KEnhanced);

    if (has4KEnhanced) {
      const img = new Image();
      img.onload = () => {
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(img, 0, 0, canvas.width, canvas.height);
      };
      img.src = enhancedPagesCache[pageNum].image;
      canvas.classList.remove('hidden');
      if (fallbackView) fallbackView.classList.add('hidden');
      if (spinner) spinner.classList.add('hidden');
      if (wrapper) wrapper.scrollLeft = 0;
      return;
    }

    const transform = [outputScale, 0, 0, outputScale, 0, 0];
    const renderContext = {
      canvasContext: context,
      viewport: viewport,
      transform: transform
    };

    activeRenderTask = page.render(renderContext);
    await activeRenderTask.promise;
    activeRenderTask = null;

    canvas.classList.remove('hidden');
    if (fallbackView) fallbackView.classList.add('hidden');

    // Ensure horizontal scroll always begins at 0 so left margin is never clipped
    if (wrapper) wrapper.scrollLeft = 0;
  } catch (err) {
    if (err && err.name === 'RenderingCancelledException') {
      return; // Safe discard during rapid page skipping
    }
    console.error('PDF Canvas Render Error:', err);
    if (canvas) canvas.classList.add('hidden');
    if (fallbackView) {
      fallbackView.classList.remove('hidden');
    }
  } finally {
    if (spinner) spinner.classList.add('hidden');
  }
}

// ----------------------------------------------------------------------------
// Zoom Controls
// ----------------------------------------------------------------------------
function changeZoom(delta) {
  isAutoFit = false;
  currentZoomScale = Math.max(0.4, Math.min(3.5, currentZoomScale + delta));
  const zoomLabel = document.getElementById('ws-zoom-label');
  if (zoomLabel) zoomLabel.textContent = Math.round(currentZoomScale * 100) + '%';
  if (currentPdfUrl) {
    renderVisualPdfPage(currentPdfUrl, currentPageNumber);
  }
}

function resetZoom() {
  isAutoFit = true;
  if (currentPdfUrl) {
    renderVisualPdfPage(currentPdfUrl, currentPageNumber);
  }
}

// ----------------------------------------------------------------------------
// Pinch-to-Zoom, Ctrl+Wheel & Double-Click Smart Zoom
// ----------------------------------------------------------------------------
function setupPdfZoomInteractions() {
  const wsWrapper = document.getElementById('pdf-canvas-wrapper');
  const fsWrapper = document.getElementById('fs-canvas-wrapper');
  const wsCanvas = document.getElementById('pdf-page-canvas');
  const fsCanvas = document.getElementById('fs-page-canvas');

  const handleWheelZoom = (e, isFs) => {
    if (e.ctrlKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      if (isFs) {
        changeFullscreenZoom(delta);
      } else {
        changeZoom(delta);
      }
    }
  };

  if (wsWrapper) {
    wsWrapper.addEventListener('wheel', (e) => handleWheelZoom(e, false), { passive: false });
  }
  if (fsWrapper) {
    fsWrapper.addEventListener('wheel', (e) => handleWheelZoom(e, true), { passive: false });
  }

  // Double click canvas to toggle between 160% focus view and Fit
  if (wsCanvas) {
    wsCanvas.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (currentZoomScale >= 1.4) {
        resetZoom();
      } else {
        isAutoFit = false;
        currentZoomScale = 1.6;
        const zoomLabel = document.getElementById('ws-zoom-label');
        if (zoomLabel) zoomLabel.textContent = '160%';
        if (currentPdfUrl) renderVisualPdfPage(currentPdfUrl, currentPageNumber);
      }
    });
  }

  if (fsCanvas) {
    fsCanvas.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (fsZoomScale >= 1.4) {
        resetFullscreenZoom();
      } else {
        isFsAutoFit = false;
        fsFitMode = 'manual';
        fsZoomScale = 1.6;
        const zoomLabel = document.getElementById('fs-zoom-label');
        if (zoomLabel) zoomLabel.textContent = '160%';
        renderFullscreenPdfPage();
      }
    });
  }

  // Two-finger Mobile Touch Pinch-to-Zoom
  const attachTouchPinch = (wrapper, isFs) => {
    if (!wrapper) return;
    let initialDist = 0;
    let pinchCooldown = false;
    const getDist = (touches) => {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      return Math.hypot(dx, dy);
    };
    wrapper.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        initialDist = getDist(e.touches);
      }
    }, { passive: true });
    wrapper.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && initialDist > 0) {
        e.preventDefault();
        const curDist = getDist(e.touches);
        const diff = curDist - initialDist;
        if (!pinchCooldown && Math.abs(diff) > 28) {
          pinchCooldown = true;
          const delta = diff > 0 ? 0.15 : -0.15;
          if (isFs) changeFullscreenZoom(delta);
          else changeZoom(delta);
          initialDist = curDist;
          setTimeout(() => { pinchCooldown = false; }, 140);
        }
      }
    }, { passive: false });
    wrapper.addEventListener('touchend', (e) => {
      if (e.touches.length < 2) initialDist = 0;
    }, { passive: true });
  };
  attachTouchPinch(wsWrapper, false);
  attachTouchPinch(fsWrapper, true);
}

// Auto-adjust fit scale on browser window resize
let pdfResizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(pdfResizeTimer);
  pdfResizeTimer = setTimeout(() => {
    if (isFullscreenPdf) {
      if (isFsAutoFit) renderFullscreenPdfPage();
    } else if (isAutoFit && currentPdfUrl && currentTab === 'workspace') {
      renderVisualPdfPage(currentPdfUrl, currentPageNumber);
    }
  }, 150);
});

// ----------------------------------------------------------------------------
// Wide Split Mode & Fullscreen PDF Workspace
// ----------------------------------------------------------------------------
let isWideMode = false;
function toggleWideMode() {
  isWideMode = !isWideMode;
  const colTree = document.getElementById('col-course-tree');
  const colPdf = document.getElementById('col-pdf-canvas');
  const colNotes = document.getElementById('col-solution-studio');
  const btnText = document.getElementById('btn-wide-text');

  if (isWideMode) {
    if (colTree) colTree.classList.add('hidden');
    if (colPdf) {
      colPdf.classList.remove('lg:col-span-5');
      colPdf.classList.add('lg:col-span-7');
    }
    if (colNotes) {
      colNotes.classList.remove('lg:col-span-4');
      colNotes.classList.add('lg:col-span-5');
    }
    if (btnText) btnText.textContent = 'Standard 3-Col';
  } else {
    if (colTree) colTree.classList.remove('hidden');
    if (colPdf) {
      colPdf.classList.remove('lg:col-span-7');
      colPdf.classList.add('lg:col-span-5');
    }
    if (colNotes) {
      colNotes.classList.remove('lg:col-span-5');
      colNotes.classList.add('lg:col-span-4');
    }
    if (btnText) btnText.textContent = 'Wide Split';
  }

  isAutoFit = true;
  setTimeout(() => {
    if (currentPdfUrl) {
      renderVisualPdfPage(currentPdfUrl, currentPageNumber);
    }
  }, 100);
}

// ----------------------------------------------------------------------------
// Fullscreen Cinema Cockpit Engine
// ----------------------------------------------------------------------------
let isFullscreenPdf = false;
let fsZoomScale = 1.0;
let isFsAutoFit = true;
let fsFitMode = 'width'; // 'width' | 'page' | 'manual'
let isFsNotesOpen = false;
let activeFsRenderTask = null;

async function openFullscreenPdf() {
  isFullscreenPdf = true;
  const modal = document.getElementById('modal-fullscreen-pdf');
  if (!modal) return;
  modal.classList.remove('hidden');

  // Reset side notes to collapsed by default so PDF page opens huge & uncluttered
  isFsNotesOpen = false;
  const fsPanel = document.getElementById('fs-notes-panel');
  if (fsPanel) fsPanel.classList.add('hidden');
  const edgeBtn = document.getElementById('btn-fs-edge-toggle');
  if (edgeBtn) edgeBtn.classList.remove('hidden');
  const btnText = document.getElementById('fs-notes-btn-text');
  if (btnText) btnText.textContent = '✏️ Notes & AI';

  // Sync Header details
  const fsSubject = document.getElementById('fs-subject-pill');
  const wsSubject = document.getElementById('ws-subject-pill');
  if (fsSubject && wsSubject) fsSubject.textContent = wsSubject.textContent;

  const fsTitle = document.getElementById('fs-title');
  const wsTitle = document.getElementById('ws-title');
  if (fsTitle && wsTitle) fsTitle.textContent = wsTitle.textContent;

  const fsPageInd = document.getElementById('fs-page-indicator');
  if (fsPageInd) fsPageInd.textContent = `Page ${currentPageNumber} of ${totalPages}`;

  const fsJump = document.getElementById('fs-jump-page');
  if (fsJump) {
    fsJump.value = currentPageNumber;
    fsJump.max = totalPages;
  }
  const fsTotal = document.getElementById('fs-total-pages-label');
  if (fsTotal) fsTotal.textContent = `/ ${totalPages}`;

  // Sync Notes to Fullscreen scratchpad
  const wsNotes = document.getElementById('ws-notes-editor');
  const fsNotes = document.getElementById('fs-notes-editor');
  if (wsNotes && fsNotes) fsNotes.value = wsNotes.value;

  const wsComp = document.getElementById('ws-is-completed');
  const fsComp = document.getElementById('fs-is-completed');
  if (wsComp && fsComp) fsComp.checked = wsComp.checked;

  const fsSaveStatus = document.getElementById('fs-save-status');
  if (fsSaveStatus) fsSaveStatus.textContent = '🛡️ SQLite synced';

  // Request browser native fullscreen if supported
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen().catch(() => {});
    }
  } catch (e) {}

  if (window.lucide) lucide.createIcons();

  isFsAutoFit = true;
  setTimeout(() => {
    renderFullscreenPdfPage();
  }, 60);
}

function exitFullscreenPdf() {
  isFullscreenPdf = false;
  // Sync notes back to main editor
  const wsNotes = document.getElementById('ws-notes-editor');
  const fsNotes = document.getElementById('fs-notes-editor');
  if (wsNotes && fsNotes && fsNotes.value !== wsNotes.value) {
    wsNotes.value = fsNotes.value;
    debounceAutoSave();
  }

  const modal = document.getElementById('modal-fullscreen-pdf');
  if (modal) modal.classList.add('hidden');

  try {
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  } catch (e) {}

  // Re-render normal canvas
  if (currentPdfUrl) {
    renderVisualPdfPage(currentPdfUrl, currentPageNumber);
  }
}

async function renderFullscreenPdfPage() {
  if (isContinuousScroll) {
    return renderContinuousPdf(currentPdfUrl, true, currentPageNumber);
  }
  const fsScrollContainer = document.getElementById('fs-scroll-container');
  if (fsScrollContainer) fsScrollContainer.classList.add('hidden');
  const canvas = document.getElementById('fs-page-canvas');
  if (canvas) canvas.classList.remove('hidden');
  const spinner = document.getElementById('fs-render-spinner');
  const wrapper = document.getElementById('fs-canvas-wrapper');

  if (!canvas || !currentPdfDoc || !window.pdfjsLib) return;

  if (activeFsRenderTask) {
    try {
      activeFsRenderTask.cancel();
    } catch (e) {}
    activeFsRenderTask = null;
  }

  if (spinner) spinner.classList.remove('hidden');

  try {
    const page = await currentPdfDoc.getPage(currentPageNumber);
    const unscaledViewport = page.getViewport({ scale: 1.0 });

    if (isFsAutoFit && wrapper && wrapper.clientWidth > 0) {
      if (fsFitMode === 'page' && wrapper.clientHeight > 0) {
        const availWidth = Math.max(250, wrapper.clientWidth - 48);
        const availHeight = Math.max(250, wrapper.clientHeight - 48);
        fsZoomScale = Math.min(2.5, Math.max(0.3, Math.min(availWidth / unscaledViewport.width, availHeight / unscaledViewport.height)));
      } else {
        // Default: Width Fit (Large crisp page)
        const availWidth = Math.max(300, wrapper.clientWidth - 48);
        fsZoomScale = Math.min(2.5, Math.max(0.4, availWidth / unscaledViewport.width));
      }
      const zoomLabel = document.getElementById('fs-zoom-label');
      if (zoomLabel) zoomLabel.textContent = Math.round(fsZoomScale * 100) + '%';
    }

    const viewport = page.getViewport({ scale: fsZoomScale });
    const outputScale = getPdfOutputScale();
    const context = canvas.getContext('2d');

    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);
    canvas.style.width = Math.floor(viewport.width) + 'px';
    canvas.style.height = Math.floor(viewport.height) + 'px';

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';

    // Check if this page has an active 4K AI Enhanced version in Fullscreen
    const has4KEnhanced = Boolean(enhancedPagesCache[currentPageNumber] && !showOriginalPages[currentPageNumber]);
    if (typeof updateEnhancedBadges === 'function') updateEnhancedBadges(currentPageNumber, has4KEnhanced);

    if (has4KEnhanced) {
      const img = new Image();
      img.onload = () => {
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(img, 0, 0, canvas.width, canvas.height);
      };
      img.src = enhancedPagesCache[currentPageNumber].image;
      if (wrapper) wrapper.scrollLeft = 0;
      if (spinner) spinner.classList.add('hidden');
      return;
    }

    const transform = [outputScale, 0, 0, outputScale, 0, 0];
    const renderContext = {
      canvasContext: context,
      viewport: viewport,
      transform: transform
    };

    activeFsRenderTask = page.render(renderContext);
    await activeFsRenderTask.promise;
    activeFsRenderTask = null;

    if (wrapper) wrapper.scrollLeft = 0;
  } catch (err) {
    if (err && err.name === 'RenderingCancelledException') return;
    console.error('Fullscreen PDF Render Error:', err);
  } finally {
    if (spinner) spinner.classList.add('hidden');
  }
}

function changeFullscreenZoom(delta) {
  isFsAutoFit = false;
  fsFitMode = 'manual';
  fsZoomScale = Math.max(0.4, Math.min(3.5, fsZoomScale + delta));
  const zoomLabel = document.getElementById('fs-zoom-label');
  if (zoomLabel) zoomLabel.textContent = Math.round(fsZoomScale * 100) + '%';
  renderFullscreenPdfPage();
}

function resetFullscreenZoom() {
  isFsAutoFit = true;
  fsFitMode = 'width';
  renderFullscreenPdfPage();
}

function fitFullscreenPage() {
  isFsAutoFit = true;
  fsFitMode = 'page';
  renderFullscreenPdfPage();
}

function toggleFullscreenNotes() {
  isFsNotesOpen = !isFsNotesOpen;
  const panel = document.getElementById('fs-notes-panel');
  const btnText = document.getElementById('fs-notes-btn-text');
  const edgeBtn = document.getElementById('btn-fs-edge-toggle');
  if (panel) {
    if (isFsNotesOpen) {
      panel.classList.remove('hidden');
      if (btnText) btnText.textContent = 'Hide Notes';
      if (edgeBtn) edgeBtn.classList.add('hidden');
    } else {
      panel.classList.add('hidden');
      if (btnText) btnText.textContent = '✏️ Notes & AI';
      if (edgeBtn) edgeBtn.classList.remove('hidden');
    }
  }
  isFsAutoFit = true;
  if (window.lucide) lucide.createIcons();
  setTimeout(() => {
    renderFullscreenPdfPage();
  }, 60);
}

function syncFsNotesToMain() {
  const wsNotes = document.getElementById('ws-notes-editor');
  const fsNotes = document.getElementById('fs-notes-editor');
  if (wsNotes && fsNotes) {
    wsNotes.value = fsNotes.value;
  }
  const fsSaveStatus = document.getElementById('fs-save-status');
  if (fsSaveStatus) fsSaveStatus.textContent = 'Typing...';
  debounceAutoSave();
}

function syncFsCompletedToMain() {
  const wsComp = document.getElementById('ws-is-completed');
  const fsComp = document.getElementById('fs-is-completed');
  if (wsComp && fsComp) {
    wsComp.checked = fsComp.checked;
  }
  autoSaveNotes();
}

// Global keydown handler: Escape exits fullscreen, Ctrl+Shift+V toggles voice typing
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (isSnippingActive) {
      cancelSnipTool();
    } else if (isFullscreenPdf) {
      exitFullscreenPdf();
    }
  } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'v') {
    e.preventDefault();
    toggleVoiceTyping();
  }
});

// Auto-adjust layout on native fullscreen change
document.addEventListener('fullscreenchange', () => {
  if (isFullscreenPdf && isFsAutoFit) {
    setTimeout(renderFullscreenPdfPage, 80);
  }
});

// ----------------------------------------------------------------------------
// Side Tab Switchers: Answer Pad vs Gemini AI Vision Tutor
// ----------------------------------------------------------------------------
let currentStudioSideTab = 'notes';
function switchStudioSideTab(tab) {
  currentStudioSideTab = tab;
  const btnNotes = document.getElementById('tab-btn-side-notes');
  const btnAi = document.getElementById('tab-btn-side-ai');
  const paneNotes = document.getElementById('pane-side-notes');
  const paneAi = document.getElementById('pane-side-ai');
  const toolsNotes = document.getElementById('side-notes-tools');
  const toolsAi = document.getElementById('side-ai-tools');

  if (tab === 'notes') {
    if (paneNotes) paneNotes.classList.remove('hidden');
    if (paneAi) paneAi.classList.add('hidden');
    if (btnNotes) {
      btnNotes.className = 'px-2.5 py-1 rounded text-xs font-semibold bg-indigo-600 text-white transition flex items-center gap-1.5 shadow-sm';
    }
    if (btnAi) {
      btnAi.className = 'px-2.5 py-1 rounded text-xs font-semibold text-zinc-400 hover:text-white transition flex items-center gap-1.5';
    }
    if (toolsNotes) toolsNotes.classList.remove('hidden');
    if (toolsAi) toolsAi.classList.add('hidden');
  } else {
    if (paneNotes) paneNotes.classList.add('hidden');
    if (paneAi) paneAi.classList.remove('hidden');
    if (btnAi) {
      btnAi.className = 'px-2.5 py-1 rounded text-xs font-semibold bg-indigo-600 text-white transition flex items-center gap-1.5 shadow-sm';
    }
    if (btnNotes) {
      btnNotes.className = 'px-2.5 py-1 rounded text-xs font-semibold text-zinc-400 hover:text-white transition flex items-center gap-1.5';
    }
    if (toolsNotes) toolsNotes.classList.add('hidden');
    if (toolsAi) toolsAi.classList.remove('hidden');
  }
  if (window.lucide) lucide.createIcons();
}

let currentFsSideTab = 'notes';
function switchFsSideTab(tab) {
  currentFsSideTab = tab;
  const btnNotes = document.getElementById('tab-btn-fs-notes');
  const btnAi = document.getElementById('tab-btn-fs-ai');
  const paneNotes = document.getElementById('pane-fs-notes');
  const paneAi = document.getElementById('pane-fs-ai');

  if (tab === 'notes') {
    if (paneNotes) paneNotes.classList.remove('hidden');
    if (paneAi) paneAi.classList.add('hidden');
    if (btnNotes) {
      btnNotes.className = 'px-2.5 py-1 rounded text-xs font-semibold bg-indigo-600 text-white transition flex items-center gap-1.5 shadow-sm';
    }
    if (btnAi) {
      btnAi.className = 'px-2.5 py-1 rounded text-xs font-semibold text-zinc-400 hover:text-white transition flex items-center gap-1.5';
    }
  } else {
    if (paneNotes) paneNotes.classList.add('hidden');
    if (paneAi) paneAi.classList.remove('hidden');
    if (btnAi) {
      btnAi.className = 'px-2.5 py-1 rounded text-xs font-semibold bg-indigo-600 text-white transition flex items-center gap-1.5 shadow-sm';
    }
    if (btnNotes) {
      btnNotes.className = 'px-2.5 py-1 rounded text-xs font-semibold text-zinc-400 hover:text-white transition flex items-center gap-1.5';
    }
  }
  if (window.lucide) lucide.createIcons();
}

// ----------------------------------------------------------------------------
// Interactive PDF Screenshot Snip Engine (High-DPI Region Crop)
// ----------------------------------------------------------------------------
let isSnippingActive = false;
let currentAiScreenshot = null;
let currentAiAnswerText = "";

function startSnipTool() {
  if (isSnippingActive) return;

  const isFs = isFullscreenPdf;
  const wrapper = document.getElementById(isFs ? 'fs-canvas-wrapper' : 'pdf-canvas-wrapper');
  let canvas = null;
  if (isContinuousScroll) {
    const sc = document.getElementById(isFs ? 'fs-scroll-container' : 'pdf-scroll-container');
    canvas = sc ? sc.querySelector(`.pdf-page-slot[data-page="${currentPageNumber}"] canvas`) : null;
  } else {
    canvas = document.getElementById(isFs ? 'fs-page-canvas' : 'pdf-page-canvas');
  }

  if (!wrapper || !canvas || canvas.classList.contains('hidden') || !currentPdfDoc) {
    alert('Please open or upload a PDF document before taking a screenshot.');
    return;
  }

  isSnippingActive = true;

  // Floating Snip Banner
  const banner = document.createElement('div');
  banner.id = 'active-snip-banner';
  banner.className = 'fixed top-16 left-1/2 -translate-x-1/2 z-[100] bg-zinc-900/95 border border-indigo-500 shadow-2xl rounded-full px-5 py-2.5 flex items-center gap-3 backdrop-blur-md animate-pulse';
  banner.innerHTML = `
    <span class="text-xs font-bold text-indigo-300 flex items-center gap-1.5">
      <i data-lucide="scissors" class="w-4 h-4 text-indigo-400"></i>
      <span>Click & drag over question or diagram</span>
    </span>
    <span class="text-zinc-600">|</span>
    <button id="btn-snap-full-page" class="text-xs text-white bg-indigo-600 hover:bg-indigo-500 px-3 py-1 rounded-full font-semibold transition">
      📄 Snap Full Page
    </button>
    <button id="btn-cancel-snip" class="text-xs text-zinc-400 hover:text-white px-2 py-1 font-semibold">
      ✕ Cancel
    </button>
  `;
  document.body.appendChild(banner);
  if (window.lucide) lucide.createIcons();

  // Snip Crosshair Overlay
  const overlay = document.createElement('div');
  overlay.id = 'active-snip-overlay';
  overlay.style.position = 'absolute';
  overlay.style.inset = '0';
  overlay.style.zIndex = '45';
  overlay.style.cursor = 'crosshair';
  overlay.style.background = 'rgba(0, 0, 0, 0.25)';
  wrapper.style.position = 'relative';
  wrapper.appendChild(overlay);

  let isDragging = false;
  let startX = 0;
  let startY = 0;
  let selBox = null;

  document.getElementById('btn-snap-full-page').onclick = (e) => {
    e.stopPropagation();
    cancelSnipTool();
    const fullB64 = canvas.toDataURL('image/png');
    loadScreenshotToAi(fullB64);
  };

  document.getElementById('btn-cancel-snip').onclick = (e) => {
    e.stopPropagation();
    cancelSnipTool();
  };

  overlay.onmousedown = (e) => {
    e.preventDefault();
    isDragging = true;
    const rect = overlay.getBoundingClientRect();
    startX = e.clientX - rect.left;
    startY = e.clientY - rect.top;

    selBox = document.createElement('div');
    selBox.style.position = 'absolute';
    selBox.style.left = startX + 'px';
    selBox.style.top = startY + 'px';
    selBox.style.border = '2px dashed #6366f1';
    selBox.style.background = 'rgba(99, 102, 241, 0.2)';
    selBox.style.pointerEvents = 'none';
    selBox.style.borderRadius = '4px';
    overlay.appendChild(selBox);
  };

  overlay.onmousemove = (e) => {
    if (!isDragging || !selBox) return;
    const rect = overlay.getBoundingClientRect();
    const curX = e.clientX - rect.left;
    const curY = e.clientY - rect.top;

    const left = Math.min(startX, curX);
    const top = Math.min(startY, curY);
    const width = Math.abs(curX - startX);
    const height = Math.abs(curY - startY);

    selBox.style.left = left + 'px';
    selBox.style.top = top + 'px';
    selBox.style.width = width + 'px';
    selBox.style.height = height + 'px';
  };

  overlay.onmouseup = (e) => {
    if (!isDragging) return;
    isDragging = false;
    const rect = overlay.getBoundingClientRect();
    const curX = e.clientX - rect.left;
    const curY = e.clientY - rect.top;

    const left = Math.min(startX, curX);
    const top = Math.min(startY, curY);
    const width = Math.abs(curX - startX);
    const height = Math.abs(curY - startY);

    if (width > 20 && height > 20) {
      const canvasRect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / canvasRect.width;
      const scaleY = canvas.height / canvasRect.height;

      const offsetX = (rect.left + left) - canvasRect.left;
      const offsetY = (rect.top + top) - canvasRect.top;

      const cropX = Math.max(0, offsetX * scaleX);
      const cropY = Math.max(0, offsetY * scaleY);
      const cropW = Math.min(canvas.width - cropX, width * scaleX);
      const cropH = Math.min(canvas.height - cropY, height * scaleY);

      if (cropW > 10 && cropH > 10) {
        const cropCanvas = document.createElement('canvas');
        cropCanvas.width = cropW;
        cropCanvas.height = cropH;
        const ctx = cropCanvas.getContext('2d');
        ctx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
        const b64 = cropCanvas.toDataURL('image/png');
        cancelSnipTool();
        loadScreenshotToAi(b64);
        return;
      }
    }
    cancelSnipTool();
  };
}

function cancelSnipTool() {
  isSnippingActive = false;
  const b = document.getElementById('active-snip-banner');
  if (b) b.remove();
  const o = document.getElementById('active-snip-overlay');
  if (o) o.remove();
}

function loadScreenshotToAi(b64) {
  currentAiScreenshot = b64;

  // Normal studio preview
  const img1 = document.getElementById('ai-screenshot-img');
  const c1 = document.getElementById('ai-screenshot-container');
  const b1 = document.getElementById('ai-no-screenshot-banner');
  if (img1) img1.src = b64;
  if (c1) c1.classList.remove('hidden');
  if (b1) b1.classList.add('hidden');

  // Fullscreen preview
  const img2 = document.getElementById('fs-ai-screenshot-img');
  const c2 = document.getElementById('fs-ai-screenshot-container');
  const b2 = document.getElementById('fs-ai-no-screenshot-banner');
  if (img2) img2.src = b64;
  if (c2) c2.classList.remove('hidden');
  if (b2) b2.classList.add('hidden');

  // Also sync to Main Vision tab
  const mainImg = document.getElementById('ai-main-preview-img');
  const mainEmpty = document.getElementById('ai-main-empty-view');
  const mainView = document.getElementById('ai-main-img-view');
  if (mainImg) mainImg.src = b64;
  if (mainEmpty) mainEmpty.classList.add('hidden');
  if (mainView) mainView.classList.remove('hidden');

  // Switch tabs to AI Doubt Solver
  switchStudioSideTab('ai');
  switchFsSideTab('ai');

  // If in fullscreen and side notes panel is currently collapsed, open it so user sees the doubt solver!
  if (isFullscreenPdf && !isFsNotesOpen) {
    toggleFullscreenNotes();
  }

  // Auto-focus input
  const inp = isFullscreenPdf ? document.getElementById('fs-ai-user-prompt') : document.getElementById('ai-user-prompt');
  if (inp) inp.focus();
}

function clearAiScreenshot() {
  currentAiScreenshot = null;
  currentAiAnswerText = "";

  const c1 = document.getElementById('ai-screenshot-container');
  const b1 = document.getElementById('ai-no-screenshot-banner');
  const ansBox1 = document.getElementById('ai-answer-box');
  if (c1) c1.classList.add('hidden');
  if (b1) b1.classList.remove('hidden');
  if (ansBox1) ansBox1.classList.add('hidden');

  const c2 = document.getElementById('fs-ai-screenshot-container');
  const b2 = document.getElementById('fs-ai-no-screenshot-banner');
  const ansBox2 = document.getElementById('fs-ai-answer-box');
  if (c2) c2.classList.add('hidden');
  if (b2) b2.classList.remove('hidden');
  if (ansBox2) ansBox2.classList.add('hidden');
}

function setAiPrompt(text) {
  const p1 = document.getElementById('ai-user-prompt');
  const p2 = document.getElementById('fs-ai-user-prompt');
  if (p1) p1.value = text;
  if (p2) p2.value = text;
}

async function sendScreenshotToGemini() {
  if (!currentAiScreenshot) {
    alert('Please capture or upload a screenshot first using "Take Screenshot".');
    return;
  }

  const isFs = isFullscreenPdf;
  const promptEl = document.getElementById(isFs ? 'fs-ai-user-prompt' : 'ai-user-prompt');
  const userPrompt = promptEl ? promptEl.value.trim() : '';
  const btn = document.getElementById(isFs ? 'btn-fs-ask-gemini' : 'btn-ask-gemini');

  const subjectEl = document.getElementById('ws-subject-pill');
  const subject = subjectEl ? subjectEl.textContent.trim() : 'PCE';

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<div class="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div><span>Solving in Hinglish...</span>';
  }

  try {
    let res = await fetch('/api/ai/solve-screenshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_base64: currentAiScreenshot,
        prompt: userPrompt,
        subject: subject
      })
    });

    // Auto-retry once after 1s if Google endpoint has a temporary spike
    if (res.status === 503 || res.status === 429) {
      if (btn) btn.innerHTML = '<div class="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div><span>Reconnecting to Gemini...</span>';
      await new Promise(r => setTimeout(r, 1200));
      res = await fetch('/api/ai/solve-screenshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image_base64: currentAiScreenshot,
          prompt: userPrompt,
          subject: subject
        })
      });
    }

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to solve screenshot');
    }

    const data = await res.json();
    currentAiAnswerText = data.answer || '';
    displayAiAnswer(data.answer);
  } catch (err) {
    const isOverload = err.message.includes('503') || err.message.includes('high demand') || err.message.includes('UNAVAILABLE');
    const friendlyMsg = isOverload
      ? 'Google Gemini servers par abhi temporary traffic spike tha. Please ek baar phir se "Ask Gemini AI" button dabayein, ab auto-fallback ke saath turant solution aa jayega.'
      : err.message;
    alert('Gemini AI Solver: ' + friendlyMsg);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="sparkles" class="w-3.5 h-3.5"></i><span>Ask Gemini AI (Hinglish)</span>';
      if (window.lucide) lucide.createIcons();
    }
  }
}

function displayAiAnswer(rawMarkdown) {
  const html = window.marked ? marked.parse(rawMarkdown) : rawMarkdown.replace(/\n/g, '<br>');

  const box1 = document.getElementById('ai-answer-box');
  const content1 = document.getElementById('ai-answer-content');
  if (box1 && content1) {
    box1.classList.remove('hidden');
    content1.innerHTML = html;
  }

  const box2 = document.getElementById('fs-ai-answer-box');
  const content2 = document.getElementById('fs-ai-answer-content');
  if (box2 && content2) {
    box2.classList.remove('hidden');
    content2.innerHTML = html;
  }

  if (window.lucide) lucide.createIcons();
}

function copyAiAnswer() {
  if (!currentAiAnswerText) return;
  navigator.clipboard.writeText(currentAiAnswerText).then(() => {
    alert('📋 Hinglish solution copied to clipboard!');
  });
}

function insertAiAnswerToNotes() {
  if (!currentAiAnswerText) return;
  const wsEditor = document.getElementById('ws-notes-editor');
  const fsEditor = document.getElementById('fs-notes-editor');

  const snippet = `\n\n--- 🤖 Gemini AI Solution ---\n${currentAiAnswerText}\n`;
  if (wsEditor) wsEditor.value = (wsEditor.value || '') + snippet;
  if (fsEditor) fsEditor.value = (fsEditor.value || '') + snippet;

  autoSaveNotes();
  switchStudioSideTab('notes');
  switchFsSideTab('notes');
  alert('✅ Solution inserted into your Answer Pad & saved to SQLite!');
}

// ----------------------------------------------------------------------------
// Standalone Gemini AI Vision Tutor Tab Logic
// ----------------------------------------------------------------------------
let mainAiScreenshot = null;
let mainAiAnswerText = "";

function handleAiFileSelect(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    mainAiScreenshot = e.target.result;
    document.getElementById('ai-main-preview-img').src = mainAiScreenshot;
    document.getElementById('ai-main-empty-view').classList.add('hidden');
    document.getElementById('ai-main-img-view').classList.remove('hidden');
    loadScreenshotToAi(mainAiScreenshot);
  };
  reader.readAsDataURL(file);
}

function clearAiMainScreenshot(event) {
  if (event) event.stopPropagation();
  mainAiScreenshot = null;
  mainAiAnswerText = "";
  document.getElementById('ai-file-input').value = '';
  document.getElementById('ai-main-empty-view').classList.remove('hidden');
  document.getElementById('ai-main-img-view').classList.add('hidden');
  document.getElementById('ai-main-empty-state').classList.remove('hidden');
  document.getElementById('ai-main-answer-content').classList.add('hidden');
}

function setAiMainPrompt(text) {
  const p = document.getElementById('ai-main-prompt');
  if (p) p.value = text;
}

async function sendMainScreenshotToGemini() {
  const shot = mainAiScreenshot || currentAiScreenshot;
  if (!shot) {
    alert('Please upload or paste a screenshot first.');
    return;
  }

  const prompt = document.getElementById('ai-main-prompt').value.trim();
  const subject = document.getElementById('ai-main-subject').value;
  const btn = document.getElementById('btn-main-ask-gemini');

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<div class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div><span>Solving in Hinglish...</span>';
  }

  try {
    const res = await fetch('/api/ai/solve-screenshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_base64: shot,
        prompt: prompt,
        subject: subject
      })
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Failed to solve screenshot');
    }

    const data = await res.json();
    mainAiAnswerText = data.answer || '';
    const html = window.marked ? marked.parse(mainAiAnswerText) : mainAiAnswerText.replace(/\n/g, '<br>');

    document.getElementById('ai-main-empty-state').classList.add('hidden');
    const content = document.getElementById('ai-main-answer-content');
    content.classList.remove('hidden');
    content.innerHTML = html;
  } catch (err) {
    alert('Gemini Vision Tutor Error: ' + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="sparkles" class="w-4 h-4"></i><span>⚡ Ask Gemini AI (Hinglish)</span>';
      if (window.lucide) lucide.createIcons();
    }
  }
}

function copyMainAiAnswer() {
  if (!mainAiAnswerText) return;
  navigator.clipboard.writeText(mainAiAnswerText).then(() => {
    alert('📋 Solution copied to clipboard!');
  });
}

// Global Clipboard Paste Listener (Ctrl + V for any screenshot)
document.addEventListener('paste', (e) => {
  const items = (e.clipboardData || window.clipboardData)?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.indexOf('image') !== -1) {
      const blob = item.getAsFile();
      const reader = new FileReader();
      reader.onload = (event) => {
        const b64 = event.target.result;
        loadScreenshotToAi(b64);
        mainAiScreenshot = b64;
        const mainImg = document.getElementById('ai-main-preview-img');
        if (mainImg) {
          mainImg.src = b64;
          document.getElementById('ai-main-empty-view')?.classList.add('hidden');
          document.getElementById('ai-main-img-view')?.classList.remove('hidden');
        }
      };
      reader.readAsDataURL(blob);
      break;
    }
  }
});

// ----------------------------------------------------------------------------
// Hierarchical Academic Course Tree (SEM 3 -> 6 Subjects -> Categories)
// ----------------------------------------------------------------------------
async function loadCourseTree() {
  const container = document.getElementById('course-tree-container');
  if (!container) return;

  try {
    const res = await fetch('/api/tree?t=' + Date.now(), { cache: 'no-store' });
    const data = await res.json();
    window.cachedCourseTree = data.tree || [];
    if (!data.tree || data.tree.length === 0) {
      container.innerHTML = '<div class="text-zinc-500 p-3 text-center">No tree nodes initialized</div>';
      return;
    }

    container.innerHTML = '';

    // Auto-expand root SEM 3 and active subject on first load
    if (treeExpandedNodes.size === 0) {
      treeExpandedNodes.add(data.tree[0].id); // SEM 3 root
      if (data.tree[0].children) {
        data.tree[0].children.forEach(sub => {
          if (sub.code === 'PCE' || sub.code === 'DBMS') {
            treeExpandedNodes.add(sub.id);
            if (sub.children) {
              sub.children.forEach(cat => treeExpandedNodes.add(cat.id));
            }
          }
        });
      }
    }

    renderTreeBranch(data.tree, container, 0);

    if (window.lucide) lucide.createIcons();
  } catch (err) {
    console.error('Failed to load course tree:', err);
    container.innerHTML = '<div class="text-red-400 p-2 text-center text-xs">Failed to load tree hierarchy</div>';
  }
}

function renderTreeBranch(nodes, parentEl, depth) {
  nodes.forEach(node => {
    const isExpanded = treeExpandedNodes.has(node.id);
    const hasChildren = node.children && node.children.length > 0;
    const isDoc = (node.node_type === 'document');

    const itemEl = document.createElement('div');
    itemEl.className = 'select-none';

    const padLeft = depth * 8;

    const rowEl = document.createElement('div');
    rowEl.className = `flex items-center justify-between py-1 px-1.5 rounded-lg cursor-pointer transition group hover:bg-zinc-800/80 ${isDoc ? 'text-zinc-200 hover:text-white bg-zinc-900/40 border border-zinc-800/40' : 'text-zinc-400 hover:text-zinc-200'}`;
    rowEl.style.paddingLeft = `${padLeft + 4}px`;

    // Left container: Chevron + Icon + Title
    const leftDiv = document.createElement('div');
    leftDiv.className = 'flex items-center gap-1.5 truncate flex-1';

    let iconHtml = '';
    if (node.node_type === 'semester') {
      iconHtml = `<i data-lucide="${isExpanded ? 'folder-open' : 'folder'}" class="w-3.5 h-3.5 text-indigo-400 flex-shrink-0"></i>`;
    } else if (node.node_type === 'subject') {
      const colors = {
        'P&S': 'text-purple-400 bg-purple-500/10 border-purple-500/30',
        'DS': 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
        'DF': 'text-amber-400 bg-amber-500/10 border-amber-500/30',
        'DBMS': 'text-blue-400 bg-blue-500/10 border-blue-500/30',
        'PCE': 'text-indigo-400 bg-indigo-500/10 border-indigo-500/30',
        'IC': 'text-rose-400 bg-rose-500/10 border-rose-500/30'
      };
      const badgeStyle = colors[node.code] || 'text-zinc-400 bg-zinc-800 border-zinc-700';
      iconHtml = `
        <span class="text-[9px] font-mono px-1 rounded border ${badgeStyle} flex-shrink-0 font-bold">${node.code}</span>
        <i data-lucide="${isExpanded ? 'folder-open' : 'folder'}" class="w-3 h-3 text-zinc-400 flex-shrink-0"></i>
      `;
    } else if (node.node_type === 'category') {
      iconHtml = `<i data-lucide="${isExpanded ? 'folder-open' : 'folder'}" class="w-3 h-3 text-zinc-500 flex-shrink-0"></i>`;
    } else if (isDoc) {
      iconHtml = `<i data-lucide="file-text" class="w-3.5 h-3.5 text-emerald-400 flex-shrink-0"></i>`;
    }

    let chevronHtml = '';
    if (hasChildren) {
      chevronHtml = `<i data-lucide="${isExpanded ? 'chevron-down' : 'chevron-right'}" class="w-3 h-3 text-zinc-500 flex-shrink-0"></i>`;
    }

    leftDiv.innerHTML = `${chevronHtml} ${iconHtml} <span class="truncate text-[11px] ${isDoc ? 'font-semibold text-emerald-300' : 'font-medium'}">${node.title}</span>`;

    // Right container: Badge + Interactive Action Toolbar (Add, Rename, Delete)
    const rightDiv = document.createElement('div');
    rightDiv.className = 'flex items-center gap-1 flex-shrink-0';
    if (isDoc && node.total_pages) {
      rightDiv.innerHTML = `<span class="text-[9px] font-mono text-indigo-300 bg-indigo-500/20 px-1 py-0.5 rounded border border-indigo-500/30">P${node.current_page || 1}/${node.total_pages}</span>`;
    }

    // Hover action buttons (clearly visible by default, 100% on hover)
    const actionsSpan = document.createElement('span');
    actionsSpan.className = 'opacity-65 group-hover:opacity-100 flex items-center gap-0.5 transition-opacity ml-1';

    // 0. Unmistakable Emerald "+" Button (Upload 1 or Bulk PDFs right next to Subfolder button)
    if (!isDoc && node.node_type !== 'semester') {
      const upBtn = document.createElement('button');
      upBtn.title = `Upload PDF(s) inside "${node.title}"`;
      upBtn.className = 'px-1.5 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500 text-emerald-300 hover:text-white border border-emerald-500/35 text-[11px] font-extrabold leading-none transition flex items-center justify-center';
      upBtn.textContent = '+';
      upBtn.onclick = (e) => {
        e.stopPropagation();
        openUploadInFolderModal(node.id, node.title, node.code || '');
      };
      actionsSpan.appendChild(upBtn);
    }

    // 1. Add Subfolder (for any folder)
    if (!isDoc) {
      const addBtn = document.createElement('button');
      addBtn.title = 'Add Subfolder';
      addBtn.className = 'p-1 text-zinc-400 hover:text-indigo-400 rounded hover:bg-zinc-700/80 transition';
      addBtn.innerHTML = '<i data-lucide="folder-plus" class="w-3 h-3"></i>';
      addBtn.onclick = (e) => {
        e.stopPropagation();
        openCreateFolderModal(node.id, node.title);
      };
      actionsSpan.appendChild(addBtn);
    }

    // 2. Rename button (available for ALL items: Semester, Subject, Folder, Document)
    const renBtn = document.createElement('button');
    renBtn.title = 'Rename';
    renBtn.className = 'p-1 text-zinc-400 hover:text-amber-400 rounded hover:bg-zinc-700/80 transition';
    renBtn.innerHTML = '<i data-lucide="edit-2" class="w-2.5 h-2.5"></i>';
    renBtn.onclick = (e) => {
      e.stopPropagation();
      openRenameModal(node.id, node.title);
    };
    actionsSpan.appendChild(renBtn);

    // 3. Delete button (for categories and documents; protected roots: SEM 3 & core subjects)
    if (node.node_type !== 'semester' && node.node_type !== 'subject') {
      const delBtn = document.createElement('button');
      delBtn.title = 'Delete';
      delBtn.className = 'p-1 text-zinc-500 hover:text-rose-400 rounded hover:bg-zinc-700/80 transition';
      delBtn.innerHTML = '<i data-lucide="trash-2" class="w-2.5 h-2.5"></i>';
      delBtn.onclick = (e) => {
        e.stopPropagation();
        deleteTreeNode(node.id, node.title);
      };
      actionsSpan.appendChild(delBtn);
    }

    rightDiv.appendChild(actionsSpan);

    rowEl.appendChild(leftDiv);
    rowEl.appendChild(rightDiv);

    rowEl.onclick = (e) => {
      e.stopPropagation();
      if (isDoc) {
        selectTreeDoc(node.id);
      } else if (hasChildren) {
        if (treeExpandedNodes.has(node.id)) {
          treeExpandedNodes.delete(node.id);
        } else {
          treeExpandedNodes.add(node.id);
        }
        loadCourseTree();
      }
    };

    itemEl.appendChild(rowEl);

    if (hasChildren && isExpanded) {
      const childrenContainer = document.createElement('div');
      childrenContainer.className = 'space-y-0.5 border-l border-zinc-800/80 ml-2.5 my-0.5';
      renderTreeBranch(node.children, childrenContainer, depth + 1);
      itemEl.appendChild(childrenContainer);
    }

    parentEl.appendChild(itemEl);
  });
}

// ----------------------------------------------------------------------------
// Tree Node CRUD Handlers (Add, Rename, Delete)
// ----------------------------------------------------------------------------
function openCreateFolderModal(parentId, parentTitle) {
  const pId = document.getElementById('create-folder-parent-id');
  const pTitle = document.getElementById('create-folder-parent-title');
  const inp = document.getElementById('create-folder-title');
  if (pId) pId.value = parentId;
  if (pTitle) pTitle.textContent = parentTitle;
  if (inp) inp.value = '';
  const modal = document.getElementById('modal-create-folder');
  if (modal) modal.classList.remove('hidden');
  if (window.lucide) lucide.createIcons();
  setTimeout(() => { if (inp) inp.focus(); }, 50);
}

function closeCreateFolderModal() {
  const modal = document.getElementById('modal-create-folder');
  if (modal) modal.classList.add('hidden');
}

async function submitCreateFolder() {
  const parentId = parseInt(document.getElementById('create-folder-parent-id').value);
  const title = document.getElementById('create-folder-title').value.trim();
  const btn = document.getElementById('btn-submit-folder');

  if (!title) {
    alert('Please enter a folder name.');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Creating...';
  }

  try {
    const res = await fetch('/api/tree/node', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        parent_id: parentId,
        title: title,
        node_type: 'category'
      })
    });
    if (!res.ok) throw new Error('Failed to create folder');
    closeCreateFolderModal();
    treeExpandedNodes.add(parentId);
    await loadCourseTree();
    if (typeof _syncRoNavStackWithTree === 'function') {
      _syncRoNavStackWithTree();
      renderReadingOnlyDrive();
    }
  } catch (err) {
    alert('Error creating folder: ' + err);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Create Folder';
    }
  }
}

function openRenameModal(nodeId, currentTitle) {
  const rId = document.getElementById('rename-node-id');
  const rTitle = document.getElementById('rename-node-title');
  if (rId) rId.value = nodeId;
  if (rTitle) rTitle.value = currentTitle;
  const modal = document.getElementById('modal-rename-node');
  if (modal) modal.classList.remove('hidden');
  if (window.lucide) lucide.createIcons();
  setTimeout(() => {
    if (rTitle) {
      rTitle.focus();
      rTitle.select();
    }
  }, 50);
}

function closeRenameModal() {
  const modal = document.getElementById('modal-rename-node');
  if (modal) modal.classList.add('hidden');
}

async function submitRenameNode() {
  const nodeId = parseInt(document.getElementById('rename-node-id').value);
  const newTitle = document.getElementById('rename-node-title').value.trim();
  const btn = document.getElementById('btn-submit-rename');

  if (!newTitle) {
    alert('Name cannot be empty.');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Saving...';
  }

  try {
    const res = await fetch('/api/tree/node/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        node_id: nodeId,
        title: newTitle
      })
    });
    if (!res.ok) throw new Error('Failed to rename item');
    closeRenameModal();
    await loadCourseTree();
    await loadActiveWorkspace();
    if (typeof _syncRoNavStackWithTree === 'function') {
      _syncRoNavStackWithTree();
      renderReadingOnlyDrive();
    }
  } catch (err) {
    alert('Error renaming item: ' + err);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Save Name';
    }
  }
}

async function deleteTreeNode(nodeId, title) {
  if (!confirm(`Are you sure you want to delete "${title}" and all its contents?`)) {
    return;
  }
  try {
    const res = await fetch(`/api/tree/node/${nodeId}`, { method: 'DELETE' });
    if (!res.ok) throw new Error('Failed to delete item');
    await loadCourseTree();
  } catch (err) {
    alert('Error deleting item: ' + err);
  }
}

async function selectTreeDoc(nodeId) {
  autoSaveNotesImmediately();
  try {
    const res = await fetch(`/api/tree/select/${nodeId}`, { method: 'POST' });
    const data = await res.json();
    if (data.status === 'selected') {
      if (window.innerWidth < 1024 && typeof switchMobileWsPane === 'function') {
        switchMobileWsPane('pdf');
      }
      await loadActiveWorkspace(data.current_page || 1);
      await loadCourseTree();
    }
  } catch (e) {
    console.error('Failed to select tree doc:', e);
  }
}

// ----------------------------------------------------------------------------
// Navigation, Debounce & SQLite Autosave
// ----------------------------------------------------------------------------
function navigatePage(delta) {
  const newPage = currentPageNumber + delta;
  if (newPage >= 1 && newPage <= totalPages) {
    autoSaveNotesImmediately();
    if (isContinuousScroll && currentPdfDoc) {
      syncScrolledPageState(newPage);
      scrollToPageSlot(newPage, isFullscreenPdf, true);
    } else {
      loadActiveWorkspace(newPage);
    }
  }
}

function jumpToPage(val) {
  const p = parseInt(val);
  if (p >= 1 && p <= totalPages) {
    autoSaveNotesImmediately();
    if (isContinuousScroll && currentPdfDoc) {
      syncScrolledPageState(p);
      scrollToPageSlot(p, isFullscreenPdf, true);
    } else {
      loadActiveWorkspace(p);
    }
  }
}

function debounceAutoSave() {
  const statusEl = document.getElementById('ws-save-status');
  if (statusEl) statusEl.textContent = 'Typing...';
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => {
    autoSaveNotes();
  }, 750);
}

async function autoSaveNotes() {
  if (!activeSessionId) return;
  const notes = document.getElementById('ws-notes-editor').value;
  const is_completed = document.getElementById('ws-is-completed').checked ? 1 : 0;

  try {
    const res = await fetch('/api/workspace/page/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: activeSessionId,
        page_number: currentPageNumber,
        student_notes: notes,
        is_completed: is_completed
      })
    });
    const data = await res.json();
    const statusEl = document.getElementById('ws-save-status');
    if (statusEl) statusEl.textContent = `🛡️ Saved to disk at ${data.timestamp.slice(11)}`;
    const fsStatusEl = document.getElementById('fs-save-status');
    if (fsStatusEl) fsStatusEl.textContent = `🛡️ SQLite ${data.timestamp.slice(11)}`;
  } catch (err) {
    const statusEl = document.getElementById('ws-save-status');
    if (statusEl) statusEl.textContent = '⚠️ Save error';
    const fsStatusEl = document.getElementById('fs-save-status');
    if (fsStatusEl) fsStatusEl.textContent = '⚠️ Save error';
  }
}

function autoSaveNotesImmediately() {
  if (!activeSessionId) return;
  const notesEditor = document.getElementById('ws-notes-editor');
  const isCompBox = document.getElementById('ws-is-completed');
  if (!notesEditor) return;

  const notes = notesEditor.value;
  const is_completed = isCompBox && isCompBox.checked ? 1 : 0;

  fetch('/api/workspace/page/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      session_id: activeSessionId,
      page_number: currentPageNumber,
      student_notes: notes,
      is_completed: is_completed
    })
  });
}

function savePageExplicitly() {
  autoSaveNotes();
  alert(`✅ Saved Page ${currentPageNumber} to SQLite on disk! (Safe across laptop restarts)`);
}

// ----------------------------------------------------------------------------
// Ingestion & Tree PDF Upload Modal (Supports Any Custom Folder)
// ----------------------------------------------------------------------------
function populateUploadFolderDropdown(preselectNodeId = null) {
  const select = document.getElementById('upload-folder-select');
  if (!select) return;

  const tree = window.cachedCourseTree || [];
  const options = [];

  function walkFolders(nodes, pathParts) {
    nodes.forEach(n => {
      if (n.node_type === 'document') return;
      if (n.node_type === 'semester') {
        if (n.children) walkFolders(n.children, []);
        return;
      }
      const labelPrefix = n.node_type === 'subject' && n.code ? `[${n.code}] ` : '';
      const currentPath = [...pathParts, labelPrefix + n.title];
      options.push({
        id: n.id,
        code: n.code || 'ACADEMIC',
        label: currentPath.join(' ➔ ')
      });
      if (n.children) walkFolders(n.children, currentPath);
    });
  }

  walkFolders(tree, []);

  if (options.length === 0) {
    select.innerHTML = '<option value="">Default Subject Folder</option>';
    return;
  }

  select.innerHTML = options.map(opt =>
    `<option value="${opt.id}" data-code="${opt.code}">${opt.label}</option>`
  ).join('');

  if (preselectNodeId) {
    select.value = String(preselectNodeId);
  }
  syncSubjectFromFolderSelect();
}

function syncSubjectFromFolderSelect() {
  const select = document.getElementById('upload-folder-select');
  const subInput = document.getElementById('upload-subject-select');
  if (!select || !subInput) return;
  const opt = select.options[select.selectedIndex];
  subInput.value = (opt && opt.dataset && opt.dataset.code) ? opt.dataset.code : 'PCE';
}

function handleUploadFilesPreview() {
  const fileInput = document.getElementById('upload-doc-file');
  const preview = document.getElementById('upload-files-preview');
  const singleTitleWrap = document.getElementById('upload-single-title-wrap');
  const btn = document.getElementById('btn-submit-upload');
  if (!fileInput || !preview) return;

  const files = Array.from(fileInput.files || []);
  if (files.length === 0) {
    preview.classList.add('hidden');
    preview.innerHTML = '';
    if (singleTitleWrap) singleTitleWrap.classList.remove('hidden');
    if (btn) btn.textContent = 'Upload PDF(s)';
    return;
  }

  if (files.length > 1) {
    if (singleTitleWrap) singleTitleWrap.classList.add('hidden');
    if (btn) btn.textContent = `Upload All ${files.length} PDFs (Bulk)`;
  } else {
    if (singleTitleWrap) singleTitleWrap.classList.remove('hidden');
    if (btn) btn.textContent = 'Upload & Render 1:1 Canvas';
  }

  preview.innerHTML = `<div class="font-bold text-emerald-400 mb-1">📄 ${files.length} PDF(s) ready to upload:</div>` +
    files.map((f, idx) => `<div class="truncate text-zinc-300">${idx + 1}. ${f.name} <span class="text-zinc-500">(${(f.size / (1024 * 1024)).toFixed(2)} MB)</span></div>`).join('');
  preview.classList.remove('hidden');
}

function toggleUploadModal(preselectNodeId = null) {
  const modal = document.getElementById('modal-upload-tree');
  if (!modal) return;
  const willOpen = modal.classList.contains('hidden');
  if (willOpen) {
    populateUploadFolderDropdown(preselectNodeId);
    const titleInput = document.getElementById('upload-doc-title');
    const fileInput = document.getElementById('upload-doc-file');
    const preview = document.getElementById('upload-files-preview');
    const progWrap = document.getElementById('upload-progress-wrap');
    const singleTitleWrap = document.getElementById('upload-single-title-wrap');
    if (titleInput) titleInput.value = '';
    if (fileInput) fileInput.value = '';
    if (preview) { preview.classList.add('hidden'); preview.innerHTML = ''; }
    if (progWrap) progWrap.classList.add('hidden');
    if (singleTitleWrap) singleTitleWrap.classList.remove('hidden');
  }
  modal.classList.toggle('hidden');
  if (willOpen && window.lucide) lucide.createIcons();
}

function openUploadInFolderModal(nodeId, folderTitle, subjectCode) {
  const modal = document.getElementById('modal-upload-tree');
  if (!modal) return;
  modal.classList.add('hidden'); // ensure clean open
  toggleUploadModal(nodeId);
}

async function submitTreePdfUpload() {
  const folderSelect = document.getElementById('upload-folder-select');
  const parentNodeId = folderSelect ? folderSelect.value : '';
  const subject = (document.getElementById('upload-subject-select')?.value || 'PCE').trim();
  const customTitle = (document.getElementById('upload-doc-title')?.value || '').trim();
  const fileInput = document.getElementById('upload-doc-file');
  const btn = document.getElementById('btn-submit-upload');
  const progWrap = document.getElementById('upload-progress-wrap');
  const progText = document.getElementById('upload-progress-text');
  const progCount = document.getElementById('upload-progress-count');
  const progBar = document.getElementById('upload-progress-bar');

  const files = fileInput && fileInput.files ? Array.from(fileInput.files) : [];
  if (files.length === 0) {
    alert('Please choose 1 or more PDF files.');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = files.length > 1 ? `Uploading ${files.length} PDFs...` : 'Uploading & Syncing...';
  }
  if (progWrap) progWrap.classList.remove('hidden');

  let successCount = 0;
  let tgSyncedCount = 0;
  let lastError = null;

  try {
    const CHUNK_SIZE = 12 * 1024 * 1024; // 12MB chunks: safe for Render 512MB RAM & Telegram Bot limits
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const finalTitle = (files.length === 1 && customTitle) ? customTitle : f.name.replace(/\.pdf$/i, '');

      if (f.size <= CHUNK_SIZE) {
        if (progText) progText.textContent = `Uploading: ${f.name} ☁️`;
        if (progCount) progCount.textContent = `${i + 1}/${files.length}`;
        if (progBar) progBar.style.width = `${Math.round(((i + 0.4) / files.length) * 100)}%`;

        const formData = new FormData();
        formData.append('title', finalTitle);
        formData.append('subject', subject);
        if (parentNodeId) formData.append('parent_node_id', parentNodeId);
        formData.append('file', f);

        const res = await fetch('/api/workspace/upload-pdf', { method: 'POST', body: formData });
        if (!res.ok) {
          const errJ = await res.json().catch(() => ({}));
          throw new Error(errJ.detail || `Failed on ${f.name}`);
        }
        const upData = await res.json();
        successCount++;
        if (upData.telegram_synced) tgSyncedCount++;
        if (progBar) progBar.style.width = `${Math.round(((i + 1) / files.length) * 100)}%`;
      } else {
        // Large File Turbo Chunked Upload (supports 181MB - 500MB+ seamlessly from Mobile)
        const totalChunks = Math.ceil(f.size / CHUNK_SIZE);
        const uploadId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const chunkTgIds = [];
        const totalMB = (f.size / (1024 * 1024)).toFixed(1);

        for (let c = 0; c < totalChunks; c++) {
          const start = c * CHUNK_SIZE;
          const end = Math.min(f.size, start + CHUNK_SIZE);
          const slice = f.slice(start, end);
          const doneMB = (end / (1024 * 1024)).toFixed(1);

          if (progText) progText.textContent = `Uploading ${f.name}: Part ${c + 1}/${totalChunks} (${doneMB}/${totalMB} MB) ☁️`;
          if (progCount) progCount.textContent = `${Math.round(((c + 1) / totalChunks) * 100)}%`;
          if (progBar) progBar.style.width = `${Math.round(((c + 0.5) / totalChunks) * 100)}%`;

          let chunkOk = false;
          let lastChunkErr = null;
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const cForm = new FormData();
              cForm.append('upload_id', uploadId);
              cForm.append('chunk_index', String(c));
              cForm.append('total_chunks', String(totalChunks));
              cForm.append('filename', f.name);
              cForm.append('title', finalTitle);
              cForm.append('subject', subject);
              cForm.append('chunk', slice, `${f.name}.part${c + 1}`);

              const cRes = await fetch('/api/workspace/upload-chunk', { method: 'POST', body: cForm });
              if (!cRes.ok) {
                const ej = await cRes.json().catch(() => ({}));
                throw new Error(ej.detail || `Chunk ${c + 1} error`);
              }
              const cJson = await cRes.json();
              if (cJson.telegram_chunk_id) chunkTgIds[c] = cJson.telegram_chunk_id;
              chunkOk = true;
              break;
            } catch (ce) {
              lastChunkErr = ce;
            }
          }
          if (!chunkOk) throw lastChunkErr || new Error(`Chunk ${c + 1} failed`);
        }

        if (progText) progText.textContent = `Stitching & indexing ${f.name}...`;
        const finRes = await fetch('/api/workspace/upload-finalize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            upload_id: uploadId,
            total_chunks: totalChunks,
            filename: f.name,
            title: finalTitle,
            subject: subject,
            parent_node_id: parentNodeId || null,
            chunk_tg_ids: chunkTgIds.filter(Boolean)
          })
        });
        if (!finRes.ok) {
          const ef = await finRes.json().catch(() => ({}));
          throw new Error(ef.detail || `Finalize failed on ${f.name}`);
        }
        const upData = await finRes.json();
        successCount++;
        if (upData.telegram_synced) tgSyncedCount++;
        if (progBar) progBar.style.width = '100%';
      }
    }

    toggleUploadModal();

    // Auto-expand the target folder and its ancestors
    if (parentNodeId) {
      const targetIdNum = parseInt(parentNodeId, 10);
      treeExpandedNodes.add(targetIdNum);
      const expandAncestors = (nodes, targetId) => {
        for (const n of nodes) {
          if (n.id === targetId) return true;
          if (n.children && expandAncestors(n.children, targetId)) {
            treeExpandedNodes.add(n.id);
            return true;
          }
        }
        return false;
      };
      if (window.cachedCourseTree) expandAncestors(window.cachedCourseTree, targetIdNum);
    }

    await loadCourseTree();
    await loadActiveWorkspace(1);
    if (typeof _syncRoNavStackWithTree === 'function') {
      _syncRoNavStackWithTree();
      renderReadingOnlyDrive();
    }
    if (typeof loadTelegramStatus === 'function') loadTelegramStatus();

    const tgMsg = tgSyncedCount > 0 ? ` (${tgSyncedCount} synced to Telegram Vault ☁️)` : '';
    alert(`✅ Uploaded ${successCount} PDF(s) successfully!${tgMsg}`);
  } catch (e) {
    lastError = e;
    alert(`Uploaded ${successCount}/${files.length}. Error: ${e.message || e}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Upload PDF(s)';
    }
  }
}

// ----------------------------------------------------------------------------
// Quick KaTeX Snippets
// ----------------------------------------------------------------------------
function insertFormulaSnippet(snippet, targetId = 'ws-notes-editor') {
  const editor = document.getElementById(targetId);
  if (!editor) return;
  const start = editor.selectionStart || 0;
  const end = editor.selectionEnd || 0;
  const val = editor.value || '';
  const insertion = ` $${snippet}$ `;
  editor.value = val.substring(0, start) + insertion + val.substring(end);
  editor.focus();
  editor.selectionStart = editor.selectionEnd = start + insertion.length;
  if (targetId === 'fs-notes-editor') {
    syncFsNotesToMain();
  } else {
    debounceAutoSave();
  }
  renderFormulaPreview(snippet);
}

function renderFormulaPreview(latex) {
  const drawer = document.getElementById('formula-preview-drawer');
  const target = document.getElementById('formula-preview-target');
  if (!drawer || !target || !window.katex) return;
  drawer.classList.remove('hidden');
  try {
    katex.render(latex, target, { throwOnError: false });
  } catch (e) {
    target.textContent = latex;
  }
}

// ----------------------------------------------------------------------------
// Focus Studio (Pomodoro + Audio)
// ----------------------------------------------------------------------------
async function loadFocusStats() {
  try {
    const res = await fetch('/api/focus/stats');
    const data = await res.json();
    document.getElementById('kpi-focus-mins').textContent = `${data.today_mins} mins`;
    document.getElementById('kpi-streak').textContent = `🔥 ${data.streak} Day Streak`;
  } catch (e) {}
}

// ============================================================================
// FOCUS STUDIO & AMBIENT SOUNDSCAPE ENGINE
// ============================================================================
let pomodoroSessionCount = 1;

let audioCtx = null;
let brownNoiseNode = null;
let brownNoiseGain = null;
let binauralLeftOsc = null;
let binauralRightOsc = null;
let binauralGain = null;

const htmlAudioElements = {
  rain: null,
  thunder: null,
  library: null,
  lofi: null
};

const mixerState = {
  masterVol: 80,
  isMuted: false,
  activePreset: null,
  channels: {
    rain: { volume: 0, active: false, type: 'html', url: 'https://actions.google.com/sounds/v1/weather/rain_heavy_loud.ogg' },
    thunder: { volume: 0, active: false, type: 'html', url: 'https://actions.google.com/sounds/v1/weather/thunderstorm.ogg' },
    library: { volume: 0, active: false, type: 'html', url: 'https://actions.google.com/sounds/v1/ambiences/coffee_shop.ogg' },
    brown: { volume: 0, active: false, type: 'synthetic' },
    binaural: { volume: 0, active: false, type: 'synthetic' },
    lofi: { volume: 0, active: false, type: 'html', url: 'https://streams.ilovemusic.de/iloveradio17.mp3' }
  }
};

function getAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  return audioCtx;
}

function startBrownNoise() {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (!brownNoiseNode) {
    const bufferSize = 2 * ctx.sampleRate;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    let lastOut = 0.0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      output[i] = (lastOut + (0.02 * white)) / 1.02;
      lastOut = output[i];
      output[i] *= 3.5;
    }
    brownNoiseNode = ctx.createBufferSource();
    brownNoiseNode.buffer = noiseBuffer;
    brownNoiseNode.loop = true;

    brownNoiseGain = ctx.createGain();
    const effectiveVol = (mixerState.channels.brown.volume / 100) * (mixerState.masterVol / 100);
    brownNoiseGain.gain.setValueAtTime(effectiveVol, ctx.currentTime);

    brownNoiseNode.connect(brownNoiseGain);
    brownNoiseGain.connect(ctx.destination);
    brownNoiseNode.start(0);
  }
}

function stopBrownNoise() {
  if (brownNoiseNode) {
    try {
      brownNoiseNode.stop();
      brownNoiseNode.disconnect();
    } catch (e) {}
    brownNoiseNode = null;
    brownNoiseGain = null;
  }
}

function startBinauralBeats() {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (!binauralLeftOsc) {
    const merger = ctx.createChannelMerger(2);

    binauralLeftOsc = ctx.createOscillator();
    binauralRightOsc = ctx.createOscillator();
    binauralLeftOsc.type = 'sine';
    binauralRightOsc.type = 'sine';
    binauralLeftOsc.frequency.setValueAtTime(200, ctx.currentTime);
    binauralRightOsc.frequency.setValueAtTime(210, ctx.currentTime); // 10Hz Alpha difference

    binauralGain = ctx.createGain();
    const effectiveVol = (mixerState.channels.binaural.volume / 100) * (mixerState.masterVol / 100) * 0.45;
    binauralGain.gain.setValueAtTime(effectiveVol, ctx.currentTime);

    const gainL = ctx.createGain();
    const gainR = ctx.createGain();
    gainL.gain.value = 0.5;
    gainR.gain.value = 0.5;

    binauralLeftOsc.connect(gainL).connect(merger, 0, 0);
    binauralRightOsc.connect(gainR).connect(merger, 0, 1);
    merger.connect(binauralGain);
    binauralGain.connect(ctx.destination);

    binauralLeftOsc.start(0);
    binauralRightOsc.start(0);
  }
}

function stopBinauralBeats() {
  if (binauralLeftOsc) {
    try {
      binauralLeftOsc.stop();
      binauralRightOsc.stop();
      binauralLeftOsc.disconnect();
      binauralRightOsc.disconnect();
    } catch (e) {}
    binauralLeftOsc = null;
    binauralRightOsc = null;
    binauralGain = null;
  }
}

function playZenChime() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const harmonics = [
    { freq: 528, gain: 0.28, decay: 3.8 },
    { freq: 1056, gain: 0.12, decay: 2.8 },
    { freq: 1584, gain: 0.05, decay: 1.8 }
  ];
  harmonics.forEach(h => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(h.freq, now);
    g.gain.setValueAtTime(h.gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + h.decay);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + h.decay + 0.1);
  });
}

function updateHtmlAudio(name) {
  const ch = mixerState.channels[name];
  if (!ch || ch.type !== 'html') return;

  if (!htmlAudioElements[name]) {
    const audio = new Audio();
    audio.src = ch.url;
    audio.loop = true;
    audio.preload = 'auto';
    audio.crossOrigin = 'anonymous';
    htmlAudioElements[name] = audio;
  }

  const audio = htmlAudioElements[name];
  const effectiveVol = (ch.volume / 100) * (mixerState.masterVol / 100);
  audio.volume = Math.max(0, Math.min(1, effectiveVol));

  if (ch.active && ch.volume > 0 && !mixerState.isMuted) {
    if (audio.paused) {
      audio.play().catch(() => {});
    }
  } else {
    if (!audio.paused) {
      audio.pause();
    }
  }
}

function syncAllAudioChannels() {
  ['rain', 'thunder', 'library', 'lofi'].forEach(name => updateHtmlAudio(name));

  const ctx = getAudioContext();
  const brownCh = mixerState.channels.brown;
  if (brownCh.active && brownCh.volume > 0 && !mixerState.isMuted) {
    startBrownNoise();
    if (brownNoiseGain && ctx) {
      const vol = (brownCh.volume / 100) * (mixerState.masterVol / 100);
      brownNoiseGain.gain.setValueAtTime(vol, ctx.currentTime);
    }
  } else {
    stopBrownNoise();
  }

  const binCh = mixerState.channels.binaural;
  if (binCh.active && binCh.volume > 0 && !mixerState.isMuted) {
    startBinauralBeats();
    if (binauralGain && ctx) {
      const vol = (binCh.volume / 100) * (mixerState.masterVol / 100) * 0.45;
      binauralGain.gain.setValueAtTime(vol, ctx.currentTime);
    }
  } else {
    stopBinauralBeats();
  }

  updateAudioUI();
}

function toggleAudioChannel(name) {
  getAudioContext();
  const ch = mixerState.channels[name];
  if (!ch) return;

  ch.active = !ch.active;
  if (ch.active && ch.volume === 0) {
    ch.volume = 60;
  }
  syncAllAudioChannels();
}

function setChannelVolume(name, val) {
  getAudioContext();
  const ch = mixerState.channels[name];
  if (!ch) return;

  const num = parseInt(val, 10) || 0;
  ch.volume = num;
  ch.active = num > 0;
  syncAllAudioChannels();
}

function setMasterVolume(val) {
  const num = Math.max(0, Math.min(100, parseInt(val, 10) || 0));
  mixerState.masterVol = num;
  const label = document.getElementById('label-master-vol');
  if (label) label.textContent = `${num}%`;
  syncAllAudioChannels();
}

function applyAudioPreset(presetName) {
  getAudioContext();
  mixerState.activePreset = presetName;

  // Reset all
  Object.keys(mixerState.channels).forEach(k => {
    mixerState.channels[k].volume = 0;
    mixerState.channels[k].active = false;
  });

  if (presetName === 'monsoon') {
    mixerState.channels.rain.volume = 70;
    mixerState.channels.rain.active = true;
    mixerState.channels.thunder.volume = 30;
    mixerState.channels.thunder.active = true;
  } else if (presetName === 'library') {
    mixerState.channels.library.volume = 65;
    mixerState.channels.library.active = true;
    mixerState.channels.rain.volume = 20;
    mixerState.channels.rain.active = true;
  } else if (presetName === 'lofi') {
    mixerState.channels.lofi.volume = 60;
    mixerState.channels.lofi.active = true;
    mixerState.channels.rain.volume = 20;
    mixerState.channels.rain.active = true;
  } else if (presetName === 'alpha') {
    mixerState.channels.brown.volume = 55;
    mixerState.channels.brown.active = true;
    mixerState.channels.binaural.volume = 45;
    mixerState.channels.binaural.active = true;
  } else if (presetName === 'mute') {
    mixerState.activePreset = null;
  }

  syncAllAudioChannels();
}

function toggleMasterAudio() {
  getAudioContext();
  const hasActive = Object.values(mixerState.channels).some(c => c.active && c.volume > 0);
  if (hasActive) {
    applyAudioPreset('mute');
  } else {
    applyAudioPreset(mixerState.activePreset || 'monsoon');
  }
}

function updateAudioUI() {
  // Update Channel Sliders & Cards
  Object.keys(mixerState.channels).forEach(name => {
    const ch = mixerState.channels[name];
    const slider = document.getElementById(`slider-${name}`);
    const label = document.getElementById(`vol-${name}-label`);
    const btn = document.getElementById(`btn-channel-${name}`);
    const card = document.getElementById(`channel-card-${name}`);

    if (slider) slider.value = ch.volume;
    if (label) label.textContent = `${ch.volume}%`;
    if (btn) {
      if (ch.active && ch.volume > 0) {
        btn.textContent = 'On';
        btn.className = 'px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-600 text-white transition shadow-sm';
      } else {
        btn.textContent = 'Off';
        btn.className = 'px-2.5 py-1 rounded-lg text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white transition border border-zinc-800';
      }
    }
    if (card) {
      if (ch.active && ch.volume > 0) {
        card.classList.add('border-indigo-500/40', 'bg-indigo-950/20');
        card.classList.remove('border-zinc-800');
      } else {
        card.classList.remove('border-indigo-500/40', 'bg-indigo-950/20');
        card.classList.add('border-zinc-800');
      }
    }
  });

  // Update Preset Buttons Highlighting
  ['monsoon', 'library', 'lofi', 'alpha'].forEach(p => {
    const btn = document.getElementById(`preset-btn-${p}`);
    if (btn) {
      if (mixerState.activePreset === p) {
        btn.classList.add('border-indigo-500', 'bg-zinc-800');
        btn.classList.remove('border-zinc-800', 'bg-zinc-900/90');
      } else {
        btn.classList.remove('border-indigo-500', 'bg-zinc-800');
        btn.classList.add('border-zinc-800', 'bg-zinc-900/90');
      }
    }
  });

  // Active Soundscape Summary Text
  const activeChannels = Object.entries(mixerState.channels)
    .filter(([_, c]) => c.active && c.volume > 0)
    .map(([k, c]) => `${k.charAt(0).toUpperCase() + k.slice(1)} (${c.volume}%)`);

  const hasSound = activeChannels.length > 0;
  const summaryStr = hasSound ? activeChannels.slice(0, 2).join(' + ') : 'Silent';

  // Live Badge in Focus Studio
  const liveBadge = document.getElementById('mixer-live-badge');
  const liveText = document.getElementById('mixer-live-text');
  if (liveBadge && liveText) {
    if (hasSound) {
      liveBadge.classList.remove('hidden');
      liveBadge.classList.add('flex');
      liveText.textContent = `Playing: ${summaryStr}`;
    } else {
      liveBadge.classList.add('hidden');
      liveBadge.classList.remove('flex');
    }
  }

  // Top HUD Header Mini-Player Pill
  const hudIcon = document.getElementById('hud-audio-icon');
  const hudLabel = document.getElementById('hud-audio-label');
  const hudBtn = document.getElementById('hud-audio-btn');
  if (hudLabel) {
    hudLabel.textContent = hasSound ? summaryStr : 'Ambient: Off';
    if (hasSound) {
      hudLabel.className = 'font-mono text-emerald-400 font-semibold text-[11px]';
    } else {
      hudLabel.className = 'font-mono text-zinc-400 group-hover:text-zinc-200 text-[11px]';
    }
  }
  if (hudIcon) {
    hudIcon.textContent = hasSound ? '🎵' : '🎧';
  }
  if (hudBtn) {
    hudBtn.innerHTML = hasSound ? '<i data-lucide="pause" class="w-3.5 h-3.5 text-emerald-400"></i>' : '<i data-lucide="play" class="w-3.5 h-3.5"></i>';
  }

  // Fullscreen Modal Audio Toggle
  const fsLabel = document.getElementById('fs-audio-label');
  const fsIcon = document.getElementById('fs-audio-icon');
  const fsBtn = document.getElementById('fs-audio-btn');
  if (fsLabel) {
    fsLabel.textContent = hasSound ? `Audio: ${summaryStr}` : 'Audio Off';
  }
  if (fsIcon) {
    fsIcon.textContent = hasSound ? '🎵' : '🎧';
  }
  if (fsBtn) {
    if (hasSound) {
      fsBtn.className = 'flex items-center gap-1.5 bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition';
    } else {
      fsBtn.className = 'flex items-center gap-1.5 bg-zinc-850 hover:bg-zinc-750 text-zinc-200 text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-zinc-700 transition';
    }
  }

  if (window.lucide) lucide.createIcons();
}

async function loadFocusStats() {
  try {
    const res = await fetch('/api/focus/stats');
    const data = await res.json();
    const minsEl = document.getElementById('kpi-focus-mins');
    const streakEl = document.getElementById('kpi-streak');
    if (minsEl) minsEl.textContent = `${data.today_mins} mins`;
    if (streakEl) streakEl.textContent = `🔥 ${data.streak} Day Streak`;
  } catch (e) {}
}

function setTimerMode(mins) {
  currentTimerModeMinutes = mins;
  timerSecondsRemaining = mins * 60;
  updateTimerDisplay();

  ['50', '25', '90'].forEach(m => {
    const btn = document.getElementById(`timer-btn-${m}`);
    if (btn) {
      if (m === String(mins)) {
        btn.className = 'px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white transition shadow-sm';
      } else {
        btn.className = 'px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-zinc-850 text-zinc-400 hover:text-white transition';
      }
    }
  });

  if (isTimerRunning) toggleTimer();
}

function toggleTimer() {
  const btn = document.getElementById('timer-toggle-btn');
  if (isTimerRunning) {
    clearInterval(timerInterval);
    isTimerRunning = false;
    if (btn) {
      btn.innerHTML = '<i data-lucide="play" class="w-4 h-4"></i><span>Resume Focus</span>';
    }
  } else {
    isTimerRunning = true;
    if (btn) {
      btn.innerHTML = '<i data-lucide="pause" class="w-4 h-4"></i><span>Pause Focus</span>';
    }

    // Auto-play ambient audio if requested
    const autoAmbient = document.getElementById('check-auto-ambient');
    const hasSound = Object.values(mixerState.channels).some(c => c.active && c.volume > 0);
    if (autoAmbient && autoAmbient.checked && !hasSound) {
      applyAudioPreset('monsoon');
    }

    timerInterval = setInterval(() => {
      timerSecondsRemaining--;
      updateTimerDisplay();
      if (timerSecondsRemaining <= 0) {
        clearInterval(timerInterval);
        isTimerRunning = false;
        playZenChime();
        pomodoroSessionCount++;
        const scEl = document.getElementById('pomodoro-session-count');
        if (scEl) scEl.textContent = `Session #${pomodoroSessionCount}`;
        alert('🎉 Focus Session Finished! Great work!');
        logFocusMins();
      }
    }, 1000);
  }
  if (window.lucide) lucide.createIcons();
}

function resetTimer() {
  clearInterval(timerInterval);
  isTimerRunning = false;
  timerSecondsRemaining = currentTimerModeMinutes * 60;
  updateTimerDisplay();
  const btn = document.getElementById('timer-toggle-btn');
  if (btn) {
    btn.innerHTML = '<i data-lucide="play" class="w-4 h-4"></i><span>Start Focus</span>';
    if (window.lucide) lucide.createIcons();
  }
}

function updateTimerDisplay() {
  const mins = Math.floor(timerSecondsRemaining / 60);
  const secs = timerSecondsRemaining % 60;
  const disp = document.getElementById('timer-display');
  if (disp) {
    disp.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  const progressBar = document.getElementById('timer-progress-bar');
  if (progressBar && currentTimerModeMinutes > 0) {
    const pct = Math.max(0, Math.min(100, (timerSecondsRemaining / (currentTimerModeMinutes * 60)) * 100));
    progressBar.style.width = `${pct}%`;
  }
}

async function logFocusMins() {
  try {
    await fetch('/api/focus/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ duration_mins: currentTimerModeMinutes, mode: 'Focus Studio' })
    });
    loadFocusStats();
    alert(`✅ Logged ${currentTimerModeMinutes} minutes to your focus history!`);
  } catch (e) {}
}

// ----------------------------------------------------------------------------
// Formula Lab (KaTeX)
// ----------------------------------------------------------------------------
function renderFormulaLive() {
  const input = document.getElementById('formula-latex-input');
  const output = document.getElementById('formula-render-output');
  if (!input || !output) return;

  try {
    katex.render(input.value, output, {
      throwOnError: false,
      displayMode: true
    });
  } catch (e) {
    output.textContent = e.message;
  }
}

async function explainFormula() {
  const latex = document.getElementById('formula-latex-input').value;
  const box = document.getElementById('formula-explanation-box');
  const content = document.getElementById('formula-explanation-content');
  box.classList.remove('hidden');
  content.textContent = 'AI is analyzing physical dimensions, governing laws, and SI units...';

  try {
    const res = await fetch('/api/formula/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ latex })
    });
    const data = await res.json();
    content.textContent = data.explanation;
  } catch (e) {
    content.textContent = 'Failed to explain formula: ' + e;
  }
}

// ----------------------------------------------------------------------------
// Assignment Generator
// ----------------------------------------------------------------------------
async function generateAssignmentDraft() {
  const topic = document.getElementById('gen-assign-topic').value;
  const tone = document.getElementById('gen-assign-tone').value;
  const word_count = document.getElementById('gen-assign-words').value;
  const language = document.getElementById('gen-assign-lang').value;

  if (!topic) {
    alert('Please enter an assignment topic.');
    return;
  }

  const btn = document.getElementById('btn-gen-assign');
  btn.textContent = '✨ Gemini is Drafting... (Please wait)';
  btn.disabled = true;

  try {
    const res = await fetch('/api/assignment/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic, tone, word_count, language })
    });
    const data = await res.json();
    document.getElementById('gen-assign-output-box').classList.remove('hidden');
    document.getElementById('gen-assign-output-text').textContent = data.content;
  } catch (e) {
    alert('Failed to generate assignment: ' + e);
  } finally {
    btn.textContent = '🚀 Generate Complete Assignment Draft';
    btn.disabled = false;
  }
}

function copyGeneratedDraft() {
  const text = document.getElementById('gen-assign-output-text').textContent;
  navigator.clipboard.writeText(text);
  alert('Copied to clipboard!');
}

// ----------------------------------------------------------------------------
// Presentation Generator
// ----------------------------------------------------------------------------
async function generatePresentationDeck() {
  const topic = document.getElementById('ppt-topic').value;
  const num_slides = document.getElementById('ppt-num-slides').value;

  if (!topic) {
    alert('Please enter a presentation topic.');
    return;
  }

  const btn = document.getElementById('btn-gen-ppt');
  btn.textContent = '📊 Generating PowerPoint Slides...';
  btn.disabled = true;

  try {
    const res = await fetch('/api/presentation/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic, num_slides })
    });
    const data = await res.json();
    document.getElementById('ppt-download-box').classList.remove('hidden');
    document.getElementById('ppt-download-link').href = data.download_url;
  } catch (e) {
    alert('Failed to generate presentation: ' + e);
  } finally {
    btn.textContent = '📊 Generate & Download .pptx File';
    btn.disabled = false;
  }
}

// ----------------------------------------------------------------------------
// Deadlines & Tasks
// ----------------------------------------------------------------------------
async function loadTasks() {
  try {
    const res = await fetch('/api/tasks');
    const data = await res.json();
    const list = data.tasks || [];
    
    document.getElementById('kpi-total-tasks').textContent = list.length;
    const completed = list.filter(t => t.status === 'Completed').length;
    const rate = list.length ? Math.round((completed / list.length) * 100) : 0;
    document.getElementById('kpi-completion-rate').textContent = `${rate}%`;

    const container = document.getElementById('tasks-list-container');
    if (!container) return;

    if (list.length === 0) {
      container.innerHTML = '<div class="text-xs text-zinc-500 py-4 text-center">No tasks recorded yet. Add one above!</div>';
      return;
    }

    container.innerHTML = list.map(t => `
      <div class="glass-card rounded-lg p-3 flex items-center justify-between border border-zinc-800">
        <div class="flex items-center gap-3">
          <input type="checkbox" ${t.status === 'Completed' ? 'checked' : ''} onchange="toggleTaskStatus(${t.id}, this.checked)" class="rounded bg-zinc-900 border-zinc-700 text-indigo-600 focus:ring-0">
          <div>
            <div class="text-xs font-bold text-white ${t.status === 'Completed' ? 'line-through text-zinc-500' : ''}">${t.title}</div>
            <div class="text-[11px] text-zinc-400">${t.subject} • Due: ${t.due_date}</div>
          </div>
        </div>
        <span class="text-[10px] font-mono px-2 py-0.5 rounded ${t.priority === 'High' ? 'bg-rose-500/10 text-rose-400 border border-rose-500/30' : 'bg-zinc-800 text-zinc-400'}">${t.priority}</span>
      </div>
    `).join('');
  } catch (e) {}
}

async function addNewTask() {
  const title = document.getElementById('task-title').value;
  const subject = document.getElementById('task-subject').value;
  const due_date = document.getElementById('task-due-date').value;

  if (!title || !due_date) {
    alert('Please enter title and due date.');
    return;
  }

  await fetch('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, subject, due_date, priority: 'High' })
  });

  document.getElementById('task-title').value = '';
  document.getElementById('task-subject').value = '';
  loadTasks();
}

async function toggleTaskStatus(taskId, isChecked) {
  await fetch(`/api/tasks/${taskId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: isChecked ? 'Completed' : 'Not Started' })
  });
  loadTasks();
}

// ----------------------------------------------------------------------------
// API Key Modal
// ----------------------------------------------------------------------------
function toggleKeyModal() {
  const m = document.getElementById('modal-key');
  m.classList.toggle('hidden');
}

async function saveApiKeyModal() {
  const key = document.getElementById('modal-api-key-input').value;
  if (!key) return;
  await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: key })
  });
  alert('API Key saved to .env on disk!');
  toggleKeyModal();
  location.reload();
}

// ============================================================================
// Web Speech API Voice-to-Notes Engine (100% Free, Native Client-Side)
// ============================================================================
let speechRecognitionInstance = null;
let isVoiceTypingActive = false;
let isVoiceManualStop = false;
let currentVoiceLanguage = 'en-IN'; // 'en-IN' (Indian English / Hinglish) | 'hi-IN' (Hindi)

function initSpeechRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    alert('Web Speech API is not supported in this browser. Please use Google Chrome, Microsoft Edge, or Brave for Voice Typing.');
    return null;
  }

  const rec = new SpeechRecognition();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = currentVoiceLanguage;

  rec.onstart = () => {
    isVoiceTypingActive = true;
    isVoiceManualStop = false;
    updateVoiceUI(true);
  };

  rec.onresult = (event) => {
    let interimTranscript = '';
    let finalTranscript = '';

    for (let i = event.resultIndex; i < event.results.length; ++i) {
      const res = event.results[i];
      if (res.isFinal) {
        finalTranscript += res[0].transcript;
      } else {
        interimTranscript += res[0].transcript;
      }
    }

    // Live streaming visual feedback
    const activeInterim = document.getElementById(isFullscreenPdf ? 'fs-voice-interim-text' : 'ws-voice-interim-text');
    if (activeInterim) {
      activeInterim.textContent = interimTranscript || finalTranscript || 'Listening...';
    }

    // When a complete phrase is transcribed, process macros and insert into notes
    if (finalTranscript.trim()) {
      if (/\b(stop dictation|stop voice|stop listening)\b/i.test(finalTranscript)) {
        stopVoiceTyping();
        return;
      }
      const processed = applyVoiceMacros(finalTranscript);
      insertVoiceTextAtCursor(processed);
    }
  };

  rec.onerror = (event) => {
    console.warn('Speech Recognition error event:', event.error);
    if (event.error === 'not-allowed') {
      alert('Microphone access was denied. Please allow microphone permission in your browser address bar to use Voice Typing.');
      stopVoiceTyping();
    }
  };

  rec.onend = () => {
    if (isVoiceTypingActive && !isVoiceManualStop) {
      try {
        rec.start();
      } catch (err) {
        isVoiceTypingActive = false;
        updateVoiceUI(false);
      }
    } else {
      isVoiceTypingActive = false;
      updateVoiceUI(false);
    }
  };

  return rec;
}

function toggleVoiceTyping() {
  if (isVoiceTypingActive) {
    stopVoiceTyping();
  } else {
    startVoiceTyping();
  }
}

function startVoiceTyping() {
  if (isVoiceTypingActive) return;
  isVoiceManualStop = false;

  if (!speechRecognitionInstance) {
    speechRecognitionInstance = initSpeechRecognition();
  }
  if (!speechRecognitionInstance) return;

  speechRecognitionInstance.lang = currentVoiceLanguage;
  try {
    speechRecognitionInstance.start();
  } catch (err) {
    console.log('Recognition start notification:', err.message);
  }
}

function stopVoiceTyping() {
  isVoiceManualStop = true;
  isVoiceTypingActive = false;
  if (speechRecognitionInstance) {
    try {
      speechRecognitionInstance.stop();
    } catch (e) {}
  }
  updateVoiceUI(false);
}

function toggleVoiceLanguage() {
  currentVoiceLanguage = (currentVoiceLanguage === 'en-IN') ? 'hi-IN' : 'en-IN';
  
  const badgeText = currentVoiceLanguage === 'en-IN' ? '🇮🇳 en-IN' : '🇮🇳 hi-IN';
  const b1 = document.getElementById('ws-voice-lang-badge');
  const b2 = document.getElementById('fs-voice-lang-badge');
  if (b1) b1.textContent = badgeText;
  if (b2) b2.textContent = badgeText;

  if (isVoiceTypingActive && speechRecognitionInstance) {
    isVoiceManualStop = true;
    speechRecognitionInstance.stop();
    setTimeout(() => {
      startVoiceTyping();
    }, 200);
  }
}

function updateVoiceUI(isActive) {
  // 1. Normal Workspace UI
  const wsBtn = document.getElementById('btn-ws-voice-typing');
  const wsText = document.getElementById('ws-voice-btn-text');
  const wsIcon = document.getElementById('ws-voice-mic-icon');
  const wsStatus = document.getElementById('ws-voice-status-bar');
  const wsInterim = document.getElementById('ws-voice-interim-text');

  // 2. Fullscreen UI
  const fsBtn = document.getElementById('btn-fs-voice-typing');
  const fsText = document.getElementById('fs-voice-btn-text');
  const fsIcon = document.getElementById('fs-voice-mic-icon');
  const fsStatus = document.getElementById('fs-voice-status-bar');
  const fsInterim = document.getElementById('fs-voice-interim-text');

  if (isActive) {
    if (wsBtn) {
      wsBtn.classList.remove('bg-zinc-900', 'text-zinc-300', 'border-zinc-750');
      wsBtn.classList.add('bg-rose-600', 'text-white', 'border-rose-400', 'animate-pulse');
    }
    if (wsText) wsText.textContent = 'Listening...';
    if (wsIcon) wsIcon.classList.add('text-white');
    if (wsStatus) wsStatus.classList.remove('hidden');
    if (wsInterim) wsInterim.textContent = 'Speak now (speak naturally in Hinglish/English)...';

    if (fsBtn) {
      fsBtn.classList.remove('bg-zinc-900', 'text-zinc-300', 'border-zinc-750');
      fsBtn.classList.add('bg-rose-600', 'text-white', 'border-rose-400', 'animate-pulse');
    }
    if (fsText) fsText.textContent = 'Listening...';
    if (fsIcon) fsIcon.classList.add('text-white');
    if (fsStatus) fsStatus.classList.remove('hidden');
    if (fsInterim) fsInterim.textContent = 'Speak now (speak naturally in Hinglish/English)...';
  } else {
    if (wsBtn) {
      wsBtn.classList.add('bg-zinc-900', 'text-zinc-300', 'border-zinc-750');
      wsBtn.classList.remove('bg-rose-600', 'text-white', 'border-rose-400', 'animate-pulse');
    }
    if (wsText) wsText.textContent = 'Voice Typing';
    if (wsIcon) wsIcon.classList.remove('text-white');
    if (wsStatus) wsStatus.classList.add('hidden');

    if (fsBtn) {
      fsBtn.classList.add('bg-zinc-900', 'text-zinc-300', 'border-zinc-750');
      fsBtn.classList.remove('bg-rose-600', 'text-white', 'border-rose-400', 'animate-pulse');
    }
    if (fsText) fsText.textContent = 'Voice Typing';
    if (fsIcon) fsIcon.classList.remove('text-white');
    if (fsStatus) fsStatus.classList.add('hidden');
  }

  if (window.lucide) lucide.createIcons();
}

function applyVoiceMacros(rawText) {
  let text = rawText;

  // Punctuation & Formatting macros
  text = text.replace(/\b(new line|next line)\b/gi, '\n');
  text = text.replace(/\b(new paragraph)\b/gi, '\n\n');
  text = text.replace(/\b(bullet point|bullet)\b/gi, '\n- ');
  text = text.replace(/\b(comma)\b/gi, ',');
  text = text.replace(/\b(question mark)\b/gi, '?');
  text = text.replace(/\b(full stop|period)\b/gi, '.');
  text = text.replace(/\b(colon)\b/gi, ':');
  text = text.replace(/\b(semicolon)\b/gi, ';');
  text = text.replace(/\b(dash|hyphen)\b/gi, ' - ');
  text = text.replace(/\b(equal to|equals)\b/gi, ' = ');

  // Mathematical & KaTeX shortcuts spoken out loud
  text = text.replace(/\b(fraction a by b|fraction a over b)\b/gi, ' $\\frac{a}{b}$ ');
  text = text.replace(/\b(summation)\b/gi, ' $\\sum$ ');
  text = text.replace(/\b(integral a to b)\b/gi, ' $\\int_{a}^{b} f(x) \\, dx$ ');
  text = text.replace(/\b(integral)\b/gi, ' $\\int$ ');
  text = text.replace(/\b(theta)\b/gi, ' $\\theta$ ');
  text = text.replace(/\b(lambda)\b/gi, ' $\\lambda$ ');
  text = text.replace(/\b(sigma)\b/gi, ' $\\sigma$ ');
  text = text.replace(/\b(alpha)\b/gi, ' $\\alpha$ ');
  text = text.replace(/\b(beta)\b/gi, ' $\\beta$ ');
  text = text.replace(/\b(delta)\b/gi, ' $\\Delta$ ');
  text = text.replace(/\b(pi)\b/gi, ' $\\pi$ ');
  text = text.replace(/\b(infinity)\b/gi, ' $\\infty$ ');

  return text;
}

function insertVoiceTextAtCursor(textToInsert) {
  const targetId = isFullscreenPdf ? 'fs-notes-editor' : 'ws-notes-editor';
  const editor = document.getElementById(targetId);
  if (!editor) return;

  const start = editor.selectionStart ?? editor.value.length;
  const end = editor.selectionEnd ?? editor.value.length;
  const currentVal = editor.value || '';

  // Ensure natural spacing between consecutive spoken phrases
  let prefix = '';
  if (start > 0) {
    const prevChar = currentVal[start - 1];
    if (prevChar !== ' ' && prevChar !== '\n' && prevChar !== '\t') {
      prefix = ' ';
    }
  }

  const cleanInsertion = prefix + textToInsert.trimStart();
  editor.value = currentVal.substring(0, start) + cleanInsertion + currentVal.substring(end);
  
  const newPos = start + cleanInsertion.length;
  editor.selectionStart = newPos;
  editor.selectionEnd = newPos;

  // Auto-sync editors and save to SQLite
  if (isFullscreenPdf) {
    syncFsNotesToMain();
  } else {
    const fsEditor = document.getElementById('fs-notes-editor');
    if (fsEditor) fsEditor.value = editor.value;
    debounceAutoSave();
  }
}

// ============================================================================
// EYE-CARE COMFORT STUDIO, 20-20-20 REST GUARDIAN & "SUNO & LIKHO" ENGINE
// ============================================================================

const EYE_CARE_STORAGE_KEY = 'studybuddy_eyecare';
const EYE_PDF_FILTERS = [
  { id: 'none', icon: '☀️', shortLabel: 'Orig', cssClass: 'pdf-filter-none' },
  { id: 'warm', icon: '📜', shortLabel: 'Warm', cssClass: 'pdf-filter-warm' },
  { id: 'dark', icon: '🌙', shortLabel: 'Dark', cssClass: 'pdf-filter-dark' },
  { id: 'green', icon: '🌿', shortLabel: 'E-Ink', cssClass: 'pdf-filter-green' }
];
const SUNO_SPEED_PRESETS = [
  { rate: 0.78, label: '0.78x Write' },
  { rate: 0.90, label: '0.90x Med' },
  { rate: 1.05, label: '1.05x Fast' },
  { rate: 0.65, label: '0.65x Slow' }
];

let eyeCareState = {
  pdfFilter: 'none',
  amberLevel: 0,
  dimLevel: 100,
  restGuardianEnabled: false,
  sharpnessScale: 2.25, // 1.5 (Normal), 2.0 (Crisp HD), 2.5 (Ultra Retina)
  contrastBoost: 115    // 100% to 145% contrast enhancement (115% vector smooth default)
};

function getPdfOutputScale() {
  const dpr = window.devicePixelRatio || 1;
  const chosenClarity = (eyeCareState && eyeCareState.sharpnessScale) ? eyeCareState.sharpnessScale : 2.25;
  return Math.max(dpr, chosenClarity);
}

let eyeGuardianIntervalId = null;
let eyeGuardianSecondsLeft = 20 * 60;
let eyeBreakCountdownId = null;
let eyeBreakSecondsLeft = 20;

let sunoChunks = [];
let sunoChunkIndex = 0;
let sunoIsPlaying = false;
let sunoIsPaused = false;
let sunoActiveSource = null;
let sunoSpeedIdx = 0;
let sunoPauseTimerId = null;
let sunoEmptyMsgTimerId = null;

function loadEyeCarePrefs() {
  try {
    const saved = localStorage.getItem(EYE_CARE_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        eyeCareState.pdfFilter = EYE_PDF_FILTERS.some(f => f.id === parsed.pdfFilter) ? parsed.pdfFilter : 'none';
        eyeCareState.amberLevel = Math.max(0, Math.min(45, Number(parsed.amberLevel) || 0));
        eyeCareState.dimLevel = Math.max(60, Math.min(100, Number(parsed.dimLevel) || 100));
        eyeCareState.restGuardianEnabled = Boolean(parsed.restGuardianEnabled);
        if (parsed.sharpnessScale) {
          eyeCareState.sharpnessScale = Math.max(1.25, Math.min(3.0, Number(parsed.sharpnessScale) || 2.25));
        }
        if (parsed.contrastBoost) {
          eyeCareState.contrastBoost = Math.max(100, Math.min(145, Number(parsed.contrastBoost) || 115));
        }
      }
    }
  } catch (err) {
    // Ignore storage parse issues
  }
  document.documentElement.style.setProperty('--pdf-contrast-boost', (eyeCareState.contrastBoost / 100).toFixed(2));
  applyEyeCareSettings();
  updateSharpnessUI();
  if (eyeCareState.restGuardianEnabled) {
    startEyeRestGuardianTimer();
  } else {
    updateEyeGuardianUI();
  }
}

function saveEyeCarePrefs() {
  try {
    localStorage.setItem(EYE_CARE_STORAGE_KEY, JSON.stringify(eyeCareState));
  } catch (err) {
    // Ignore storage quota issues
  }
}

function applyEyeCareSettings() {
  // 1. Apply PDF filter class to normal, fullscreen, and continuous scroll canvases
  const canvases = [
    document.getElementById('pdf-page-canvas'),
    document.getElementById('fs-page-canvas'),
    ...document.querySelectorAll('.pdf-scroll-canvas')
  ];
  const activeMeta = EYE_PDF_FILTERS.find(f => f.id === eyeCareState.pdfFilter) || EYE_PDF_FILTERS[0];
  canvases.forEach(canvas => {
    if (!canvas) return;
    EYE_PDF_FILTERS.forEach(f => canvas.classList.remove(f.cssClass));
    canvas.classList.add(activeMeta.cssClass);
  });

  // Sync workspace & modal filter button highlights
  EYE_PDF_FILTERS.forEach(f => {
    const isActive = f.id === activeMeta.id;
    const wsBtn = document.getElementById(`ws-ef-${f.id}`);
    if (wsBtn) {
      wsBtn.classList.toggle('bg-amber-500/20', isActive);
      wsBtn.classList.toggle('text-amber-300', isActive);
      wsBtn.classList.toggle('border-amber-500/50', isActive);
      wsBtn.classList.toggle('text-zinc-400', !isActive);
    }
    const mcBtn = document.getElementById(`mc-ef-${f.id}`);
    if (mcBtn) {
      mcBtn.classList.toggle('border-amber-400', isActive);
      mcBtn.classList.toggle('bg-amber-500/10', isActive);
      mcBtn.classList.toggle('ring-1', isActive);
      mcBtn.classList.toggle('ring-amber-400/40', isActive);
      mcBtn.classList.toggle('border-zinc-800', !isActive);
    }
  });

  const fsIcon = document.getElementById('fs-eyecare-icon');
  const fsLabel = document.getElementById('fs-eyecare-label');
  if (fsIcon) fsIcon.textContent = activeMeta.icon;
  if (fsLabel) fsLabel.textContent = activeMeta.shortLabel;

  // 2. Apply Blue-Light Amber Shield Overlay
  const amberEl = document.getElementById('eye-shield-amber');
  if (amberEl) {
    amberEl.style.opacity = (eyeCareState.amberLevel / 100).toFixed(2);
  }
  const amberSlider = document.getElementById('slider-eyecare-amber');
  const amberLabel = document.getElementById('label-eyecare-amber');
  if (amberSlider) amberSlider.value = eyeCareState.amberLevel;
  if (amberLabel) amberLabel.textContent = `${eyeCareState.amberLevel}%`;

  // 3. Apply Screen Brightness Dimmer Overlay
  const dimEl = document.getElementById('eye-shield-dimmer');
  if (dimEl) {
    dimEl.style.opacity = ((100 - eyeCareState.dimLevel) / 100).toFixed(2);
  }
  const dimSlider = document.getElementById('slider-eyecare-dim');
  const dimLabel = document.getElementById('label-eyecare-dim');
  if (dimSlider) dimSlider.value = eyeCareState.dimLevel;
  if (dimLabel) dimLabel.textContent = `${eyeCareState.dimLevel}%`;

  // 4. Subtle glow on HUD & FS Eye-Care buttons when any protection is active
  const anyActive = (
    eyeCareState.pdfFilter !== 'none' ||
    eyeCareState.amberLevel > 0 ||
    eyeCareState.dimLevel < 100 ||
    eyeCareState.restGuardianEnabled
  );
  const hudBtn = document.getElementById('hud-eyecare-btn');
  if (hudBtn) {
    hudBtn.classList.toggle('border-amber-500/60', anyActive);
    hudBtn.classList.toggle('bg-amber-950/30', anyActive);
  }
  const fsSettingsBtn = document.getElementById('fs-eyecare-settings-btn');
  if (fsSettingsBtn) {
    fsSettingsBtn.classList.toggle('border-amber-500/60', anyActive);
    fsSettingsBtn.classList.toggle('bg-amber-950/30', anyActive);
  }
}

function setPdfEyeFilter(filterId) {
  if (!EYE_PDF_FILTERS.some(f => f.id === filterId)) return;
  eyeCareState.pdfFilter = filterId;
  applyEyeCareSettings();
  saveEyeCarePrefs();
}

function cyclePdfEyeFilter() {
  const idx = EYE_PDF_FILTERS.findIndex(f => f.id === eyeCareState.pdfFilter);
  const next = EYE_PDF_FILTERS[(idx + 1) % EYE_PDF_FILTERS.length];
  setPdfEyeFilter(next.id);
}

function updateBlueLightAmber(val) {
  eyeCareState.amberLevel = Math.max(0, Math.min(45, parseInt(val, 10) || 0));
  applyEyeCareSettings();
  saveEyeCarePrefs();
}

function updateScreenDimmer(val) {
  const parsed = parseInt(val, 10);
  eyeCareState.dimLevel = Math.max(60, Math.min(100, Number.isNaN(parsed) ? 100 : parsed));
  applyEyeCareSettings();
  saveEyeCarePrefs();
}

function toggleEyeCareModal(forceState) {
  const modal = document.getElementById('modal-eyecare');
  if (!modal) return;
  const shouldOpen = typeof forceState === 'boolean' ? forceState : modal.classList.contains('hidden');
  if (shouldOpen) {
    applyEyeCareSettings();
    updateEyeGuardianUI();
    updateSharpnessUI();
    modal.classList.remove('hidden');
    if (window.lucide) lucide.createIcons();
  } else {
    modal.classList.add('hidden');
  }
}

function updateSharpnessUI() {
  const scale = eyeCareState.sharpnessScale || 2.25;
  const labelText = scale >= 2.4 ? '2.5x HD' : (scale >= 1.9 ? '2.0x HD' : '1.5x');
  
  const wsLabel = document.getElementById('ws-label-sharpness');
  if (wsLabel) wsLabel.textContent = labelText;
  
  const fsLabel = document.getElementById('fs-label-sharpness');
  if (fsLabel) fsLabel.textContent = labelText;

  const modalLabel = document.getElementById('label-eyecare-sharpness');
  if (modalLabel) modalLabel.textContent = `${scale.toFixed(2).replace(/\.00$/, '')}x ${scale >= 2.4 ? 'Ultra' : (scale >= 1.9 ? 'Crisp' : 'Normal')}`;

  [1.5, 2.0, 2.5].forEach(val => {
    const key = String(val).replace('.', '');
    const btn = document.getElementById(`btn-sharpness-${key}`);
    if (btn) {
      const isSel = Math.abs(scale - val) < 0.2;
      btn.classList.toggle('border-indigo-500', isSel);
      btn.classList.toggle('bg-indigo-950/40', isSel);
      btn.classList.toggle('ring-1', isSel);
      btn.classList.toggle('ring-indigo-500/40', isSel);
      btn.classList.toggle('border-zinc-800', !isSel);
      btn.classList.toggle('bg-zinc-900', !isSel);
    }
  });

  const contrastSlider = document.getElementById('slider-eyecare-contrast');
  const contrastLabel = document.getElementById('label-eyecare-contrast');
  if (contrastSlider) contrastSlider.value = eyeCareState.contrastBoost;
  if (contrastLabel) contrastLabel.textContent = `${eyeCareState.contrastBoost}%`;
}

function renderPdfPage(pageNum) {
  return renderVisualPdfPage(currentPdfUrl, pageNum || currentPageNumber);
}

function setPdfSharpness(scale) {
  eyeCareState.sharpnessScale = Math.max(1.25, Math.min(3.0, Number(scale) || 2.25));
  saveEyeCarePrefs();
  updateSharpnessUI();
  if (currentPdfDoc) {
    if (typeof isFullscreenPdf !== 'undefined' && isFullscreenPdf) {
      renderFullscreenPdfPage();
    } else {
      renderVisualPdfPage(currentPdfUrl, currentPageNumber);
    }
  }
}

function cyclePdfSharpness() {
  const cur = eyeCareState.sharpnessScale || 2.25;
  let next = 2.5;
  if (cur >= 2.3) next = 1.5;
  else if (cur < 1.8) next = 2.0;
  else next = 2.5;
  setPdfSharpness(next);
}

function updateTextContrast(val) {
  const num = Math.max(100, Math.min(145, parseInt(val, 10) || 115));
  eyeCareState.contrastBoost = num;
  const factor = (num / 100).toFixed(2);
  document.documentElement.style.setProperty('--pdf-contrast-boost', factor);
  const contrastSlider = document.getElementById('slider-eyecare-contrast');
  const contrastLabel = document.getElementById('label-eyecare-contrast');
  if (contrastSlider) contrastSlider.value = num;
  if (contrastLabel) contrastLabel.textContent = `${num}%`;
  saveEyeCarePrefs();
}

function resetEyeCareDefaults() {
  eyeCareState.pdfFilter = 'none';
  eyeCareState.amberLevel = 0;
  eyeCareState.dimLevel = 100;
  eyeCareState.restGuardianEnabled = false;
  eyeCareState.sharpnessScale = 2.25;
  eyeCareState.contrastBoost = 130;
  if (eyeGuardianIntervalId) {
    clearInterval(eyeGuardianIntervalId);
    eyeGuardianIntervalId = null;
  }
  eyeGuardianSecondsLeft = 20 * 60;
  document.documentElement.style.setProperty('--pdf-contrast-boost', '1.30');
  applyEyeCareSettings();
  updateEyeGuardianUI();
  updateSharpnessUI();
  saveEyeCarePrefs();
  if (currentPdfDoc) {
    if (typeof isFullscreenPdf !== 'undefined' && isFullscreenPdf) {
      renderFullscreenPdfPage();
    } else {
      renderPdfPage(currentPageNumber);
    }
  }
}

// ----------------------------------------------------------------------------
// 20-20-20 Eye-Rest Guardian & Soothing Web Audio Bell
// ----------------------------------------------------------------------------
function playSoothingEyeChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [528, 660];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.22);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + idx * 0.22 + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + idx * 0.22 + 1.1);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.22);
      osc.stop(ctx.currentTime + idx * 0.22 + 1.15);
    });
    setTimeout(() => {
      try { ctx.close(); } catch (_) {}
    }, 1800);
  } catch (err) {
    // Ignore audio context autoplay policies
  }
}

function formatMMSS(totalSec) {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateEyeGuardianUI() {
  const btn = document.getElementById('btn-eyecare-guardian');
  const badge = document.getElementById('label-eyecare-countdown');
  if (eyeCareState.restGuardianEnabled) {
    if (btn) {
      btn.textContent = '⏸ Pause 20m';
      btn.classList.remove('bg-emerald-600', 'hover:bg-emerald-500');
      btn.classList.add('bg-amber-600', 'hover:bg-amber-500');
    }
    if (badge) {
      badge.textContent = `Next break ${formatMMSS(eyeGuardianSecondsLeft)}`;
      badge.className = 'text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-950/70 text-emerald-300 border border-emerald-700/50';
    }
  } else {
    if (btn) {
      btn.textContent = 'Enable 20m';
      btn.classList.remove('bg-amber-600', 'hover:bg-amber-500');
      btn.classList.add('bg-emerald-600', 'hover:bg-emerald-500');
    }
    if (badge) {
      badge.textContent = 'Off';
      badge.className = 'text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 text-zinc-400 border border-zinc-800';
    }
  }
}

function startEyeRestGuardianTimer() {
  if (eyeGuardianIntervalId) clearInterval(eyeGuardianIntervalId);
  eyeGuardianSecondsLeft = 20 * 60;
  updateEyeGuardianUI();
  eyeGuardianIntervalId = setInterval(() => {
    if (!eyeCareState.restGuardianEnabled) return;
    eyeGuardianSecondsLeft -= 1;
    if (eyeGuardianSecondsLeft <= 0) {
      eyeGuardianSecondsLeft = 20 * 60;
      triggerEyeRestBreak();
    }
    updateEyeGuardianUI();
  }, 1000);
}

function toggleEyeRestGuardian() {
  eyeCareState.restGuardianEnabled = !eyeCareState.restGuardianEnabled;
  if (eyeCareState.restGuardianEnabled) {
    startEyeRestGuardianTimer();
  } else if (eyeGuardianIntervalId) {
    clearInterval(eyeGuardianIntervalId);
    eyeGuardianIntervalId = null;
  }
  updateEyeGuardianUI();
  applyEyeCareSettings();
  saveEyeCarePrefs();
}

function triggerEyeRestBreak() {
  const overlay = document.getElementById('modal-eye-rest-break');
  const secEl = document.getElementById('eye-rest-seconds');
  const progEl = document.getElementById('eye-rest-progress');
  if (!overlay) return;

  playSoothingEyeChime();
  eyeBreakSecondsLeft = 20;
  if (secEl) secEl.textContent = '20s';
  if (progEl) progEl.style.width = '100%';
  overlay.classList.remove('hidden');

  if (eyeBreakCountdownId) clearInterval(eyeBreakCountdownId);
  eyeBreakCountdownId = setInterval(() => {
    eyeBreakSecondsLeft -= 1;
    if (secEl) secEl.textContent = `${Math.max(0, eyeBreakSecondsLeft)}s`;
    if (progEl) progEl.style.width = `${Math.max(0, (eyeBreakSecondsLeft / 20) * 100)}%`;
    if (eyeBreakSecondsLeft <= 0) {
      playSoothingEyeChime();
      dismissEyeRestBreak();
    }
  }, 1000);
}

function dismissEyeRestBreak() {
  if (eyeBreakCountdownId) {
    clearInterval(eyeBreakCountdownId);
    eyeBreakCountdownId = null;
  }
  const overlay = document.getElementById('modal-eye-rest-break');
  if (overlay) overlay.classList.add('hidden');
}

// ----------------------------------------------------------------------------
// "Suno & Likho" Screen-Free Native Handwriting Dictation (Zero Tokens)
// ----------------------------------------------------------------------------
function cleanTextForHandwritingSpeech(rawText) {
  return (rawText || '')
    .replace(/```[\s\S]*?```/g, ' Code snippet. ')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, 'Point: ')
    .replace(/\$\$([\s\S]*?)\$\$/g, ' Formula: $1. ')
    .replace(/\$([^$]+)\$/g, ' $1 ')
    .replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1')
    .replace(/[|>~#_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSpeechChunks(cleanText) {
  const rawParts = cleanText.split(/(?<=[.!?:;])\s+|\n+/);
  const chunks = [];
  rawParts.forEach(part => {
    const trimmed = part.trim();
    if (!trimmed) return;
    if (trimmed.length <= 170) {
      chunks.push(trimmed);
    } else {
      const words = trimmed.split(' ');
      let buf = '';
      words.forEach(w => {
        if ((buf + ' ' + w).trim().length > 160) {
          if (buf.trim()) chunks.push(buf.trim());
          buf = w;
        } else {
          buf = buf ? `${buf} ${w}` : w;
        }
      });
      if (buf.trim()) chunks.push(buf.trim());
    }
  });
  return chunks;
}

function getSunoSourceText(source) {
  if (source === 'ai') {
    if (typeof currentAiAnswerText === 'string' && currentAiAnswerText.trim()) {
      return currentAiAnswerText;
    }
    const fsAi = document.getElementById('fs-ai-answer-content');
    const wsAi = document.getElementById('ai-answer-content');
    return (fsAi?.innerText || wsAi?.innerText || '').trim();
  }
  const fsNotes = document.getElementById('fs-notes-editor');
  const wsNotes = document.getElementById('ws-notes-editor');
  if (typeof isFullscreenPdf !== 'undefined' && isFullscreenPdf && fsNotes?.value?.trim()) {
    return fsNotes.value;
  }
  return (wsNotes?.value || fsNotes?.value || '').trim();
}

function updateSunoButtonsUI() {
  const speedMeta = SUNO_SPEED_PRESETS[sunoSpeedIdx] || SUNO_SPEED_PRESETS[0];
  const speedBtn = document.getElementById('btn-suno-speed');
  if (speedBtn) speedBtn.textContent = speedMeta.label;

  const pauseBtn = document.getElementById('btn-suno-pause');
  if (pauseBtn) pauseBtn.textContent = sunoIsPaused ? '▶ Resume' : '⏸ Pause';

  const dot = document.getElementById('suno-pulse-dot');
  if (dot) dot.classList.toggle('animate-pulse', sunoIsPlaying && !sunoIsPaused);

  const badge = document.getElementById('suno-source-badge');
  if (badge) badge.textContent = sunoActiveSource === 'ai' ? 'AI Answer' : 'Notes';
}

function speakNextSunoChunk() {
  if (!sunoIsPlaying || sunoIsPaused) return;
  if (sunoChunkIndex >= sunoChunks.length) {
    stopSunoLikho();
    return;
  }
  const chunk = sunoChunks[sunoChunkIndex];
  const preview = document.getElementById('suno-likho-preview');
  if (preview) {
    preview.textContent = `[${sunoChunkIndex + 1}/${sunoChunks.length}] ${chunk}`;
  }

  if (!('speechSynthesis' in window)) {
    // Graceful fallback if speechSynthesis API unavailable
    return;
  }

  const utter = new SpeechSynthesisUtterance(chunk);
  const speedMeta = SUNO_SPEED_PRESETS[sunoSpeedIdx] || SUNO_SPEED_PRESETS[0];
  utter.rate = speedMeta.rate;
  utter.pitch = 1.0;

  const preferredLang = (typeof voiceRecognitionLang !== 'undefined' && voiceRecognitionLang) ? voiceRecognitionLang : 'en-IN';
  utter.lang = preferredLang;
  const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
  if (voices.length) {
    const match = voices.find(v => v.lang && v.lang.toLowerCase().startsWith(preferredLang.toLowerCase().slice(0, 2)));
    if (match) utter.voice = match;
  }

  utter.onend = () => {
    if (!sunoIsPlaying || sunoIsPaused) return;
    sunoChunkIndex += 1;
    // Brief natural pen-writing pause between clauses
    sunoPauseTimerId = setTimeout(speakNextSunoChunk, 380);
  };
  utter.onerror = () => {
    if (!sunoIsPlaying || sunoIsPaused) return;
    sunoChunkIndex += 1;
    sunoPauseTimerId = setTimeout(speakNextSunoChunk, 200);
  };

  window.speechSynthesis.speak(utter);
}

function toggleSunoLikho(source) {
  const targetSource = source === 'ai' ? 'ai' : 'notes';
  if (sunoEmptyMsgTimerId) {
    clearTimeout(sunoEmptyMsgTimerId);
    sunoEmptyMsgTimerId = null;
  }

  if (sunoIsPlaying && sunoActiveSource === targetSource) {
    stopSunoLikho();
    return;
  }

  stopSunoLikho();
  const raw = getSunoSourceText(targetSource);
  const clean = cleanTextForHandwritingSpeech(raw);
  const bar = document.getElementById('suno-likho-bar');
  const preview = document.getElementById('suno-likho-preview');

  if (!clean) {
    sunoActiveSource = targetSource;
    updateSunoButtonsUI();
    if (bar) bar.classList.remove('hidden');
    if (preview) {
      preview.textContent = targetSource === 'ai'
        ? 'AI Answer khali hai — pahle Snip Solve karo ya text likho.'
        : 'Answer Pad khali hai — pahle notes likho ya AI se insert karo.';
    }
    sunoEmptyMsgTimerId = setTimeout(() => {
      if (!sunoIsPlaying && bar) bar.classList.add('hidden');
    }, 2600);
    return;
  }

  sunoChunks = splitSpeechChunks(clean);
  sunoChunkIndex = 0;
  sunoActiveSource = targetSource;
  sunoIsPlaying = true;
  sunoIsPaused = false;
  if (bar) bar.classList.remove('hidden');
  updateSunoButtonsUI();
  speakNextSunoChunk();
}

function stopSunoLikho() {
  sunoIsPlaying = false;
  sunoIsPaused = false;
  if (sunoPauseTimerId) {
    clearTimeout(sunoPauseTimerId);
    sunoPauseTimerId = null;
  }
  try {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  } catch (_) {}
  const bar = document.getElementById('suno-likho-bar');
  if (bar) bar.classList.add('hidden');
}

function pauseResumeSuno() {
  if (!sunoIsPlaying) return;
  if (sunoIsPaused) {
    sunoIsPaused = false;
    updateSunoButtonsUI();
    try {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch (_) {}
    speakNextSunoChunk();
  } else {
    sunoIsPaused = true;
    if (sunoPauseTimerId) {
      clearTimeout(sunoPauseTimerId);
      sunoPauseTimerId = null;
    }
    try {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch (_) {}
    updateSunoButtonsUI();
  }
}

function cycleSunoSpeed() {
  sunoSpeedIdx = (sunoSpeedIdx + 1) % SUNO_SPEED_PRESETS.length;
  updateSunoButtonsUI();
  if (sunoIsPlaying && !sunoIsPaused) {
    if (sunoPauseTimerId) {
      clearTimeout(sunoPauseTimerId);
      sunoPauseTimerId = null;
    }
    try {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch (_) {}
    speakNextSunoChunk();
  }
}

// ============================================================================
// 4K AI PAGE ENHANCER & GEMINI DOCUMENT CLEANER ENGINE
// ============================================================================

let enhancedPagesCache = {}; // { [pageNum]: { image: 'data:image/...', transcription: '...', resolution: '...' } }
let showOriginalPages = {};  // { [pageNum]: boolean }
let lastEnhancedPageNum = null;
window.enhancedPagesCache = enhancedPagesCache;
window.showOriginalPages = showOriginalPages;

async function capturePdfPage4K(pageNum) {
  if (!currentPdfDoc) return null;
  const page = await currentPdfDoc.getPage(pageNum);
  const unscaledViewport = page.getViewport({ scale: 1.0 });
  // Scale to 4K resolution (max dimension ~3200-3840px)
  const targetMaxDim = 3200;
  const scale = Math.min(4.5, Math.max(2.2, targetMaxDim / Math.max(unscaledViewport.width, unscaledViewport.height)));
  const viewport = page.getViewport({ scale: scale });

  const offCanvas = document.createElement('canvas');
  offCanvas.width = Math.floor(viewport.width);
  offCanvas.height = Math.floor(viewport.height);
  const ctx = offCanvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, offCanvas.width, offCanvas.height);

  await page.render({
    canvasContext: ctx,
    viewport: viewport
  }).promise;

  return offCanvas.toDataURL('image/jpeg', 0.92);
}

function updateEnhancedBadges(pageNum, isEnhanced) {
  const wsBadge = document.getElementById('ws-enhanced-indicator');
  const fsBadge = document.getElementById('fs-enhanced-indicator');
  const isShowingOriginal = Boolean(showOriginalPages[pageNum]);

  if (wsBadge) {
    wsBadge.classList.toggle('hidden', !enhancedPagesCache[pageNum]);
    const btn = document.getElementById('ws-btn-toggle-enhanced');
    if (btn) btn.textContent = isShowingOriginal ? 'Show 4K' : 'Original';
  }
  if (fsBadge) {
    fsBadge.classList.toggle('hidden', !enhancedPagesCache[pageNum]);
    const btn = document.getElementById('fs-btn-toggle-enhanced');
    if (btn) btn.textContent = isShowingOriginal ? '4K' : 'Orig';
  }
}

function toggleOriginalVsEnhanced() {
  const pageNum = currentPageNumber;
  if (!enhancedPagesCache[pageNum]) return;
  showOriginalPages[pageNum] = !showOriginalPages[pageNum];

  if (typeof isFullscreenPdf !== 'undefined' && isFullscreenPdf) {
    renderFullscreenPdfPage();
  } else {
    renderVisualPdfPage(currentPdfUrl, pageNum);
  }
}

function openEnhancePageModal() {
  const modal = document.getElementById('modal-ai-enhance');
  if (!modal) return;

  const curNum = currentPageNumber;
  const nextNum = Math.min(totalPages || 55, curNum + 1);

  const curLabels = document.querySelectorAll('.cur-pg-num-disp');
  curLabels.forEach(el => el.textContent = curNum);

  const nextLabels = document.querySelectorAll('.next-pg-num-disp');
  nextLabels.forEach(el => el.textContent = nextNum);

  const modalCurPage = document.getElementById('enhance-modal-cur-page');
  if (modalCurPage) modalCurPage.textContent = curNum;

  const modalTotal = document.getElementById('enhance-modal-total-pages');
  if (modalTotal) modalTotal.textContent = totalPages || 55;

  const customInput = document.getElementById('input-custom-enhance-page');
  if (customInput) customInput.value = nextNum;

  // If current page is already enhanced in cache, show it in result card
  if (enhancedPagesCache[curNum]) {
    displayEnhancedResult(curNum, enhancedPagesCache[curNum]);
  } else {
    const resultCard = document.getElementById('enhance-result-card');
    if (resultCard) resultCard.classList.add('hidden');
    const progCard = document.getElementById('enhance-progress-card');
    if (progCard) progCard.classList.add('hidden');
  }

  modal.classList.remove('hidden');
  if (window.lucide) lucide.createIcons();
}

function closeEnhancePageModal() {
  const modal = document.getElementById('modal-ai-enhance');
  if (modal) modal.classList.add('hidden');
}

function switchEnhanceTab(tab) {
  const paneVisual = document.getElementById('pane-enhance-visual');
  const paneText = document.getElementById('pane-enhance-text');
  const btnVisual = document.getElementById('btn-tab-enhance-visual');
  const btnText = document.getElementById('btn-tab-enhance-text');

  if (tab === 'visual') {
    if (paneVisual) paneVisual.classList.remove('hidden');
    if (paneText) paneText.classList.add('hidden');
    if (btnVisual) {
      btnVisual.className = 'px-2.5 py-1 rounded text-xs font-semibold bg-violet-600 text-white transition';
    }
    if (btnText) {
      btnText.className = 'px-2.5 py-1 rounded text-xs font-semibold text-zinc-400 hover:text-white transition';
    }
  } else {
    if (paneVisual) paneVisual.classList.add('hidden');
    if (paneText) paneText.classList.remove('hidden');
    if (btnVisual) {
      btnVisual.className = 'px-2.5 py-1 rounded text-xs font-semibold text-zinc-400 hover:text-white transition';
    }
    if (btnText) {
      btnText.className = 'px-2.5 py-1 rounded text-xs font-semibold bg-violet-600 text-white transition';
    }
  }
}

function displayEnhancedResult(pageNum, data) {
  lastEnhancedPageNum = pageNum;
  const resultCard = document.getElementById('enhance-result-card');
  const progCard = document.getElementById('enhance-progress-card');
  if (progCard) progCard.classList.add('hidden');

  if (!resultCard) return;
  resultCard.classList.remove('hidden');

  const pageLabel = document.getElementById('enhance-result-page-num');
  if (pageLabel) pageLabel.textContent = pageNum;

  const resLabel = document.getElementById('enhance-result-resolution');
  if (resLabel) resLabel.textContent = data.resolution || '4K Ultra HD';

  const previewImg = document.getElementById('enhance-preview-img');
  if (previewImg) previewImg.src = data.image;

  const textContainer = document.getElementById('enhance-transcription-content');
  if (textContainer) {
    if (window.marked && typeof marked.parse === 'function') {
      textContainer.innerHTML = marked.parse(data.transcription || 'No transcription available.');
    } else {
      textContainer.innerText = data.transcription || 'No transcription available.';
    }
    if (window.renderMathInElement && typeof renderMathInElement === 'function') {
      try {
        renderMathInElement(textContainer, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '$', right: '$', display: false }
          ]
        });
      } catch (_) {}
    }
  }

  switchEnhanceTab('visual');
  if (window.lucide) lucide.createIcons();
}

async function triggerPageEnhance(targetType) {
  let targetPageNum = currentPageNumber;
  if (targetType === 'next') {
    targetPageNum = Math.min(totalPages || 55, currentPageNumber + 1);
  } else if (targetType === 'custom') {
    const val = parseInt(document.getElementById('input-custom-enhance-page').value, 10);
    targetPageNum = Math.max(1, Math.min(totalPages || 55, isNaN(val) ? currentPageNumber : val));
  }

  const progCard = document.getElementById('enhance-progress-card');
  const resultCard = document.getElementById('enhance-result-card');
  const statusTitle = document.getElementById('enhance-status-title');
  const statusDesc = document.getElementById('enhance-status-desc');
  const stepBadge = document.getElementById('enhance-step-badge');
  const progressBar = document.getElementById('enhance-progress-bar');

  if (resultCard) resultCard.classList.add('hidden');
  if (progCard) progCard.classList.remove('hidden');

  try {
    // Step 1: Render 4K offscreen canvas
    if (statusTitle) statusTitle.textContent = `Enhancing Page ${targetPageNum} in 4K...`;
    if (statusDesc) statusDesc.textContent = 'Rendering 4K ultra-resolution buffer from PDF.js...';
    if (stepBadge) stepBadge.textContent = 'Step 1/3';
    if (progressBar) progressBar.style.width = '35%';

    const b64 = await capturePdfPage4K(targetPageNum);
    if (!b64) throw new Error('Failed to capture page from PDF document.');

    // Step 2 & 3: Call backend enhance API
    if (statusDesc) statusDesc.textContent = 'PIL 4K contrast sharpening & Gemini Vision AI verifying text/formulas...';
    if (stepBadge) stepBadge.textContent = 'Step 2/3';
    if (progressBar) progressBar.style.width = '75%';

    const resp = await fetch('/api/pdf/enhance-page', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_base64: b64,
        page_number: targetPageNum,
        subject: document.getElementById('fs-subject-pill')?.textContent || 'Engineering'
      })
    });

    if (!resp.ok) {
      const errJson = await resp.json().catch(() => ({}));
      throw new Error(errJson.detail || 'Server error while enhancing page.');
    }

    const data = await resp.json();
    if (progressBar) progressBar.style.width = '100%';

    // Save into enhanced cache
    enhancedPagesCache[targetPageNum] = {
      image: data.enhanced_image_base64,
      transcription: data.transcription,
      resolution: data.resolution
    };
    showOriginalPages[targetPageNum] = false;

    // Display in modal result card
    displayEnhancedResult(targetPageNum, enhancedPagesCache[targetPageNum]);

    // If current page was enhanced, apply to viewer immediately
    if (targetPageNum === currentPageNumber) {
      if (typeof isFullscreenPdf !== 'undefined' && isFullscreenPdf) {
        renderFullscreenPdfPage();
      } else {
        renderVisualPdfPage(currentPdfUrl, targetPageNum);
      }
    } else {
      // Notify student that upcoming page is ready
      if (statusDesc) {
        statusDesc.textContent = `✨ Page ${targetPageNum} 4K ready! Jab aap us page par jaoge, 4K view active milega.`;
      }
    }

  } catch (err) {
    if (progCard) progCard.classList.remove('hidden');
    if (statusTitle) statusTitle.textContent = 'Enhancement Failed';
    if (statusDesc) statusDesc.textContent = err.message || 'Error occurred';
    if (progressBar) progressBar.style.width = '10%';
  }
}

function applyEnhancedToCurrentViewer() {
  if (lastEnhancedPageNum) {
    if (lastEnhancedPageNum !== currentPageNumber) {
      jumpToPage(lastEnhancedPageNum);
    } else {
      showOriginalPages[lastEnhancedPageNum] = false;
      if (typeof isFullscreenPdf !== 'undefined' && isFullscreenPdf) {
        renderFullscreenPdfPage();
      } else {
        renderVisualPdfPage(currentPdfUrl, lastEnhancedPageNum);
      }
    }
  }
  closeEnhancePageModal();
}

function insertEnhancedTranscriptionToNotes() {
  const pageNum = lastEnhancedPageNum || currentPageNumber;
  const data = enhancedPagesCache[pageNum];
  if (!data || !data.transcription) return;

  const notesEditor = (typeof isFullscreenPdf !== 'undefined' && isFullscreenPdf)
    ? document.getElementById('fs-notes-editor')
    : document.getElementById('ws-notes-editor');

  if (notesEditor) {
    const formatted = `\n\n---\n### 📄 Page ${pageNum} Cleaned Content:\n${data.transcription}\n---\n`;
    notesEditor.value = (notesEditor.value + formatted).trimStart();
    debounceAutoSave();
    const btn = document.getElementById('btn-insert-enhanced');
    if (btn) {
      const origText = btn.innerHTML;
      btn.innerHTML = '<span>✓ Inserted!</span>';
      setTimeout(() => { btn.innerHTML = origText; }, 2000);
    }
  }
}

// ----------------------------------------------------------------------------
// Telegram Unlimited Cloud Storage Vault
// ----------------------------------------------------------------------------
async function loadTelegramStatus() {
  try {
    const resp = await fetch('/api/telegram/status');
    if (!resp.ok) return;
    const data = await resp.json();

    const dot = document.getElementById('tg-vault-dot');
    const badge = document.getElementById('tg-vault-badge');
    const hudLabel = document.getElementById('hud-telegram-label');

    const modalDot = document.getElementById('tg-modal-status-dot');
    const modalTitle = document.getElementById('tg-modal-status-title');
    const modalSub = document.getElementById('tg-modal-status-sub');
    const modalSyncBadge = document.getElementById('tg-modal-sync-badge');

    if (data.configured) {
      const botUser = data.bot_info && data.bot_info.username ? `@${data.bot_info.username}` : 'Bot Active';
      if (dot) { dot.classList.remove('bg-zinc-500'); dot.classList.add('bg-emerald-400'); }
      if (badge) { badge.textContent = `${data.total_synced}/${data.total_docs} Synced`; badge.classList.add('text-emerald-300'); }
      if (hudLabel) hudLabel.textContent = `Vault (${data.total_synced}/${data.total_docs})`;

      if (modalDot) { modalDot.classList.remove('bg-zinc-500'); modalDot.classList.add('bg-emerald-400'); }
      if (modalTitle) modalTitle.textContent = `Connected (${botUser})`;
      if (modalSub) modalSub.textContent = `Channel ID: ${data.chat_id_masked} • Auto-backup active`;
      if (modalSyncBadge) modalSyncBadge.textContent = `${data.total_synced} / ${data.total_docs} PDFs Synced`;
    } else {
      if (dot) { dot.classList.remove('bg-emerald-400'); dot.classList.add('bg-zinc-500'); }
      if (badge) { badge.textContent = 'Setup'; badge.classList.remove('text-emerald-300'); }
      if (hudLabel) hudLabel.textContent = 'Cloud Vault';

      if (modalDot) { modalDot.classList.remove('bg-emerald-400'); modalDot.classList.add('bg-zinc-500'); }
      if (modalTitle) modalTitle.textContent = 'Not Connected Yet';
      if (modalSub) modalSub.textContent = 'Paste your Bot Token & Channel Chat ID below';
      if (modalSyncBadge) modalSyncBadge.textContent = `0 / ${data.total_docs || 0} Synced`;
    }
  } catch (err) {
    console.warn('Telegram status fetch failed:', err);
  }
}

function openTelegramModal() {
  const modal = document.getElementById('modal-telegram');
  if (modal) {
    modal.classList.remove('hidden');
    loadTelegramStatus();
    if (window.lucide) lucide.createIcons();
  }
}

function closeTelegramModal() {
  const modal = document.getElementById('modal-telegram');
  if (modal) modal.classList.add('hidden');
}

function showTelegramFeedback(msg, isError = false) {
  const box = document.getElementById('tg-modal-feedback');
  if (!box) return;
  box.textContent = msg;
  box.className = isError
    ? 'text-xs p-2.5 rounded-lg bg-rose-950/60 border border-rose-500/40 text-rose-200'
    : 'text-xs p-2.5 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-emerald-200';
  box.classList.remove('hidden');
}

async function detectTelegramChannel() {
  const token = document.getElementById('input-tg-token')?.value.trim();
  if (!token) {
    showTelegramFeedback('Please paste your Bot Token first!', true);
    return;
  }
  const btn = document.getElementById('btn-tg-detect');
  const origText = btn ? btn.textContent : '';
  if (btn) btn.textContent = 'Searching...';

  try {
    const resp = await fetch('/api/telegram/detect-channel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bot_token: token })
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.detail || 'Detection failed');

    const listBox = document.getElementById('tg-detected-list');
    if (data.channels && data.channels.length > 0) {
      if (listBox) {
        listBox.innerHTML = '<div class="text-[10px] text-sky-300 font-bold mb-1">Detected Channels (Click to select):</div>' +
          data.channels.map(ch => `
            <button onclick="document.getElementById('input-tg-chat-id').value='${ch.chat_id}'; showTelegramFeedback('Selected channel: ${ch.title} (${ch.chat_id})')" class="w-full text-left px-2.5 py-1.5 rounded bg-zinc-900 hover:bg-sky-900/40 border border-zinc-800 text-xs flex items-center justify-between transition">
              <span class="text-white font-semibold">${ch.title} <span class="text-zinc-500 text-[10px]">(${ch.type})</span></span>
              <span class="font-mono text-sky-300 text-[11px]">${ch.chat_id}</span>
            </button>
          `).join('');
        listBox.classList.remove('hidden');
      }
      if (data.channels.length === 1) {
        document.getElementById('input-tg-chat-id').value = data.channels[0].chat_id;
      }
      showTelegramFeedback(`Found ${data.channels.length} channel(s)! Click Connect & Test below.`);
    } else {
      showTelegramFeedback('No recent messages seen! Send "hi" inside your Private Channel (with the bot as Admin) and click Auto-Detect again.', true);
    }
  } catch (err) {
    showTelegramFeedback(err.message || 'Auto-detect error', true);
  } finally {
    if (btn) btn.textContent = origText;
  }
}

async function saveTelegramConfig() {
  const token = document.getElementById('input-tg-token')?.value.trim();
  const chatId = document.getElementById('input-tg-chat-id')?.value.trim();
  if (!token || !chatId) {
    showTelegramFeedback('Both Bot Token and Channel Chat ID are required.', true);
    return;
  }
  const btn = document.getElementById('btn-tg-connect');
  const orig = btn ? btn.innerHTML : '';
  if (btn) btn.textContent = 'Testing & Connecting...';

  try {
    const resp = await fetch('/api/telegram/configure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bot_token: token, chat_id: chatId })
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.detail || 'Configuration failed');

    showTelegramFeedback(`✅ ${data.message} Check your Telegram channel for the confirmation message!`);
    await loadTelegramStatus();
  } catch (err) {
    showTelegramFeedback(err.message, true);
  } finally {
    if (btn) btn.innerHTML = orig;
  }
}

async function syncAllToTelegram() {
  const btn = document.getElementById('btn-tg-sync-all');
  const orig = btn ? btn.innerHTML : '';
  if (btn) btn.textContent = 'Uploading PDFs...';

  try {
    const resp = await fetch('/api/telegram/sync-all', { method: 'POST' });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.detail || 'Sync failed');

    showTelegramFeedback(`✅ Synced ${data.synced_count} document(s) to your Telegram Vault!`);
    await loadTelegramStatus();
  } catch (err) {
    showTelegramFeedback(err.message, true);
  } finally {
    if (btn) btn.innerHTML = orig;
  }
}


function listenEnhancedTranscription() {
  const pageNum = lastEnhancedPageNum || currentPageNumber;
  const data = enhancedPagesCache[pageNum];
  if (!data || !data.transcription) return;

  closeEnhancePageModal();
  const clean = cleanTextForHandwritingSpeech(data.transcription);
  sunoChunks = splitSpeechChunks(clean);
  sunoChunkIndex = 0;
  sunoActiveSource = 'ai';
  sunoIsPlaying = true;
  sunoIsPaused = false;
  const bar = document.getElementById('suno-likho-bar');
  if (bar) bar.classList.remove('hidden');
  updateSunoButtonsUI();
  speakNextSunoChunk();
}

// ----------------------------------------------------------------------------
// DEDICATED "READING ONLY" WINDOW (iPhone Files / Google Drive Style + Fullscreen Scroll Reader)
// ----------------------------------------------------------------------------
let roNavStack = [];
let roViewStyle = 'grid'; // 'grid' | 'list'
let roPdfDoc = null;
let roPdfUrl = null;
let roActiveNodeId = null;
let roTotalPages = 1;
let roCurrentPage = 1;
let roZoomScale = 1.0;
let roIsAutoFit = true;
let roScrollObserver = null;
let roScrollTimer = null;
let roIsProgScroll = false;
let roPinchInitBound = false;
let roBaseWidth = 0;
let roBaseHeight = 0;
let roZoomDebouncedTimer = null;
let roPinchRafId = null;

function roOpenUploadInCurrentFolder() {
  const curFolder = roNavStack[roNavStack.length - 1];
  const node = curFolder ? _findTreeNodeById(window.cachedCourseTree || [], curFolder.id) : null;
  const targetId = (node && node.node_type !== 'semester' && node.node_type !== 'document') ? node.id : null;
  toggleUploadModal(targetId);
}

function roOpenCreateFolderInCurrent() {
  const curFolder = roNavStack[roNavStack.length - 1];
  const node = curFolder ? _findTreeNodeById(window.cachedCourseTree || [], curFolder.id) : null;
  if (!node) return;
  openCreateFolderModal(node.id, node.title || 'Folder');
}

async function openReadingOnlyMode() {
  if (window.innerWidth < 768 && typeof toggleMobileSidebar === 'function') {
    toggleMobileSidebar(false);
  }
  const modal = document.getElementById('modal-reading-only');
  if (!modal) return;
  modal.classList.remove('hidden');

  document.getElementById('ro-drive-view')?.classList.remove('hidden');
  document.getElementById('ro-reader-view')?.classList.add('hidden');

  try {
    const res = await fetch('/api/tree?t=' + Date.now(), { cache: 'no-store' });
    const data = await res.json();
    window.cachedCourseTree = data.tree || [];
  } catch (e) {
    console.error('Reading Only tree fetch error:', e);
  }

  // Always sync roNavStack with freshly fetched tree so newly uploaded PDFs show up immediately
  _syncRoNavStackWithTree();
  const searchInp = document.getElementById('ro-search-input');
  if (searchInp) searchInp.value = '';

  renderReadingOnlyDrive();
  if (window.lucide) lucide.createIcons();
}

function _syncRoNavStackWithTree() {
  const rootTree = window.cachedCourseTree || [];
  if (rootTree.length > 0) {
    if (roNavStack.length === 0) {
      roNavStack = [{ id: rootTree[0].id, title: rootTree[0].title || 'Drive', children: rootTree[0].children || [] }];
    } else {
      roNavStack = roNavStack
        .map(s => _findTreeNodeById(rootTree, s.id))
        .filter(Boolean)
        .map(n => ({ id: n.id, title: n.title, children: n.children || [] }));
      if (roNavStack.length === 0) {
        roNavStack = [{ id: rootTree[0].id, title: rootTree[0].title || 'Drive', children: rootTree[0].children || [] }];
      }
    }
  }
}

async function syncReadingOnlyDrive() {
  const btn = document.getElementById('btn-ro-sync');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Syncing...';
  }
  try {
    await fetch('/api/telegram/restore-db', { method: 'POST', cache: 'no-store' }).catch(() => null);
    const res = await fetch('/api/tree?t=' + Date.now(), { cache: 'no-store' });
    const data = await res.json();
    window.cachedCourseTree = data.tree || [];
    _syncRoNavStackWithTree();
    renderReadingOnlyDrive();
    if (typeof loadCourseTree === 'function') loadCourseTree();
    if (typeof showToast === 'function') showToast('Cloud Vault synced with latest PDFs!', 'success');
  } catch (e) {
    console.error('Reading Only sync error:', e);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '🔄<span class="hidden sm:inline"> Sync</span>';
    }
  }
}

function closeReadingOnlyMode() {
  closeReadingOnlyPdf(false);
  const modal = document.getElementById('modal-reading-only');
  if (modal) modal.classList.add('hidden');
}

function toggleRoViewStyle() {
  roViewStyle = roViewStyle === 'grid' ? 'list' : 'grid';
  const btn = document.getElementById('btn-ro-view-style');
  if (btn) {
    btn.innerHTML = roViewStyle === 'grid'
      ? '<i data-lucide="layout-grid" class="w-4 h-4"></i>'
      : '<i data-lucide="list" class="w-4 h-4"></i>';
  }
  renderReadingOnlyDrive();
  if (window.lucide) lucide.createIcons();
}

function roGoBack() {
  if (roNavStack.length > 1) {
    roNavStack.pop();
    renderReadingOnlyDrive();
  }
}

function roNavigateBreadcrumb(index) {
  if (index >= 0 && index < roNavStack.length) {
    roNavStack = roNavStack.slice(0, index + 1);
    renderReadingOnlyDrive();
  }
}

function roOpenFolder(nodeId) {
  const curFolder = roNavStack[roNavStack.length - 1];
  const children = curFolder ? (curFolder.children || []) : (window.cachedCourseTree || []);
  const target = children.find(n => n.id === nodeId) || _findTreeNodeById(window.cachedCourseTree || [], nodeId);
  if (!target) return;
  if (target.node_type === 'document') {
    openReadingOnlyPdf(target);
    return;
  }
  roNavStack.push({ id: target.id, title: target.title, children: target.children || [] });
  const searchInp = document.getElementById('ro-search-input');
  if (searchInp) searchInp.value = '';
  renderReadingOnlyDrive();
}

function _findTreeNodeById(nodes, targetId) {
  for (const n of nodes) {
    if (n.id === targetId) return n;
    if (n.children) {
      const found = _findTreeNodeById(n.children, targetId);
      if (found) return found;
    }
  }
  return null;
}

function _collectAllRoSearchMatches(nodes, query, out = []) {
  for (const n of nodes) {
    if (n.node_type !== 'semester' && n.title.toLowerCase().includes(query)) {
      out.push(n);
    }
    if (n.children) _collectAllRoSearchMatches(n.children, query, out);
  }
  return out;
}

function renderReadingOnlyDrive() {
  const grid = document.getElementById('ro-drive-grid');
  const bc = document.getElementById('ro-breadcrumbs');
  const backBtn = document.getElementById('btn-ro-back');
  const searchVal = (document.getElementById('ro-search-input')?.value || '').trim().toLowerCase();
  if (!grid || !bc) return;

  if (backBtn) {
    backBtn.classList.toggle('hidden', roNavStack.length <= 1 || Boolean(searchVal));
  }

  // Breadcrumbs (iPhone Files / Google Drive style)
  if (searchVal) {
    bc.innerHTML = `<span class="text-emerald-400 font-semibold">🔍 Search results for "${searchVal}"</span>`;
  } else {
    bc.innerHTML = roNavStack.map((item, idx) => {
      const isLast = idx === roNavStack.length - 1;
      const sep = idx > 0 ? '<span class="text-zinc-600">/</span>' : '';
      return `${sep}<button onclick="roNavigateBreadcrumb(${idx})" class="px-1.5 py-0.5 rounded hover:bg-zinc-800 whitespace-nowrap transition ${isLast ? 'text-white font-bold bg-zinc-900 border border-zinc-800' : 'text-zinc-400 hover:text-emerald-300'}">${idx === 0 ? '📂 ' : ''}${item.title}</button>`;
    }).join(' ');
  }

  const curFolder = roNavStack[roNavStack.length - 1];
  let items = searchVal
    ? _collectAllRoSearchMatches(window.cachedCourseTree || [], searchVal)
    : (curFolder ? (curFolder.children || []) : []);

  // Sort: Folders first, then PDFs
  items = [...items].sort((a, b) => {
    const aDoc = a.node_type === 'document' ? 1 : 0;
    const bDoc = b.node_type === 'document' ? 1 : 0;
    return aDoc - bDoc;
  });

  if (roViewStyle === 'list') {
    grid.className = 'max-w-4xl mx-auto flex flex-col gap-2';
  } else {
    grid.className = 'max-w-5xl mx-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3';
  }

  if (items.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full py-16 text-center space-y-3">
        <div class="text-4xl">📭</div>
        <div class="text-sm font-semibold text-zinc-300">${searchVal ? 'No matching folders or PDFs found' : 'This folder is empty'}</div>
        <div class="text-xs text-zinc-500">Add a PDF directly into this Drive folder to read it anytime.</div>
        ${!searchVal ? `
          <div class="pt-1 flex items-center justify-center gap-2">
            <button onclick="roOpenUploadInCurrentFolder()" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md transition">
              ➕ Add PDF Here
            </button>
            <button onclick="roOpenCreateFolderInCurrent()" class="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-semibold transition">
              📁+ New Folder
            </button>
          </div>
        ` : ''}
      </div>
    `;
    return;
  }

  const colors = {
    'P&S': 'bg-purple-500/15 text-purple-300 border-purple-500/30',
    'DS': 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    'DF': 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    'DBMS': 'bg-blue-500/15 text-blue-300 border-blue-500/30',
    'PCE': 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    'IC': 'bg-rose-500/15 text-rose-300 border-rose-500/30'
  };

  grid.innerHTML = items.map(node => {
    const isDoc = node.node_type === 'document';
    const subCount = (node.children || []).length;
    const badgeCls = colors[node.code] || 'bg-zinc-800 text-zinc-300 border-zinc-700';

    if (roViewStyle === 'list') {
      if (isDoc) {
        return `
          <button onclick="roOpenFolder(${node.id})" class="w-full p-3 rounded-xl bg-zinc-900/90 hover:bg-zinc-850 border border-zinc-800 hover:border-emerald-500/50 flex items-center justify-between gap-3 text-left transition active:scale-[0.99]">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300 font-bold text-xs shrink-0">PDF</div>
              <div class="min-w-0">
                <div class="text-xs sm:text-sm font-bold text-white truncate">${node.title}</div>
                <div class="text-[11px] text-zinc-400 font-mono">${node.code || 'DOC'} • ${node.total_pages || '?'} Pages</div>
              </div>
            </div>
            <span class="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold shrink-0">Read &rarr;</span>
          </button>
        `;
      }
      return `
        <button onclick="roOpenFolder(${node.id})" class="w-full p-3 rounded-xl bg-zinc-900/70 hover:bg-zinc-850 border border-zinc-800 hover:border-indigo-500/40 flex items-center justify-between gap-3 text-left transition active:scale-[0.99]">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-lg shrink-0">📁</div>
            <div class="min-w-0">
              <div class="text-xs sm:text-sm font-bold text-white truncate">${node.title}</div>
              <div class="text-[11px] text-zinc-400">${node.code ? `<span class="font-mono">${node.code}</span> • ` : ''}${subCount} item${subCount === 1 ? '' : 's'}</div>
            </div>
          </div>
          <span class="text-zinc-500 text-sm shrink-0">&rsaquo;</span>
        </button>
      `;
    }

    // Grid Card View (iPhone Files / Google Drive card style)
    if (isDoc) {
      return `
        <button onclick="roOpenFolder(${node.id})" class="p-3.5 rounded-2xl bg-zinc-900/90 hover:bg-zinc-850 border border-zinc-800 hover:border-emerald-500/60 flex flex-col justify-between gap-3 text-left transition active:scale-[0.98] shadow-md group">
          <div class="flex items-start justify-between gap-2">
            <div class="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/35 flex items-center justify-center text-rose-300 font-extrabold text-xs">PDF</div>
            ${node.code ? `<span class="text-[10px] font-mono px-1.5 py-0.5 rounded border ${badgeCls}">${node.code}</span>` : ''}
          </div>
          <div class="space-y-1">
            <div class="text-xs font-bold text-white line-clamp-2 group-hover:text-emerald-300 transition">${node.title}</div>
            <div class="text-[10px] font-mono text-zinc-400">${node.total_pages || '?'} Pages • Tap to read</div>
          </div>
        </button>
      `;
    }
    return `
      <button onclick="roOpenFolder(${node.id})" class="p-3.5 rounded-2xl bg-zinc-900/70 hover:bg-zinc-850 border border-zinc-800 hover:border-indigo-500/50 flex flex-col justify-between gap-3 text-left transition active:scale-[0.98] shadow-sm group">
        <div class="flex items-start justify-between gap-2">
          <div class="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-xl">📁</div>
          ${node.code ? `<span class="text-[10px] font-mono px-1.5 py-0.5 rounded border ${badgeCls}">${node.code}</span>` : ''}
        </div>
        <div class="space-y-0.5">
          <div class="text-xs font-bold text-zinc-100 line-clamp-2 group-hover:text-white transition">${node.title}</div>
          <div class="text-[10px] text-zinc-400 font-mono">${subCount} item${subCount === 1 ? '' : 's'}</div>
        </div>
      </button>
    `;
  }).join('');
}

async function openReadingOnlyPdf(node) {
  if (!node || !node.file_path) {
    alert('This item is text-only and has no PDF file attached.');
    return;
  }

  document.getElementById('ro-drive-view')?.classList.add('hidden');
  document.getElementById('ro-reader-view')?.classList.remove('hidden');

  const titleEl = document.getElementById('ro-pdf-title');
  if (titleEl) titleEl.textContent = node.title;

  roActiveNodeId = node.id;
  roPdfUrl = `/api/tree/pdf-file/${node.id}`;
  roIsAutoFit = true;

  const savedPage = parseInt(localStorage.getItem(`studybuddy_ro_pg_${node.id}`) || '', 10);
  roCurrentPage = (!isNaN(savedPage) && savedPage >= 1) ? savedPage : (node.current_page || 1);

  setupRoZoomInteractions();
  await renderRoPdf(true);
}

function closeReadingOnlyPdf(returnToDrive = true) {
  if (roScrollObserver) {
    roScrollObserver.disconnect();
    roScrollObserver = null;
  }
  const container = document.getElementById('ro-scroll-container');
  if (container) {
    container.innerHTML = '';
    container.dataset.docUrl = '';
  }
  roPdfDoc = null;
  roPdfUrl = null;
  if (returnToDrive) {
    document.getElementById('ro-reader-view')?.classList.add('hidden');
    document.getElementById('ro-drive-view')?.classList.remove('hidden');
  }
}

function _getRoAdaptiveOutScale(scale) {
  const dpr = window.devicePixelRatio || 1.5;
  const target = Math.max(dpr, 1.85);
  // Keep total effective bitmap scale capped so mobile GPUs never stall on 20MP+ canvases
  const maxEffective = 3.2;
  return Math.max(1.0, Math.min(target, maxEffective / Math.max(0.45, scale)));
}

function _applyRoLiveZoomPreview(preserveFocal = true) {
  const wrapper = document.getElementById('ro-canvas-wrapper');
  const container = document.getElementById('ro-scroll-container');
  const lbl = document.getElementById('ro-zoom-label');
  if (lbl) lbl.textContent = Math.round(roZoomScale * 100) + '%';
  if (!wrapper || !container || roBaseWidth <= 0 || roBaseHeight <= 0) return;

  const cxRatio = wrapper.scrollWidth > wrapper.clientWidth
    ? (wrapper.scrollLeft + wrapper.clientWidth / 2) / wrapper.scrollWidth
    : 0.5;
  const cyRatio = wrapper.scrollHeight > wrapper.clientHeight
    ? (wrapper.scrollTop + wrapper.clientHeight / 2) / wrapper.scrollHeight
    : 0;

  const estW = Math.floor(roBaseWidth * roZoomScale);
  const estH = Math.floor(roBaseHeight * roZoomScale);
  container.querySelectorAll('.pdf-page-slot canvas').forEach(c => {
    c.style.width = `${estW}px`;
    c.style.height = `${estH}px`;
  });

  if (preserveFocal) {
    const newLeft = Math.max(0, cxRatio * wrapper.scrollWidth - wrapper.clientWidth / 2);
    const newTop = Math.max(0, cyRatio * wrapper.scrollHeight - wrapper.clientHeight / 2);
    wrapper.scrollLeft = newLeft;
    wrapper.scrollTop = newTop;
  }
}

function _scheduleRoCrispRerender(delayMs = 190) {
  clearTimeout(roZoomDebouncedTimer);
  const container = document.getElementById('ro-scroll-container');
  if (container) {
    container.querySelectorAll('.pdf-page-slot').forEach(slot => {
      if (slot._roRenderTask && typeof slot._roRenderTask.cancel === 'function') {
        try { slot._roRenderTask.cancel(); } catch (_) {}
      }
    });
  }
  roZoomDebouncedTimer = setTimeout(() => {
    const wrapper = document.getElementById('ro-canvas-wrapper');
    if (!wrapper || !container || !roPdfDoc) return;
    const wRect = wrapper.getBoundingClientRect();
    const visibleSlots = [];
    container.querySelectorAll('.pdf-page-slot').forEach(slot => {
      delete slot.dataset.renderedKey;
      const r = slot.getBoundingClientRect();
      if (r.bottom >= wRect.top - 700 && r.top <= wRect.bottom + 700) {
        visibleSlots.push(slot);
      }
    });
    visibleSlots.forEach(slot => {
      const pNum = parseInt(slot.dataset.page, 10);
      renderRoPageSlot(slot, pNum);
    });
  }, delayMs);
}

function setupRoZoomInteractions() {
  if (roPinchInitBound) return;
  const wrapper = document.getElementById('ro-canvas-wrapper');
  if (!wrapper) return;
  roPinchInitBound = true;

  wrapper.addEventListener('wheel', (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
      const step = e.deltaY < 0 ? 0.12 : -0.12;
      changeRoZoom(step);
    }
  }, { passive: false });

  let pinchStartDist = 0;
  let pinchStartScale = 1.0;
  let isPinching = false;
  const getDist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  wrapper.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      isPinching = true;
      pinchStartDist = getDist(e.touches);
      pinchStartScale = roZoomScale;
    }
  }, { passive: true });

  wrapper.addEventListener('touchmove', (e) => {
    if (isPinching && e.touches.length === 2 && pinchStartDist > 10) {
      e.preventDefault();
      const curDist = getDist(e.touches);
      const ratio = curDist / pinchStartDist;
      const targetScale = Math.max(0.4, Math.min(3.5, pinchStartScale * ratio));
      if (roPinchRafId) cancelAnimationFrame(roPinchRafId);
      roPinchRafId = requestAnimationFrame(() => {
        roIsAutoFit = false;
        roZoomScale = targetScale;
        _applyRoLiveZoomPreview(true);
      });
    }
  }, { passive: false });

  wrapper.addEventListener('touchend', (e) => {
    if (isPinching && e.touches.length < 2) {
      isPinching = false;
      pinchStartDist = 0;
      _scheduleRoCrispRerender(160);
    }
  }, { passive: true });
}

function changeRoZoom(delta) {
  roIsAutoFit = false;
  roZoomScale = Math.max(0.4, Math.min(3.5, roZoomScale + delta));
  _applyRoLiveZoomPreview(true);
  if (roPdfDoc) _scheduleRoCrispRerender(180);
}

function resetRoZoom() {
  const wrapper = document.getElementById('ro-canvas-wrapper');
  roIsAutoFit = true;
  if (roBaseWidth > 0 && wrapper && wrapper.clientWidth > 0) {
    const availW = Math.max(260, wrapper.clientWidth - 20);
    roZoomScale = Math.min(2.2, Math.max(0.4, availW / roBaseWidth));
    _applyRoLiveZoomPreview(true);
    if (roPdfDoc) _scheduleRoCrispRerender(140);
  } else if (roPdfDoc) {
    renderRoPdf(false);
  }
}

async function renderRoPdf(isInitialLoad) {
  const wrapper = document.getElementById('ro-canvas-wrapper');
  const container = document.getElementById('ro-scroll-container');
  const spinner = document.getElementById('ro-render-spinner');
  if (!wrapper || !container || !window.pdfjsLib || !roPdfUrl) return;

  if (isInitialLoad && spinner) spinner.classList.remove('hidden');
  try {
    if (isInitialLoad || !roPdfDoc) {
      const loadingTask = pdfjsLib.getDocument({
        url: roPdfUrl,
        cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',
        cMapPacked: true,
      });
      roPdfDoc = await loadingTask.promise;
    }

    roTotalPages = roPdfDoc.numPages || 1;
    if (roCurrentPage > roTotalPages) roCurrentPage = 1;
    const badge = document.getElementById('ro-pdf-page-badge');
    if (badge) badge.textContent = `Page ${roCurrentPage} / ${roTotalPages}`;

    const samplePage = await roPdfDoc.getPage(roCurrentPage);
    const unscaledVp = samplePage.getViewport({ scale: 1.0 });
    roBaseWidth = unscaledVp.width;
    roBaseHeight = unscaledVp.height;

    if (roIsAutoFit && wrapper.clientWidth > 0) {
      const availW = Math.max(260, wrapper.clientWidth - 20);
      roZoomScale = Math.min(2.2, Math.max(0.4, availW / unscaledVp.width));
      const lbl = document.getElementById('ro-zoom-label');
      if (lbl) lbl.textContent = Math.round(roZoomScale * 100) + '%';
    }

    const estW = Math.floor(unscaledVp.width * roZoomScale);
    const estH = Math.floor(unscaledVp.height * roZoomScale);
    const activeFilterMeta = EYE_PDF_FILTERS.find(f => f.id === eyeCareState.pdfFilter) || EYE_PDF_FILTERS[0];

    if (roScrollObserver) { roScrollObserver.disconnect(); roScrollObserver = null; }

    const slots = container.querySelectorAll('.pdf-page-slot');
    if (slots.length !== roTotalPages || container.dataset.docUrl !== roPdfUrl) {
      container.innerHTML = '';
      container.dataset.docUrl = roPdfUrl;
      for (let p = 1; p <= roTotalPages; p++) {
        const slot = document.createElement('div');
        slot.className = 'pdf-page-slot flex flex-col items-center gap-1';
        slot.dataset.page = String(p);

        const c = document.createElement('canvas');
        c.className = `pdf-scroll-canvas shadow-2xl rounded border border-zinc-800 block m-auto cursor-zoom-in ${activeFilterMeta.cssClass}`;
        c.style.width = `${estW}px`;
        c.style.height = `${estH}px`;
        c.addEventListener('dblclick', (e) => {
          e.preventDefault();
          if (roZoomScale >= 1.45) {
            resetRoZoom();
          } else {
            roIsAutoFit = false;
            roZoomScale = 1.65;
            _applyRoLiveZoomPreview(true);
            _scheduleRoCrispRerender(120);
          }
        });

        const tag = document.createElement('div');
        tag.className = 'text-[10px] font-mono text-zinc-500 px-2 py-0.5';
        tag.textContent = `${p} / ${roTotalPages}`;

        slot.appendChild(c);
        slot.appendChild(tag);
        container.appendChild(slot);
      }
    } else {
      _applyRoLiveZoomPreview(false);
    }

    roScrollObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const pNum = parseInt(entry.target.dataset.page, 10);
          renderRoPageSlot(entry.target, pNum);
        }
      });
    }, { root: wrapper, rootMargin: '700px 0px', threshold: 0.01 });

    container.querySelectorAll('.pdf-page-slot').forEach(s => roScrollObserver.observe(s));

    if (!wrapper.dataset.roScrollBound) {
      wrapper.dataset.roScrollBound = '1';
      wrapper.addEventListener('scroll', () => {
        if (roIsProgScroll) return;
        clearTimeout(roScrollTimer);
        roScrollTimer = setTimeout(() => {
          const wRect = wrapper.getBoundingClientRect();
          const midY = wRect.top + wRect.height * 0.35;
          let bestPage = roCurrentPage;
          let bestDist = Infinity;
          container.querySelectorAll('.pdf-page-slot').forEach(slot => {
            const r = slot.getBoundingClientRect();
            const dist = Math.abs((r.top + r.height / 2) - midY);
            if (dist < bestDist) {
              bestDist = dist;
              bestPage = parseInt(slot.dataset.page, 10);
            }
          });
          if (bestPage !== roCurrentPage) {
            roCurrentPage = bestPage;
            const b = document.getElementById('ro-pdf-page-badge');
            if (b) b.textContent = `Page ${roCurrentPage} / ${roTotalPages}`;
            if (roActiveNodeId) localStorage.setItem(`studybuddy_ro_pg_${roActiveNodeId}`, String(roCurrentPage));
          }
        }, 120);
      }, { passive: true });
    }

    // Jump to saved/target page only on initial PDF load (never reset scroll during zoom!)
    if (isInitialLoad) {
      const targetSlot = container.querySelector(`.pdf-page-slot[data-page="${roCurrentPage}"]`);
      if (targetSlot) {
        roIsProgScroll = true;
        wrapper.scrollTo({ top: Math.max(0, targetSlot.offsetTop - 8), left: 0, behavior: 'auto' });
        setTimeout(() => { roIsProgScroll = false; }, 120);
        await renderRoPageSlot(targetSlot, roCurrentPage);
      }
    } else {
      _scheduleRoCrispRerender(120);
    }
  } catch (err) {
    console.error('Reading Only PDF Error:', err);
    alert('Could not open PDF: ' + (err.message || err));
  } finally {
    if (spinner) spinner.classList.add('hidden');
  }
}

async function renderRoPageSlot(slotEl, pageNum) {
  const canvas = slotEl.querySelector('canvas');
  if (!canvas || !roPdfDoc) return;
  const targetScale = roZoomScale;
  const outScale = _getRoAdaptiveOutScale(targetScale);
  const renderKey = `${targetScale.toFixed(3)}_${outScale.toFixed(2)}`;
  if (slotEl.dataset.renderedKey === renderKey) return;

  if (slotEl._roRenderTask && typeof slotEl._roRenderTask.cancel === 'function') {
    try { slotEl._roRenderTask.cancel(); } catch (_) {}
  }

  slotEl.dataset.rendering = '1';
  try {
    const page = await roPdfDoc.getPage(pageNum);
    const vp = page.getViewport({ scale: targetScale });
    const targetW = Math.floor(vp.width * outScale);
    const targetH = Math.floor(vp.height * outScale);

    // Offscreen double-buffer: keeps already-rendered bitmap visible until crisp pass finishes (0ms flicker!)
    const offCanvas = document.createElement('canvas');
    offCanvas.width = targetW;
    offCanvas.height = targetH;
    const offCtx = offCanvas.getContext('2d');
    offCtx.imageSmoothingEnabled = true;
    offCtx.imageSmoothingQuality = 'high';

    const task = page.render({ canvasContext: offCtx, viewport: vp, transform: [outScale, 0, 0, outScale, 0, 0] });
    slotEl._roRenderTask = task;
    await task.promise;
    slotEl._roRenderTask = null;

    // Abort blit if user zoomed further while this pass was rendering
    if (Math.abs(roZoomScale - targetScale) > 0.01) return;

    canvas.width = targetW;
    canvas.height = targetH;
    canvas.style.width = Math.floor(vp.width) + 'px';
    canvas.style.height = Math.floor(vp.height) + 'px';
    const ctx = canvas.getContext('2d');
    ctx.drawImage(offCanvas, 0, 0);
    slotEl.dataset.renderedKey = renderKey;
  } catch (err) {
    if (!err || err.name !== 'RenderingCancelledException') {
      console.warn(`RO page ${pageNum} render:`, err);
    }
  } finally {
    delete slotEl.dataset.rendering;
  }
}
