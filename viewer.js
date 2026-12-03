"use strict";

const $ = (id) => document.getElementById(id);
const names = {
  task: "任务说明", agent: "Agent 活动", runtime: "运行日志",
  native_tool: "原生工具参数",
  exec: "命令执行", read_file: "读取文件", write_file: "写入文件", edit_file: "编辑文件",
};
const domains = {
  "Structural engineering": "结构工程", "Civil engineering": "土木工程",
  "Electrical engineering": "电气工程", "Mechanical engineering": "机械工程",
};
const harnessOrder = ["custom", "claude", "codex"];
const pageSize = 42;
const cache = new Map();
const loaders = new Map();
const state = { runs: [], run: null, trace: null, page: 0, filter: "all", panel: "grade", current: null };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function control(text, className, callback, pressed) {
  const button = el("button", className, text);
  button.type = "button";
  if (pressed !== undefined) button.setAttribute("aria-pressed", pressed);
  button.addEventListener("click", callback);
  return button;
}

function short(text, max = 240) {
  if (typeof text !== "string") return "";
  return text.length <= max ? text : text.slice(0, max) + "…";
}

function duration(seconds) {
  if (!Number.isFinite(seconds)) return "耗时未记录";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return (h ? h + " 小时 " : "") + (m || h ? m + " 分" : s + " 秒");
}

function score(value) {
  return Number.isFinite(value) ? String(Number(value.toFixed(6))) : "—";
}

window.registerPleTrace = (trace) => {
  if (cache.size >= 5) cache.delete(cache.keys().next().value);
  cache.set(trace.id, trace);
  loaders.get(trace.id)?.remove();
  loaders.delete(trace.id);
  if (state.run?.id === trace.id) {
    state.trace = trace;
    renderTimeline();
    renderPanel();
    if (state.pendingStep !== null) jump(state.pendingStep);
  }
};

window.registerPleRuns = (runs) => {
  state.runs = runs;
  const tasks = new Map(runs.map((run) => [run.taskKey, run]));
  const groups = Object.entries(domains).map(([domain, label]) => {
    const group = el("optgroup");
    group.label = label;
    for (const run of tasks.values()) {
      if (run.domain !== domain) continue;
      const option = el("option", "", run.taskName);
      option.value = run.taskKey;
      group.append(option);
    }
    return group;
  });
  $("tasks").replaceChildren(...groups);
  $("coverage").textContent = "PLE · " + tasks.size + " 项任务 · " + runs.length + " 条运行";
  openHash();
};

function findTask(key, harness = "custom") {
  const runs = state.runs.filter((run) => run.taskKey === key || run.task === key);
  return runs.find((run) => run.harness === harness) || runs[0];
}

function openHash() {
  const [id, step] = location.hash.slice(1).split("/");
  const run = state.runs.find((item) => item.id === id || item.task + "-" + item.harness === id) || findTask(id)
    || state.runs.find((item) => item.id === "mep-codex") || state.runs[0];
  pick(run, /^\d+$/.test(step ?? "") ? Number(step) : null);
}

function pick(run, step = null) {
  if (!run) return;
  if (run.id === state.run?.id) {
    state.pendingStep = step;
    if (step !== null) jump(step);
    return;
  }
  Object.assign(state, { run, trace: cache.get(run.id), page: 0, filter: "all", panel: "grade", current: null, pendingStep: step });
  $("search").value = "";
  history.replaceState(null, "", "#" + run.id + (step === null ? "" : "/" + step));
  renderNav();
  $("harness").textContent = run.harnessName;
  $("task-title").textContent = run.taskName;
  $("run-meta").textContent = [domains[run.domain], duration(run.seconds), run.evidence.toolCalls.toLocaleString() + " 次工具请求"].filter(Boolean).join(" · ");
  renderTimeline();
  renderPanel();
  if (state.trace) {
    if (step !== null) jump(step);
    return;
  }
  if (loaders.has(run.id)) return;
  const script = document.createElement("script");
  script.src = "data/" + run.id + ".js";
  script.addEventListener("error", () => {
    loaders.delete(run.id);
    if (state.run.id === run.id) {
      $("empty").hidden = false;
      $("empty").setAttribute("role", "alert");
      $("empty").textContent = "轨迹读取失败，请确认 data 目录与页面同在。";
    }
  });
  loaders.set(run.id, script);
  document.head.append(script);
}

function renderNav() {
  const { run, runs } = state;
  $("tasks").value = run.taskKey;
  const others = runs.filter((item) => item.taskKey === run.taskKey);
  others.sort((a, b) => harnessOrder.indexOf(a.harness) - harnessOrder.indexOf(b.harness));
  $("runs").replaceChildren(...others.map((item) => {
    const button = control(null, "run-option", () => pick(item), item.id === run.id);
    const line = el("span", "line");
    line.append(el("span", "", item.harnessName), el("code", "", score(item.score)));
    button.append(line, el("p", "", item.outcome));
    return button;
  }));

  $("landmarks").replaceChildren(...run.landmarks.map((mark) => {
    const button = control(null, "landmark", () => jump(mark.step));
    button.append(el("code", "", "#" + mark.step), el("span", "", mark.label));
    return button;
  }));
}

function isError(step) {
  return step.calls.some((call) => call.error) || step.native.some((entry) => entry.kind === "runtime");
}

function matchText(step, query) {
  if (!query) return true;
  if (/^#?\d+$/.test(query) && step.id === Number(query.replace("#", ""))) return true;
  return [
    step.message,
    ...step.native.map((entry) => entry.text),
    ...step.calls.flatMap((call) => [call.name, call.input, call.output]),
  ].some((text) => text && text.toLowerCase().includes(query));
}

function visibleSteps() {
  if (!state.trace) return [];
  const query = $("search").value.trim().toLowerCase();
  if (state.filter === "unmatched") {
    return state.trace.unmatched.map((entry, i) => ({
      id: "log-" + i, role: "agent", message: "", calls: [], native: [entry], unmatched: true,
    })).filter((step) => matchText(step, query));
  }
  return state.trace.steps.filter((step) => {
    const model = step.message && step.id === state.run.landmarks.find((mark) => mark.label === "本次运行的关键动作")?.step;
    if (state.filter === "model" && !model) return false;
    if (state.filter === "tools" && step.calls.length === 0) return false;
    if (state.filter === "errors" && !isError(step)) return false;
    return matchText(step, query);
  });
}

function renderFilters() {
  const options = [["all", "全部"], ["model", "含步骤摘要"], ["tools", "工具"], ["errors", "异常"]];
  if (state.run.evidence.unmatched) {
    options.push(["unmatched", "未对齐 " + state.run.evidence.unmatched]);
  }
  $("filters").replaceChildren(...options.map(([value, name]) => control(name, "choice", () => {
    state.filter = value;
    state.page = 0;
    renderTimeline();
    $("filters").querySelector('[aria-pressed="true"]').focus();
  }, state.filter === value)));
}

function eventRow(step) {
  const error = isError(step);
  const entry = step.native.find((item) => item.kind !== "native_tool")
    || (step.unmatched ? step.native[0] : null);
  const call = step.calls[0];
  const label = step.role === "task" ? names.task : entry ? names[entry.kind] : step.message ? names[step.role] : names[call?.name] || call?.name || "记录";
  const button = control(null, "event" + (error ? " error" : ""), () => selectStep(step));
  button.dataset.step = step.id;
  if (state.current?.id === step.id) button.setAttribute("aria-current", "true");
  const index = el("span", "event-index", step.unmatched ? "日志" : step.id);
  const content = el("span", "event-content");
  const type = el("span", "event-type");
  type.append(el("span", "", label));
  if (call && (entry || step.message)) type.append(el("span", "", "· " + (names[call.name] || call.name)));
  if (step.calls.length > 1) type.append(el("small", "", "× " + step.calls.length));
  if (error) type.append(el("span", "error-label", "· 有异常记录"));
  content.append(type);
  const message = step.message || entry?.text;
  if (message) content.append(el("span", "event-summary", short(message)));
  if (call) content.append(el("span", "event-summary mono" + (message ? " plus" : ""), short(call.target || call.input, 210)));
  button.append(index, content);
  const item = el("li");
  item.append(button);
  return item;
}

function renderTimeline() {
  renderFilters();
  const rows = visibleSteps();
  const first = state.page * pageSize;
  const last = Math.min(first + pageSize, rows.length);
  const note = $("record-note");
  if (state.filter === "unmatched") {
    note.textContent = "这些原生模型或运行日志按源文件顺序排列，但未能与具体工具步骤可靠对齐。";
  } else {
    note.textContent = "按原始步骤查看模型消息、工具参数和工具回包。原生消息只在能匹配工具请求时对齐。";
  }
  $("timeline").replaceChildren(...rows.slice(first, last).map(eventRow));
  const empty = $("empty");
  empty.removeAttribute("role");
  empty.hidden = rows.length > 0;
  empty.textContent = !state.trace ? "正在加载轨迹…" : (!state.run.evidence.traceAvailable && state.filter !== "unmatched")
    ? "该运行未保存 Harbor 步骤。可在评分和来源面板查看现有记录。"
    : "当前没有匹配的记录。";
  $("page-count").textContent = rows.length ? (first + 1) + " – " + last + " / " + rows.length + " 条记录" : "0 条记录";
  $("prev").disabled = first === 0;
  $("next").disabled = last >= rows.length;
  $("flow").scrollTop = 0;
}

function setPanel(name, scroll = false) {
  state.panel = name;
  renderPanel();
  if (scroll && window.matchMedia("(max-width: 840px)").matches) {
    $("inspector").scrollIntoView({ block: "start" });
  }
}

function selectStep(step, scroll = true) {
  state.current = step;
  if (!step.unmatched) history.replaceState(null, "", "#" + state.run.id + "/" + step.id);
  $("timeline").querySelector('[aria-current="true"]')?.removeAttribute("aria-current");
  const item = $("timeline").querySelector('[data-step="' + step.id + '"]');
  item?.setAttribute("aria-current", "true");
  setPanel("event", scroll);
}

function jump(id) {
  if (!state.trace) return;
  const i = state.trace.steps.findIndex((step) => step.id === id);
  if (i === -1) return;
  state.pendingStep = null;
  $("search").value = "";
  state.filter = "all";
  state.page = Math.floor(i / pageSize);
  renderTimeline();
  selectStep(state.trace.steps[i], false);
  $("timeline").querySelector('[data-step="' + id + '"]')?.scrollIntoView({ block: "nearest" });
}

function article(label, text, css = "fact") {
  const card = el("article", css);
  card.append(el("h3", "", label));
  if (text) card.append(el("p", "", text));
  return card;
}

function record(label, value) {
  const box = el("div", "detail-block");
  box.append(el("h3", "", label), el("pre", "source-path", value));
  return box;
}


function renderGrade(root) {
  const { run } = state;
  const comparison = el("a", "case-link", "查看本题三组表现");
  comparison.href = "diagnosis.html#case-" + run.task;
  root.append(
    el("div", "score", score(run.score)),
    el("p", "score-status", run.outcome),
    article("关键动作及验收", run.gradeSummary),
    comparison,
  );
  if (run.regrade) {
    root.append(el("p", "small", "分数来自对同一交付件的评分回放。"));
  }
}

function renderEvent(root) {
  const step = state.current;
  if (!step) {
    root.append(el("p", "details-note", "在时间线里选择一个步骤。"));
    return;
  }
  root.append(el("h3", "detail-head", "步骤 #" + step.id));
  if (step.message) root.append(article("步骤摘要", step.message));
  for (const call of step.calls) {
    const heading = call.name + (step.calls.length > 1 ? " · " + call.id : "");
    root.append(article(heading, call.output, "detail" + (call.error ? " error" : "")));
  }
}

function renderSource(root) {
  const { run } = state;
  const source = run.evidence;
  const provider = run.batch === "pilot" && run.harness === "codex"
    ? "DeepSeek 官方端点" : "SinapisAI DeepSeek";
  root.append(
    el("h3", "detail-head", "运行记录"),
    record("配置", run.harnessName + " · " + provider),
    record("已保留记录", source.steps + " 步 · " + source.toolCalls + " 次工具调用 · " + source.toolOutputs + " 条有回包"),
    el("p", "details-note", "工具类型与状态来自保存的 Harbor 轨迹；工程动作摘要来自逐题复核。"),
  );
  if (source.omittedSteps) {
    root.append(el("p", "small", "原始轨迹在中途省略了 " + source.omittedSteps + " 步。"));
  }
}

function renderPanel() {
  $("inspector").scrollTop = 0;
  document.querySelectorAll("[data-panel]").forEach((tab) => tab.setAttribute("aria-pressed", tab.dataset.panel === state.panel));
  const panel = $("inspect-content");
  panel.replaceChildren();
  const render = { grade: renderGrade, event: renderEvent, source: renderSource }[state.panel];
  render(panel);
}

$("search").addEventListener("input", () => {
  state.page = 0;
  renderTimeline();
});
$("prev").addEventListener("click", () => {
  state.page--;
  renderTimeline();
});
$("next").addEventListener("click", () => {
  state.page++;
  renderTimeline();
});
document.querySelectorAll("[data-panel]").forEach((tab) => {
  tab.addEventListener("click", () => setPanel(tab.dataset.panel));
});
$("show-grade").addEventListener("click", () => setPanel("grade", true));
$("show-source").addEventListener("click", () => setPanel("source", true));
$("tasks").addEventListener("change", (event) => pick(findTask(event.target.value, state.run?.harness)));
window.addEventListener("hashchange", openHash);
