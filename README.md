# 🎓 StudyBuddy — Engineering Academic Operating System (AOS v2.5)

StudyBuddy is a developer-first academic operating system designed specifically for engineering students. Built with a Linear/Vercel-inspired dark aesthetic, it doubles study productivity, automates complex academic tasks, maintains persistent Page 14 assignment memory across laptop reboots, and provides a real-time Indian Standard Time (IST) exam radar.

---

## 🎨 Visual Design System (Linear / Raycast Aesthetic)
- **Deep Zinc Surface Palette**: `#09090b` canvas with `#12141a` elevated card surfaces and 1px top moonlit edge highlights.
- **Linear-Style Navigation Tabs**: Replaces radio circles with modern pill tabs featuring electric indigo (`#6366f1`) active indicators and ambient glow.
- **Chrome Elimination**: Hidden deploy buttons, hamburger menus, and footer watermarks for a 100% native Next.js-grade SaaS feel.
- **Dual Typography**: `Plus Jakarta Sans` for clean UI + `JetBrains Mono` for telemetry, code, and digital timers.

---

## ⚡ Core Engineering Modules

1. **🚨 Telemetry HUD Status Bar (IST Live Radar)**
   - Ultra-compact 52px horizontal instrument cluster.
   - Pulsing radar dot indicator, monospace days counter (`14 DAYS REMAINING`), and Indian holiday-adjusted effective study days.
   - Expandable slide-out AI Battle Plan (`⚡ Daily 2-Hr Mission`).

2. **📖 Persistent Multi-Page Assignment Workspace**
   - Shutdown-proof: Work on a 50-page assignment, shut down your laptop at **Page 14**, and reopen tomorrow—it **resumes right at Page 14** with all typed answers and notes intact.
   - Normalized SQLite WAL storage + automatic blur/change auto-save.

3. **🎧 Focus Studio (Pomodoro + Ambient Audio)**
   - 25/5 Classic, 50/10 Deep Work, and 90-min Exam Simulation modes.
   - Synthesized Ambient Soundscapes: Heavy Rain, Oceanic Brown Noise, and 10Hz Binaural Alpha Waves.
   - Daily study streak counter 🔥 and focus minutes logger.

4. **📐 Formula Lab (KaTeX / LaTeX)**
   - Real-time mathematical sandbox with LaTeX vector rendering.
   - Preset university exam cheat sheets (Circuits, Maxwell's Laws, Relational Algebra, Thermodynamics).
   - AI physical intuition & SI unit dimensional analysis.

5. **🎯 Target Exam & Academic Calendar**
   - Manage upcoming university papers and view the 2026–2027 Indian Gazetted Holiday reference calendar.

6. **📝 Assignment Generator & 📊 Presentation Maker**
   - AI academic drafts + downloadable `.pptx` PowerPoint slide decks with speaker notes.

7. **🧠 Exam Prep Engine & 💬 Chat with Notes (RAG)**
   - Practice MCQs with explanations, chapter summaries, formula sheets, and PDF chat.

8. **📅 Deadline Tracker & 📈 Progress Analytics**
   - SQLite-backed task management with Plotly charts and priority badges.

---

## 🚀 Launch Application
Double-click:
```
run.bat
```
Or in your terminal:
```powershell
cd "e:\study budy"
.\venv\Scripts\activate
streamlit run app.py
```
Open **[http://localhost:8501](http://localhost:8501)** in your browser!
