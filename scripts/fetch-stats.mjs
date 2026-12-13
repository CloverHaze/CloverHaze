import fs from "node:fs";
import path from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "CloverHaze";
const TOKEN = process.env.GITHUB_TOKEN;

if (!TOKEN) {
  console.error("Missing GITHUB_TOKEN environment variable.");
  process.exit(1);
}

const LEVEL_MAP = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

async function graphql(query, variables = {}) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "CloverHaze-Dashboard-Bot",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GraphQL HTTP ${res.status}: ${text}`);
  }
  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

function median(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function pctDelta(curr, prev) {
  if (prev === null || prev === undefined) return null;
  if (prev === 0 && curr === 0) return 0;
  if (prev === 0) return curr > 0 ? 100 : 0;
  return Number((((curr - prev) / prev) * 100).toFixed(1));
}

function computeStreaks(days) {
  let longest = 0;
  let running = 0;
  for (const d of days) {
    if (d.count > 0) {
      running += 1;
      if (running > longest) longest = running;
    } else {
      running = 0;
    }
  }

  let current = 0;
  for (let i = days.length - 1; i >= 0; i -= 1) {
    if (days[i].count > 0) {
      current += 1;
    } else if (i === days.length - 1) {
      // Allow today to still be 0 without breaking yesterday's active streak
      continue;
    } else {
      break;
    }
  }
  return { current, longest };
}

async function main() {
  const now = new Date();
  const from = new Date(now);
  from.setUTCDate(from.getUTCDate() - 364);

  const query = `
    query($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
          nodes {
            name
            stargazerCount
            primaryLanguage { name }
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node { name }
              }
            }
          }
        }
        contributionsCollection(from: $from, to: $to) {
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
                contributionLevel
              }
            }
          }
          commitContributionsByRepository(maxRepositories: 100) {
            repository {
              name
              stargazerCount
              primaryLanguage { name }
              languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
                edges {
                  size
                  node { name }
                }
              }
            }
            contributions(first: 100) {
              nodes {
                occurredAt
                commitCount
              }
            }
          }
          pullRequestContributions(first: 100) {
            nodes {
              pullRequest {
                repository { name }
                createdAt
                mergedAt
                merged
              }
            }
          }
        }
      }
    }
  `;

  const data = await graphql(query, {
    login: USERNAME,
    from: from.toISOString(),
    to: now.toISOString(),
  });

  const user = data.user;
  const col = user.contributionsCollection;

  // Build contribution calendar
  const contributionCalendar = [];
  for (const wk of col.contributionCalendar.weeks) {
    for (const day of wk.contributionDays) {
      contributionCalendar.push({
        date: day.date,
        count: day.contributionCount,
        level: LEVEL_MAP[day.contributionLevel] ?? 0,
      });
    }
  }

  // Merge repos from owned public repos + commitContributionsByRepository
  const repoMap = new Map();
  function ensureRepo(r) {
    if (!repoMap.has(r.name)) {
      const langs = {};
      for (const edge of r.languages?.edges || []) {
        langs[edge.node.name] = edge.size;
      }
      repoMap.set(r.name, {
        name: r.name,
        stars: r.stargazerCount || 0,
        primaryLanguage: r.primaryLanguage?.name || null,
        languages: langs,
        commitsByDate: {},
      });
    }
    return repoMap.get(r.name);
  }

  for (const r of user.repositories.nodes || []) {
    ensureRepo(r);
  }

  for (const item of col.commitContributionsByRepository || []) {
    const repo = ensureRepo(item.repository);
    for (const node of item.contributions.nodes || []) {
      const dateStr = node.occurredAt.slice(0, 10);
      repo.commitsByDate[dateStr] =
        (repo.commitsByDate[dateStr] || 0) + node.commitCount;
    }
  }

  // PRs merged
  const prs = [];
  for (const node of col.pullRequestContributions.nodes || []) {
    const pr = node.pullRequest;
    if (!pr || !pr.merged || !pr.mergedAt) continue;
    const createdMs = new Date(pr.createdAt).getTime();
    const mergedMs = new Date(pr.mergedAt).getTime();
    const mergeHours = Math.max(0, (mergedMs - createdMs) / 3600000);
    prs.push({
      repo: pr.repository?.name || "unknown",
      createdAt: pr.createdAt,
      mergedAt: pr.mergedAt,
      mergeHours: Number(mergeHours.toFixed(2)),
    });
  }

  const repos = [...repoMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  const totalStars = repos.reduce((sum, r) => sum + r.stars, 0);
  const streaks = computeStreaks(contributionCalendar);

  // Precompute periods & period-over-period deltas
  const ranges = { week: 7, month: 30, quarter: 90, year: 365 };
  const periods = {};
  const todayUtc = new Date(now);
  todayUtc.setUTCHours(0, 0, 0, 0);

  for (const [key, days] of Object.entries(ranges)) {
    const end = new Date(todayUtc);
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - (days - 1));

    const prevEnd = new Date(start);
    prevEnd.setUTCDate(prevEnd.getUTCDate() - 1);
    const prevStart = new Date(prevEnd);
    prevStart.setUTCDate(prevStart.getUTCDate() - (days - 1));

    const startStr = start.toISOString().slice(0, 10);
    const endStr = end.toISOString().slice(0, 10);
    const prevStartStr = prevStart.toISOString().slice(0, 10);
    const prevEndStr = prevEnd.toISOString().slice(0, 10);
    const hasPrevWindow = key !== "year";

    let currCommits = 0;
    let prevCommits = 0;
    const currRepos = new Set();
    const prevRepos = new Set();

    for (const r of repos) {
      for (const [d, c] of Object.entries(r.commitsByDate)) {
        if (d >= startStr && d <= endStr) {
          currCommits += c;
          if (c > 0) currRepos.add(r.name);
        } else if (hasPrevWindow && d >= prevStartStr && d <= prevEndStr) {
          prevCommits += c;
          if (c > 0) prevRepos.add(r.name);
        }
      }
    }

    let currPRs = 0;
    let prevPRs = 0;
    const currMerge = [];
    const prevMerge = [];

    for (const pr of prs) {
      const d = pr.mergedAt.slice(0, 10);
      if (d >= startStr && d <= endStr) {
        currPRs += 1;
        currMerge.push(pr.mergeHours);
      } else if (hasPrevWindow && d >= prevStartStr && d <= prevEndStr) {
        prevPRs += 1;
        prevMerge.push(pr.mergeHours);
      }
    }

    const currMed = median(currMerge);
    const prevMed = hasPrevWindow ? median(prevMerge) : null;

    periods[key] = {
      commits: currCommits,
      commitsDelta: hasPrevWindow ? pctDelta(currCommits, prevCommits) : null,
      prsMerged: currPRs,
      prsMergedDelta: hasPrevWindow ? pctDelta(currPRs, prevPRs) : null,
      reposContributed: currRepos.size,
      reposContributedDelta: hasPrevWindow
        ? pctDelta(currRepos.size, prevRepos.size)
        : null,
      stars: totalStars,
      starsDelta: 0,
      currentStreak: streaks.current,
      currentStreakDelta: 0,
      longestStreak: streaks.longest,
      longestStreakDelta: 0,
      medianMergeHours: currMed !== null ? Number(currMed.toFixed(2)) : null,
      medianMergeDelta:
        currMed !== null && prevMed !== null ? pctDelta(currMed, prevMed) : null,
    };
  }

  const output = {
    username: USERNAME,
    generated_at: now.toISOString(),
    streaks: {
      current: streaks.current,
      currentDelta: 0,
      longest: streaks.longest,
      longestDelta: 0,
    },
    periods,
    repos,
    prs,
    contributionCalendar,
  };

  const outPath = path.resolve("dashboard/data/stats.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(output, null, 2));
  console.log(
    `Wrote ${outPath} (${repos.length} repos, ${prs.length} merged PRs, ${contributionCalendar.length} days)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
