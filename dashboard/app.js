(() => {
  const PALETTE = [
    "#00ff9c",
    "#00e5ff",
    "#5aa9ff",
    "#b388ff",
    "#ff6b9d",
    "#ffc857",
  ];

  const RANGE_DAYS = {
    week: 7,
    month: 30,
    quarter: 90,
    year: 365,
  };

  const state = {
    data: null,
    range: "month",
    selectedRepos: new Set(),
    allRepoNames: [],
    language: "all",
    commitMode: "cumulative",
    charts: {},
  };

  const $ = (id) => document.getElementById(id);

  function formatDurationHours(hours) {
    if (hours === null || hours === undefined || Number.isNaN(hours)) return "—";
    if (hours < 1) return `${Math.round(hours * 60)}m`;
    if (hours < 48) return `${hours.toFixed(1)}h`;
    return `${(hours / 24).toFixed(1)}d`;
  }

  function animateValue(el, endValue, suffix = "", formatter = null) {
    if (endValue === null || endValue === undefined || Number.isNaN(endValue)) {
      el.textContent = "—";
      return;
    }
    const duration = 450;
    const startTime = performance.now();
    const startValue = 0;

    function tick(now) {
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = startValue + (endValue - startValue) * eased;
      el.textContent = formatter
        ? formatter(current)
        : `${Math.round(current).toLocaleString()}${suffix}`;
      if (progress < 1) {
        requestAnimationFrame(tick);
      } else {
        el.textContent = formatter
          ? formatter(endValue)
          : `${Math.round(endValue).toLocaleString()}${suffix}`;
      }
    }
    requestAnimationFrame(tick);
  }

  function renderDelta(el, pct, lowerIsBetter = false) {
    el.classList.remove("good", "bad");
    if (pct === null || pct === undefined || Number.isNaN(pct)) {
      el.textContent = "— vs previous period";
      return;
    }
    if (pct === 0) {
      el.textContent = "0% — same as previous period";
      return;
    }
    const isPositive = pct > 0;
    const arrow = isPositive ? "↑" : "↓";
    const absPct = Math.abs(Math.round(pct));
    const isGood = lowerIsBetter ? !isPositive : isPositive;
    el.classList.add(isGood ? "good" : "bad");

    if (lowerIsBetter) {
      const word = isPositive ? "slower" : "faster";
      el.textContent = `${isPositive ? "+" : "-"}${absPct}% ${arrow} ${word} than previous period`;
    } else {
      const word = isPositive ? "more" : "less";
      el.textContent = `${isPositive ? "+" : "-"}${absPct}% ${arrow} ${word} than previous period`;
    }
  }

  function showTooltip(x, y, heading, items) {
    const tooltip = $("floatingTooltip");
    if (!items || items.length === 0) {
      tooltip.classList.add("hidden");
      return;
    }
    const sorted = [...items].sort((a, b) => b.value - a.value);
    tooltip.innerHTML = `
      <div class="tooltip-date">${escapeHtml(heading)}</div>
      <div class="tooltip-list">
        ${sorted
          .map(
            (item) => `
          <div class="tooltip-row">
            <span class="tooltip-label">
              <span class="tooltip-dot" style="background:${item.color}"></span>
              ${escapeHtml(item.label)}
            </span>
            <span class="tooltip-val">${escapeHtml(String(item.displayValue ?? item.value))}</span>
          </div>`
          )
          .join("")}
      </div>
    `;
    tooltip.classList.remove("hidden");

    const rect = tooltip.getBoundingClientRect();
    const pad = 12;
    let left = x + 14;
    let top = y - rect.height / 2;
    if (left + rect.width > window.innerWidth - pad) {
      left = x - rect.width - 14;
    }
    if (top < pad) top = pad;
    if (top + rect.height > window.innerHeight - pad) {
      top = window.innerHeight - rect.height - pad;
    }
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  function hideTooltip() {
    $("floatingTooltip").classList.add("hidden");
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function externalChartTooltip(context) {
    const { chart, tooltip } = context;
    if (tooltip.opacity === 0) {
      hideTooltip();
      return;
    }
    const canvasRect = chart.canvas.getBoundingClientRect();
    const heading = tooltip.title?.[0] || "";
    const items = (tooltip.dataPoints || []).map((dp) => ({
      label: dp.dataset.label || "Value",
      value: Number(dp.parsed.y ?? dp.parsed.x ?? 0),
      displayValue: dp.formattedValue,
      color: dp.dataset.borderColor || dp.dataset.backgroundColor || PALETTE[0],
    }));

    const x = canvasRect.left + tooltip.caretX;
    const y = canvasRect.top + tooltip.caretY;
    showTooltip(x, y, heading, items);
  }

  function getFilteredRepos() {
    if (!state.data) return [];
    return state.data.repos.filter((repo) => {
      if (!state.selectedRepos.has(repo.name)) return false;
      if (state.language !== "all") {
        const hasLang =
          repo.primaryLanguage === state.language ||
          (repo.languages && repo.languages[state.language] > 0);
        if (!hasLang) return false;
      }
      return true;
    });
  }

  function isUnfiltered() {
    return (
      state.language === "all" &&
      state.selectedRepos.size === state.allRepoNames.length
    );
  }

  function getDateWindow(days) {
    const end = new Date(state.data.generated_at || Date.now());
    end.setUTCHours(0, 0, 0, 0);
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - (days - 1));
    const prevEnd = new Date(start);
    prevEnd.setUTCDate(prevEnd.getUTCDate() - 1);
    const prevStart = new Date(prevEnd);
    prevStart.setUTCDate(prevStart.getUTCDate() - (days - 1));
    return {
      startStr: start.toISOString().slice(0, 10),
      endStr: end.toISOString().slice(0, 10),
      prevStartStr: prevStart.toISOString().slice(0, 10),
      prevEndStr: prevEnd.toISOString().slice(0, 10),
    };
  }

  function computePctDelta(curr, prev) {
    if (prev === 0 && curr === 0) return 0;
    if (prev === 0) return curr > 0 ? 100 : 0;
    return ((curr - prev) / prev) * 100;
  }

  function median(nums) {
    if (!nums.length) return null;
    const sorted = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 !== 0
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function computeFilteredView() {
    const days = RANGE_DAYS[state.range] || 30;
    const win = getDateWindow(days);
    const filteredRepos = getFilteredRepos();
    const repoSet = new Set(filteredRepos.map((r) => r.name));

    // Daily dates array in current window
    const dateList = [];
    const cursor = new Date(`${win.startStr}T00:00:00Z`);
    const endDt = new Date(`${win.endStr}T00:00:00Z`);
    while (cursor <= endDt) {
      dateList.push(cursor.toISOString().slice(0, 10));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    // Commits by date & repo
    const commitsByDate = Object.fromEntries(dateList.map((d) => [d, 0]));
    const commitsByRepoDate = {};
    let prevCommitsTotal = 0;
    const activeCurrRepos = new Set();
    const activePrevRepos = new Set();

    for (const repo of filteredRepos) {
      commitsByRepoDate[repo.name] = Object.fromEntries(dateList.map((d) => [d, 0]));
      for (const [d, count] of Object.entries(repo.commitsByDate || {})) {
        if (d >= win.startStr && d <= win.endStr) {
          commitsByDate[d] = (commitsByDate[d] || 0) + count;
          commitsByRepoDate[repo.name][d] = count;
          if (count > 0) activeCurrRepos.add(repo.name);
        } else if (d >= win.prevStartStr && d <= win.prevEndStr) {
          prevCommitsTotal += count;
          if (count > 0) activePrevRepos.add(repo.name);
        }
      }
    }

    // PRs merged
    const prsByDate = Object.fromEntries(dateList.map((d) => [d, 0]));
    const currMergeHours = [];
    const prevMergeHours = [];
    let currPRs = 0;
    let prevPRs = 0;

    for (const pr of state.data.prs || []) {
      if (!repoSet.has(pr.repo)) continue;
      const d = (pr.mergedAt || "").slice(0, 10);
      if (!d) continue;
      if (d >= win.startStr && d <= win.endStr) {
        currPRs += 1;
        prsByDate[d] = (prsByDate[d] || 0) + 1;
        if (typeof pr.mergeHours === "number") currMergeHours.push(pr.mergeHours);
      } else if (d >= win.prevStartStr && d <= win.prevEndStr) {
        prevPRs += 1;
        if (typeof pr.mergeHours === "number") prevMergeHours.push(pr.mergeHours);
      }
    }

    const totalCommits = Object.values(commitsByDate).reduce((a, b) => a + b, 0);
    const totalStars = filteredRepos.reduce((a, r) => a + (r.stars || 0), 0);
    const currMedian = median(currMergeHours);
    const prevMedian = median(prevMergeHours);

    // Use precomputed period-over-period deltas from stats.json when unfiltered
    const precomputed = state.data.periods?.[state.range];
    const kpis =
      isUnfiltered() && precomputed
        ? precomputed
        : {
            commits: totalCommits,
            commitsDelta: computePctDelta(totalCommits, prevCommitsTotal),
            prsMerged: currPRs,
            prsMergedDelta: computePctDelta(currPRs, prevPRs),
            reposContributed: activeCurrRepos.size,
            reposContributedDelta: computePctDelta(
              activeCurrRepos.size,
              activePrevRepos.size
            ),
            stars: totalStars,
            starsDelta: 0,
            currentStreak: state.data.streaks?.current ?? 0,
            currentStreakDelta: state.data.streaks?.currentDelta ?? 0,
            longestStreak: state.data.streaks?.longest ?? 0,
            longestStreakDelta: state.data.streaks?.longestDelta ?? 0,
            medianMergeHours: currMedian,
            medianMergeDelta:
              currMedian !== null && prevMedian !== null
                ? computePctDelta(currMedian, prevMedian)
                : null,
          };

    return {
      dateList,
      commitsByDate,
      commitsByRepoDate,
      prsByDate,
      filteredRepos,
      kpis,
    };
  }

  function renderKPIs(kpis) {
    animateValue($("kpi-commits-val"), kpis.commits);
    renderDelta($("kpi-commits-delta"), kpis.commitsDelta, false);

    animateValue($("kpi-prs-val"), kpis.prsMerged);
    renderDelta($("kpi-prs-delta"), kpis.prsMergedDelta, false);

    animateValue($("kpi-repos-val"), kpis.reposContributed);
    renderDelta($("kpi-repos-delta"), kpis.reposContributedDelta, false);

    animateValue($("kpi-stars-val"), kpis.stars);
    renderDelta($("kpi-stars-delta"), kpis.starsDelta, false);

    animateValue($("kpi-currentStreak-val"), kpis.currentStreak, "d");
    renderDelta($("kpi-currentStreak-delta"), kpis.currentStreakDelta, false);

    animateValue($("kpi-longestStreak-val"), kpis.longestStreak, "d");
    renderDelta($("kpi-longestStreak-delta"), kpis.longestStreakDelta, false);

    animateValue(
      $("kpi-medianMerge-val"),
      kpis.medianMergeHours,
      "",
      formatDurationHours
    );
    renderDelta($("kpi-medianMerge-delta"), kpis.medianMergeDelta, true);
  }

  function baseChartOptions(extra = {}) {
    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "index",
        intersect: false,
      },
      animation: {
        duration: 500,
      },
      plugins: {
        legend: {
          display: false,
        },
        tooltip: {
          enabled: false,
          external: externalChartTooltip,
        },
      },
      scales: {
        x: {
          grid: {
            color: "rgba(255, 255, 255, 0.04)",
            drawBorder: false,
          },
          ticks: {
            color: "#6e6e78",
            maxTicksLimit: 7,
            font: {
              family: "JetBrains Mono, monospace",
              size: 10,
            },
          },
          border: { display: false },
        },
        y: {
          beginAtZero: true,
          grid: {
            color: "rgba(255, 255, 255, 0.05)",
            drawBorder: false,
          },
          ticks: {
            color: "#6e6e78",
            precision: 0,
            font: {
              family: "JetBrains Mono, monospace",
              size: 10,
            },
          },
          border: { display: false },
        },
      },
      ...extra,
    };
  }

  function upsertChart(key, canvasId, config) {
    if (state.charts[key]) {
      state.charts[key].destroy();
    }
    const ctx = $(canvasId).getContext("2d");
    state.charts[key] = new Chart(ctx, config);
  }

  function toggleEmpty(emptyId, isEmpty) {
    $(emptyId).classList.toggle("hidden", !isEmpty);
  }

  function renderCharts(view) {
    const { dateList, commitsByDate, commitsByRepoDate, prsByDate, filteredRepos } =
      view;
    const labels = dateList.map((d) => d.slice(5));

    // 1. Commits over time (Cumulative / Daily)
    const dailyValues = dateList.map((d) => commitsByDate[d] || 0);
    const totalCommits = dailyValues.reduce((a, b) => a + b, 0);
    toggleEmpty("empty-commitsOverTime", totalCommits === 0);

    let running = 0;
    const commitSeries =
      state.commitMode === "cumulative"
        ? dailyValues.map((v) => (running += v))
        : dailyValues;

    upsertChart("commitsOverTime", "commitsOverTimeChart", {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: state.commitMode === "cumulative" ? "Cumulative commits" : "Daily commits",
            data: commitSeries,
            borderColor: PALETTE[0],
            backgroundColor: "rgba(0, 255, 156, 0.12)",
            borderWidth: 2,
            fill: true,
            tension: 0.32,
            pointRadius: 0,
            pointHoverRadius: 4,
          },
        ],
      },
      options: baseChartOptions(),
    });

    // 2. Commits per repo (multi-line, top 6 active repos, legend below)
    const repoTotals = Object.entries(commitsByRepoDate)
      .map(([name, map]) => ({
        name,
        total: Object.values(map).reduce((a, b) => a + b, 0),
        map,
      }))
      .filter((r) => r.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);

    toggleEmpty("empty-commitsPerRepo", repoTotals.length === 0);

    upsertChart("commitsPerRepo", "commitsPerRepoChart", {
      type: "line",
      data: {
        labels,
        datasets: repoTotals.map((repo, idx) => {
          let acc = 0;
          return {
            label: repo.name,
            data: dateList.map((d) => (acc += repo.map[d] || 0)),
            borderColor: PALETTE[idx % PALETTE.length],
            backgroundColor: PALETTE[idx % PALETTE.length],
            borderWidth: 2,
            tension: 0.3,
            pointRadius: 0,
            pointHoverRadius: 4,
          };
        }),
      },
      options: baseChartOptions({
        plugins: {
          legend: {
            display: true,
            position: "bottom",
            labels: {
              color: "#9a9aa3",
              usePointStyle: true,
              pointStyle: "circle",
              boxWidth: 7,
              boxHeight: 7,
              font: { family: "Inter, sans-serif", size: 11 },
            },
          },
          tooltip: {
            enabled: false,
            external: externalChartTooltip,
          },
        },
      }),
    });

    // 3. PRs merged over time (cumulative)
    let prAcc = 0;
    const prSeries = dateList.map((d) => (prAcc += prsByDate[d] || 0));
    toggleEmpty("empty-prsMerged", prAcc === 0);

    upsertChart("prsMerged", "prsMergedChart", {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "PRs merged",
            data: prSeries,
            borderColor: PALETTE[1],
            backgroundColor: "rgba(0, 229, 255, 0.12)",
            borderWidth: 2,
            fill: true,
            tension: 0.3,
            pointRadius: 0,
            pointHoverRadius: 4,
          },
        ],
      },
      options: baseChartOptions(),
    });

    // 4. Language breakdown (by bytes)
    const langTotals = {};
    for (const repo of filteredRepos) {
      for (const [lang, bytes] of Object.entries(repo.languages || {})) {
        if (state.language !== "all" && lang !== state.language) continue;
        langTotals[lang] = (langTotals[lang] || 0) + bytes;
      }
    }
    const sortedLangs = Object.entries(langTotals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);

    toggleEmpty("empty-languages", sortedLangs.length === 0);

    upsertChart("languages", "languagesChart", {
      type: "bar",
      data: {
        labels: sortedLangs.map(([l]) => l),
        datasets: [
          {
            label: "Bytes",
            data: sortedLangs.map(([, b]) => Math.round(b / 1024)),
            backgroundColor: sortedLangs.map((_, i) => PALETTE[i % PALETTE.length]),
            borderRadius: 6,
            maxBarThickness: 34,
          },
        ],
      },
      options: baseChartOptions({
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: "#9a9aa3",
              font: { family: "JetBrains Mono, monospace", size: 10 },
            },
            border: { display: false },
          },
          y: {
            beginAtZero: true,
            grid: { color: "rgba(255,255,255,0.05)" },
            ticks: {
              color: "#6e6e78",
              callback: (v) => `${v} KB`,
              font: { family: "JetBrains Mono, monospace", size: 10 },
            },
            border: { display: false },
          },
        },
      }),
    });
  }

  function renderHeatmap() {
    const container = $("heatmapContainer");
    const calendar = state.data?.contributionCalendar || [];
    if (!calendar.length) {
      container.innerHTML = `<div class="empty-state" style="position:relative;height:120px;">No contribution calendar data available.</div>`;
      return;
    }

    // Group into weeks (Sunday -> Saturday)
    const weeks = [];
    let currentWeek = [];
    for (const day of calendar) {
      const dow = new Date(`${day.date}T00:00:00Z`).getUTCDay();
      if (dow === 0 && currentWeek.length > 0) {
        weeks.push(currentWeek);
        currentWeek = [];
      }
      currentWeek.push(day);
    }
    if (currentWeek.length > 0) weeks.push(currentWeek);

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let lastMonth = -1;
    const monthLabelsHtml = weeks
      .map((wk) => {
        const firstDay = wk[0];
        const m = new Date(`${firstDay.date}T00:00:00Z`).getUTCMonth();
        if (m !== lastMonth) {
          lastMonth = m;
          return `<span>${monthNames[m]}</span>`;
        }
        return `<span></span>`;
      })
      .join("");

    const weeksHtml = weeks
      .map((wk) => {
        const padded = Array(7).fill(null);
        for (const d of wk) {
          const dow = new Date(`${d.date}T00:00:00Z`).getUTCDay();
          padded[dow] = d;
        }
        const cells = padded
          .map((d) => {
            if (!d) return `<div class="heat-cell level-0" style="opacity:0.2"></div>`;
            const level = d.level ?? (d.count === 0 ? 0 : d.count < 3 ? 1 : d.count < 6 ? 2 : d.count < 10 ? 3 : 4);
            return `<div class="heat-cell level-${level}" data-date="${d.date}" data-count="${d.count}"></div>`;
          })
          .join("");
        return `<div class="heatmap-week">${cells}</div>`;
      })
      .join("");

    container.innerHTML = `
      <div class="heatmap-grid-outer">
        <div class="heatmap-months">${monthLabelsHtml}</div>
        <div class="heatmap-body">
          <div class="heatmap-days">
            <span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span>
          </div>
          <div class="heatmap-weeks">${weeksHtml}</div>
        </div>
      </div>
    `;

    container.querySelectorAll(".heat-cell[data-date]").forEach((cell) => {
      cell.addEventListener("mouseenter", (e) => {
        const date = cell.dataset.date;
        const count = Number(cell.dataset.count || 0);
        showTooltip(e.clientX, e.clientY, date, [
          {
            label: "Contributions",
            value: count,
            displayValue: `${count}`,
            color: count > 0 ? PALETTE[0] : "#6e6e78",
          },
        ]);
      });
      cell.addEventListener("mousemove", (e) => {
        const date = cell.dataset.date;
        const count = Number(cell.dataset.count || 0);
        showTooltip(e.clientX, e.clientY, date, [
          {
            label: "Contributions",
            value: count,
            displayValue: `${count}`,
            color: count > 0 ? PALETTE[0] : "#6e6e78",
          },
        ]);
      });
      cell.addEventListener("mouseleave", hideTooltip);
    });
  }

  function populateFilters(data) {
    state.allRepoNames = data.repos.map((r) => r.name);
    state.selectedRepos = new Set(state.allRepoNames);

    const list = $("repoOptionsList");
    list.innerHTML = state.allRepoNames
      .map(
        (name) => `
      <label class="multiselect-option">
        <input type="checkbox" value="${escapeHtml(name)}" checked />
        <span>${escapeHtml(name)}</span>
      </label>`
      )
      .join("");

    list.querySelectorAll("input[type='checkbox']").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (cb.checked) state.selectedRepos.add(cb.value);
        else state.selectedRepos.delete(cb.value);
        updateRepoFilterLabel();
        renderAll();
      });
    });

    const langs = new Set();
    for (const repo of data.repos) {
      if (repo.primaryLanguage) langs.add(repo.primaryLanguage);
      for (const l of Object.keys(repo.languages || {})) langs.add(l);
    }
    const langSelect = $("languageSelect");
    langSelect.innerHTML =
      `<option value="all">All languages</option>` +
      [...langs]
        .sort()
        .map((l) => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`)
        .join("");

    updateRepoFilterLabel();
  }

  function updateRepoFilterLabel() {
    const count = state.selectedRepos.size;
    const total = state.allRepoNames.length;
    const label = $("repoFilterLabel");
    if (count === total) label.textContent = "All repos";
    else if (count === 0) label.textContent = "No repos";
    else label.textContent = `${count} repo${count > 1 ? "s" : ""}`;
  }

  function renderAll() {
    if (!state.data) return;
    const view = computeFilteredView();
    renderKPIs(view.kpis);
    renderCharts(view);
  }

  function bindUIEvents() {
    $("timeRangeSelect").addEventListener("change", (e) => {
      state.range = e.target.value;
      renderAll();
    });

    $("languageSelect").addEventListener("change", (e) => {
      state.language = e.target.value;
      renderAll();
    });

    $("commitModeSelect").addEventListener("change", (e) => {
      state.commitMode = e.target.value;
      renderAll();
    });

    $("repoFilterBtn").addEventListener("click", () => {
      const menu = $("repoDropdown");
      const open = menu.classList.toggle("hidden");
      $("repoFilterBtn").setAttribute("aria-expanded", String(!open));
    });

    $("selectAllRepos").addEventListener("click", () => {
      state.selectedRepos = new Set(state.allRepoNames);
      $("repoOptionsList")
        .querySelectorAll("input")
        .forEach((cb) => (cb.checked = true));
      updateRepoFilterLabel();
      renderAll();
    });

    $("clearAllRepos").addEventListener("click", () => {
      state.selectedRepos.clear();
      $("repoOptionsList")
        .querySelectorAll("input")
        .forEach((cb) => (cb.checked = false));
      updateRepoFilterLabel();
      renderAll();
    });

    $("betaToggle").addEventListener("click", (e) => {
      const btn = e.currentTarget;
      const next = btn.getAttribute("aria-checked") !== "true";
      btn.setAttribute("aria-checked", String(next));
      document.body.classList.toggle("neon-pulse", next);
    });

    $("notifBtn").addEventListener("click", () => {
      const pop = $("notifPopover");
      const hidden = pop.classList.toggle("hidden");
      $("notifBtn").setAttribute("aria-expanded", String(!hidden));
    });

    document.addEventListener("click", (e) => {
      if (!$("repoFilterContainer").contains(e.target)) {
        $("repoDropdown").classList.add("hidden");
        $("repoFilterBtn").setAttribute("aria-expanded", "false");
      }
      if (!e.target.closest(".notif-wrapper")) {
        $("notifPopover").classList.add("hidden");
        $("notifBtn").setAttribute("aria-expanded", "false");
      }
    });
  }

  async function init() {
    document.body.classList.add("neon-pulse");
    bindUIEvents();
    try {
      const res = await fetch("./data/stats.json", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.data = await res.json();

      if (state.data.generated_at) {
        const dt = new Date(state.data.generated_at);
        const formatted = dt.toUTCString().replace("GMT", "UTC");
        $("lastUpdatedText").textContent = `Last updated ${formatted}`;
        $("notifBody").innerHTML = `Synced via GitHub Actions<br/>Updated: <code>${escapeHtml(formatted)}</code>`;
      }

      populateFilters(state.data);
      renderAll();
      renderHeatmap();
    } catch {
      $("lastUpdatedText").textContent = "Last updated — waiting for first sync";
      ["commitsOverTime", "commitsPerRepo", "prsMerged", "languages"].forEach(
        (id) => toggleEmpty(`empty-${id}`, true)
      );
      renderHeatmap();
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
