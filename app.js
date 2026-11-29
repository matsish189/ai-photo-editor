/* AI Photo Editor — UI state, rendering and request handling. */

(function () {
  "use strict";

  const API = "https://gen.pollinations.ai";
  const { fetchModels, priceRows, sortPrice } = window.Pollinations;

  const DEFAULT_MODEL = {
    t2i: "black-forest-labs/flux.1-schnell",
    i2i: "black-forest-labs/flux.2-klein-4b",
  };

  const PREFS_KEY = "aie.prefs";
  const TABS = ["t2i", "i2i", "rates"];

  const ERROR_MESSAGES = {
    UNAUTHORIZED: "Your session has expired. Sign in with Pollinations again.",
    KEY_BUDGET_EXHAUSTED:
      "You reached the spending limit you set for this app. Raise it in the Pollinations dashboard.",
    INSUFFICIENT_BALANCE: "Not enough pollen for this request. Try a cheaper model or top up.",
    QUEST_POLLEN_ONLY: "This model needs paid balance. Pick a Quest model or top up.",
    QUEST_POLLEN_RESTRICTED: "Your Quest balance unlocks after your first top-up.",
  };

  const SORTS = {
    name: (a, b) => a.title.localeCompare(b.title),
    popular: (a, b) => requests(b) - requests(a),
    newest: (a, b) => b.addedDate - a.addedDate,
    "price-asc": (a, b) => sortPrice(a) - sortPrice(b),
    "price-desc": (a, b) => sortPrice(b) - sortPrice(a),
    quest: (a, b) =>
      a.paidOnly === b.paidOnly ? a.title.localeCompare(b.title) : a.paidOnly ? 1 : -1,
  };

  const state = {
    models: [],
    tab: "t2i",
    rates: { status: "all", search: "", sort: "name" },
    t2i: {
      selectedId: null,
      resultUrl: null,
      resultBlob: null,
      busy: false,
      size: "512x512",
      guidance: 7,
    },
    i2i: {
      selectedId: null,
      file: null,
      previewUrl: null,
      resultUrl: null,
      resultBlob: null,
      busy: false,
    },
  };

  let currentKey = null;
  const timers = {};

  const $ = (id) => document.getElementById(id);

  function requests(model) {
    return (model.health && model.health.requests) || 0;
  }

  /* ------------------------------------------------------------- prefs */

  function loadPrefs() {
    try {
      const raw = sessionStorage.getItem(PREFS_KEY);
      if (!raw) return;
      const prefs = JSON.parse(raw);
      if (SORTS[prefs.sort]) state.rates.sort = prefs.sort;
      if (["all", "healthy", "issues"].includes(prefs.status)) state.rates.status = prefs.status;
      if (typeof prefs.modelT2i === "string") state.t2i.selectedId = prefs.modelT2i;
      if (typeof prefs.modelI2i === "string") state.i2i.selectedId = prefs.modelI2i;
      if (typeof prefs.sizeT2i === "string") state.t2i.size = prefs.sizeT2i;
      if (Number.isInteger(prefs.guidanceT2i)) state.t2i.guidance = prefs.guidanceT2i;
    } catch (error) {
      /* storage unavailable or corrupt: keep defaults */
    }
  }

  function savePrefs() {
    try {
      sessionStorage.setItem(
        PREFS_KEY,
        JSON.stringify({
          sort: state.rates.sort,
          status: state.rates.status,
          modelT2i: state.t2i.selectedId,
          modelI2i: state.i2i.selectedId,
          sizeT2i: state.t2i.size,
          guidanceT2i: state.t2i.guidance,
        })
      );
    } catch (error) {
      /* storage unavailable: not fatal */
    }
  }

  /* -------------------------------------------------------- text options */

  function fillControls() {
    const size = $("size-t2i");
    if ([...size.options].some((option) => option.value === state.t2i.size)) {
      size.value = state.t2i.size;
    }

    const guidance = $("guidance-t2i");
    guidance.textContent = "";
    for (let value = 1; value <= 30; value += 1) {
      const option = document.createElement("option");
      option.value = String(value);
      option.textContent = String(value);
      guidance.appendChild(option);
    }
    const chosen = Number(state.t2i.guidance);
    guidance.value = String(chosen >= 1 && chosen <= 30 ? chosen : 7);

    size.addEventListener("change", () => {
      state.t2i.size = size.value;
      savePrefs();
    });

    guidance.addEventListener("change", () => {
      state.t2i.guidance = Number(guidance.value);
      savePrefs();
    });
  }

  /* ---------------------------------------------------------------- auth */
  function updateButtons() {
    for (const tab of ["t2i", "i2i"]) {
      const button = $("run-" + tab);
      const busy = state[tab].busy;
      if (button) button.disabled = !currentKey || busy;
      const hint = $("hint-" + tab);
      if (hint) hint.hidden = !!currentKey;
    }
  }

  function wireAuth() {
    const element = document.querySelector("polli-connect");
    if (!element) {
      updateButtons();
      return;
    }

    const sync = () => {
      currentKey = element.apiKey || null;
      updateButtons();
    };

    element.addEventListener("change", sync);

    if (window.customElements && customElements.whenDefined) {
      customElements.whenDefined("polli-connect").then(() => {
        sync();
        setTimeout(sync, 300);
        setTimeout(sync, 1200);
      });
    }

    // If the CDN script never arrives, say so instead of leaving a dead header.
    setTimeout(() => {
      if (!customElements.get("polli-connect")) {
        const auth = document.querySelector(".auth");
        if (auth && !auth.querySelector(".auth-fallback")) {
          const note = document.createElement("p");
          note.className = "hint auth-fallback";
          note.textContent = "Sign-in is unavailable: the Pollinations connect script did not load.";
          auth.appendChild(note);
        }
      }
    }, 6000);

    sync();
  }

  /* ---------------------------------------------------------------- tabs */

  function selectTab(name) {
    if (!TABS.includes(name)) name = "t2i";
    state.tab = name;

    for (const button of document.querySelectorAll("[role='tab']")) {
      const active = button.dataset.tab === name;
      button.setAttribute("aria-selected", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
      const panel = $("panel-" + button.dataset.tab);
      if (panel) panel.hidden = !active;
    }

    if (location.hash !== "#" + name) {
      history.replaceState(null, "", "#" + name);
    }
  }

  function wireTabs() {
    const buttons = [...document.querySelectorAll("[role='tab']")];

    buttons.forEach((button, index) => {
      button.addEventListener("click", () => selectTab(button.dataset.tab));

      // Arrow keys move between tabs, as expected of the ARIA tabs pattern.
      button.addEventListener("keydown", (event) => {
        let next = null;
        if (event.key === "ArrowRight") next = (index + 1) % buttons.length;
        else if (event.key === "ArrowLeft") next = (index - 1 + buttons.length) % buttons.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = buttons.length - 1;
        if (next === null) return;

        event.preventDefault();
        buttons[next].focus();
        selectTab(buttons[next].dataset.tab);
      });
    });
  }

  /* -------------------------------------------------------------- models */

  function populateSelect(select, models, selectedId) {
    select.textContent = "";

    for (const [label, list] of [
      ["Official", models.filter((m) => !m.community)],
      ["Community", models.filter((m) => m.community)],
    ]) {
      if (!list.length) continue;
      const group = document.createElement("optgroup");
      group.label = label;
      for (const model of list) {
        const option = document.createElement("option");
        option.value = model.id;
        option.textContent = model.title + " · " + (model.paidOnly ? "Paid" : "Quest");
        group.appendChild(option);
      }
      select.appendChild(group);
    }

    if (selectedId && models.some((m) => m.id === selectedId)) {
      select.value = selectedId;
    }
  }

  function pickDefault(models, preferred) {
    if (models.some((m) => m.id === preferred)) return preferred;
    const quest = models.filter((m) => !m.paidOnly).sort((a, b) => sortPrice(a) - sortPrice(b));
    return (quest[0] || models[0] || {}).id || null;
  }

  function renderPrice(tab) {
    const target = $("price-" + tab);
    const model = state.models.find((m) => m.id === state[tab].selectedId);
    target.textContent = "";
    if (!model) return;

    const op = tab === "i2i" ? "edit" : "generate";
    const rows = priceRows(model, op);

    const balance = document.createElement("div");
    const balanceLabel = document.createElement("dt");
    balanceLabel.textContent = "Balance";
    const balanceValue = document.createElement("dd");
    const chip = document.createElement("span");
    chip.className = "chip " + (model.paidOnly ? "paid" : "quest");
    chip.textContent = model.paidOnly ? "Paid" : "Quest";
    balanceValue.appendChild(chip);
    balance.append(balanceLabel, balanceValue);
    target.appendChild(balance);

    for (const row of rows) {
      const wrap = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = row.label;
      const dd = document.createElement("dd");
      dd.textContent = row.value;
      wrap.append(dt, dd);
      target.appendChild(wrap);
    }
  }

  function setupModels() {
    const generateModels = state.models.filter((m) => m.canGenerate);
    const editModels = state.models.filter((m) => m.canEdit);

    const t2iSelect = $("model-t2i");
    const i2iSelect = $("model-i2i");

    state.t2i.selectedId = pickDefault(generateModels, state.t2i.selectedId || DEFAULT_MODEL.t2i);
    state.i2i.selectedId = pickDefault(editModels, state.i2i.selectedId || DEFAULT_MODEL.i2i);

    populateSelect(t2iSelect, generateModels, state.t2i.selectedId);
    populateSelect(i2iSelect, editModels, state.i2i.selectedId);

    t2iSelect.addEventListener("change", () => {
      state.t2i.selectedId = t2iSelect.value;
      renderPrice("t2i");
      savePrefs();
    });

    i2iSelect.addEventListener("change", () => {
      state.i2i.selectedId = i2iSelect.value;
      renderPrice("i2i");
      savePrefs();
    });

    renderPrice("t2i");
    renderPrice("i2i");
    savePrefs();
  }

  /* --------------------------------------------------------------- rates */

  function matchesSearch(model, query) {
    if (!query) return true;
    const haystack = [model.title, model.id, model.publisher]
      .concat(model.aliases)
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  }

  function matchesStatus(model, status) {
    if (status === "all") return true;
    const health = (model.health && model.health.status) || "unknown";
    return status === "healthy" ? health === "healthy" : health !== "healthy";
  }

  function healthChip(health) {
    const status = (health && health.status) || "unknown";
    const rate =
      health && typeof health.success_rate === "number"
        ? Math.round(health.success_rate) + "%"
        : "";
    const chip = document.createElement("span");
    chip.className = "chip health " + status;
    const label = status.charAt(0).toUpperCase() + status.slice(1);
    chip.textContent = label + (rate ? " " + rate : "");
    return chip;
  }

  function buildCard(model, op) {
    const card = document.createElement("article");
    card.className = "card";

    const head = document.createElement("div");
    head.className = "card-head";
    const title = document.createElement("h4");
    title.textContent = model.title;
    head.append(title, healthChip(model.health));

    const description = document.createElement("p");
    description.className = "card-desc";
    description.textContent = model.description;

    const meta = document.createElement("p");
    meta.className = "card-meta";
    const bits = [];
    if (model.publisher) bits.push(model.publisher);
    if (model.rpm !== null) bits.push(model.rpm + " RPM");
    if (requests(model)) bits.push(requests(model).toLocaleString() + " requests");
    meta.textContent = bits.join(" · ");

    const id = document.createElement("p");
    id.className = "card-id";
    id.textContent = model.id;

    const prices = document.createElement("dl");
    prices.className = "prices";

    const balanceRow = document.createElement("div");
    const balanceLabel = document.createElement("dt");
    balanceLabel.textContent = "Balance";
    const balanceValue = document.createElement("dd");
    const chip = document.createElement("span");
    chip.className = "chip " + (model.paidOnly ? "paid" : "quest");
    chip.textContent = model.paidOnly ? "Paid" : "Quest";
    balanceValue.appendChild(chip);
    balanceRow.append(balanceLabel, balanceValue);
    prices.appendChild(balanceRow);

    for (const row of priceRows(model, op)) {
      const wrap = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = row.label;
      const dd = document.createElement("dd");
      dd.textContent = row.value;
      wrap.append(dt, dd);
      prices.appendChild(wrap);
    }

    card.append(head, description, meta, id, prices);
    return card;
  }

  function fillCards(container, models, op) {
    container.textContent = "";
    if (!models.length) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "Nothing matches.";
      container.appendChild(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const model of models) fragment.appendChild(buildCard(model, op));
    container.appendChild(fragment);
  }

  function allDetails() {
    return [...document.querySelectorAll("#rates-body details")];
  }

  function syncToggleAll() {
    const groups = allDetails();
    const anyOpen = groups.some((details) => details.open);
    const button = $("toggleAll");
    button.textContent = anyOpen ? "Collapse all" : "Expand all";
  }

  function setAllOpen(open) {
    for (const details of allDetails()) details.open = open;
    syncToggleAll();
  }

  function renderRates() {
    const { status, search, sort } = state.rates;
    const query = search.trim().toLowerCase();
    const compare = SORTS[sort] || SORTS.name;

    for (const [key, op, filter] of [
      ["t2i", "generate", (m) => m.canGenerate],
      ["i2i", "edit", (m) => m.canEdit],
    ]) {
      const all = state.models.filter(filter);
      const shown = all
        .filter((m) => matchesSearch(m, query) && matchesStatus(m, status))
        .sort(compare);
      const official = shown.filter((m) => !m.community);
      const community = shown.filter((m) => m.community);

      fillCards($("cards-" + key + "-official"), official, op);
      fillCards($("cards-" + key + "-community"), community, op);

      $("count-" + key).textContent =
        shown.length === all.length
          ? all.length + " models"
          : shown.length + " of " + all.length;
      $("gcount-" + key + "-official").textContent = official.length;
      $("gcount-" + key + "-community").textContent = community.length;
    }

    $("resultCount").textContent = state.models.length + " image models";
    $("clearFilters").hidden =
      status === "all" && sort === "name" && state.rates.search === "";
  }

  function wireRates() {
    $("statusFilter").addEventListener("change", (event) => {
      state.rates.status = event.target.value;
      renderRates();
      setAllOpen(true);
      savePrefs();
    });

    $("sortBy").addEventListener("change", (event) => {
      state.rates.sort = event.target.value;
      renderRates();
      savePrefs();
    });

    let timer = null;
    $("search").addEventListener("input", (event) => {
      state.rates.search = event.target.value;
      clearTimeout(timer);
      timer = setTimeout(() => {
        renderRates();
        // A filtered list is useless while collapsed, so open everything.
        if (state.rates.search.trim()) setAllOpen(true);
      }, 120);
    });

    $("clearFilters").addEventListener("click", () => {
      state.rates = { status: "all", search: "", sort: "name" };
      $("statusFilter").value = "all";
      $("sortBy").value = "name";
      $("search").value = "";
      renderRates();
      savePrefs();
      $("search").focus();
    });

    $("toggleAll").addEventListener("click", () => {
      const anyOpen = allDetails().some((details) => details.open);
      setAllOpen(!anyOpen);
    });

    for (const details of allDetails()) {
      details.addEventListener("toggle", syncToggleAll);
    }

    // "/" jumps to the model search, the usual shortcut in catalogue pages.
    document.addEventListener("keydown", (event) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      const tag = (event.target.tagName || "").toLowerCase();
      if (["input", "textarea", "select"].includes(tag) || event.target.isContentEditable) return;
      if ($("disclaimer").open) return;
      event.preventDefault();
      selectTab("rates");
      $("search").focus();
    });

    syncToggleAll();
  }

  /* ------------------------------------------------------------ generate */

  function setStatus(tab, kind, text) {
    const element = $("status-" + tab);
    element.className = "status " + kind;
    element.textContent = text;
  }

  function startTimer(tab, label) {
    const started = Date.now();
    clearInterval(timers[tab]);
    const tick = () => {
      const seconds = Math.floor((Date.now() - started) / 1000);
      setStatus(tab, "info", label + (seconds >= 1 ? " " + seconds + "s" : "") + "…");
    };
    tick();
    timers[tab] = setInterval(tick, 1000);
  }

  function stopTimer(tab) {
    clearInterval(timers[tab]);
    timers[tab] = null;
  }

  function setBusy(tab, busy) {
    state[tab].busy = busy;
    const button = $("run-" + tab);
    button.textContent = busy ? "Working…" : tab === "i2i" ? "Edit photo" : "Generate";
    $("model-" + tab).disabled = busy;
    updateButtons();
  }

  function downloadName(tab) {
    const id = state[tab].selectedId || "image";
    const slug = id.split("/").pop().replace(/[^a-z0-9.-]+/gi, "-");
    return "pollinations-" + slug + "-" + Date.now() + ".png";
  }

  function showResult(tab, src, blob) {
    const container = $("result-" + tab);
    container.textContent = "";

    state[tab].resultUrl = src;
    state[tab].resultBlob = blob || null;

    const image = document.createElement("img");
    image.src = src;
    image.alt = tab === "i2i" ? "Edited image" : "Generated image";

    const actions = document.createElement("div");
    actions.className = "result-actions";

    const link = document.createElement("a");
    link.href = src;
    link.download = downloadName(tab);
    link.className = "button-like";
    link.textContent = "Download";

    const reuse = document.createElement("button");
    reuse.type = "button";
    reuse.className = "ghost";
    reuse.textContent = "Edit this image";
    reuse.addEventListener("click", () => {
      if (!state[tab].resultBlob) {
        setStatus(tab, "error", "This image cannot be reused as input.");
        return;
      }
      useAsInput(state[tab].resultBlob);
    });

    actions.append(link, reuse);
    container.append(image, actions);
    container.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function b64ToBlob(b64, type) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: type || "image/png" });
  }

  function errorMessage(status, data, rawText) {
    const code = data && data.error && data.error.code;
    if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];

    const detail =
      (data && data.error && (data.error.message || data.error)) ||
      (data && data.message) ||
      (rawText || "").slice(0, 200);

    const text = typeof detail === "string" ? detail : JSON.stringify(detail);
    return "HTTP " + status + ": " + (text || "request failed");
  }

  async function readResponse(response) {
    const text = await response.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (error) {
      /* not JSON */
    }
    if (response.ok) return data;
    throw new Error(errorMessage(response.status, data, text));
  }

  function requestGenerate(key, model, prompt, options) {
    const body = {
      prompt: prompt,
      model: model,
      size: options.size,
      n: 1,
      response_format: "b64_json",
    };

    // guidance_scale is accepted by the API but undocumented and model-dependent.
    if (options.guidance !== null) body.guidance_scale = options.guidance;
    if (options.seed !== null) body.seed = options.seed;

    return fetch(API + "/v1/images/generations", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
      },
      body: JSON.stringify(body),
    }).then(readResponse);
  }

  function requestEdit(key, model, prompt, file) {
    const form = new FormData();
    form.append("model", model);
    form.append("prompt", prompt);
    form.append("image", file, file.name || "photo.jpg");
    form.append("response_format", "b64_json");

    return fetch(API + "/v1/images/edits", {
      method: "POST",
      headers: { Authorization: "Bearer " + key },
      body: form,
    }).then(readResponse);
  }

  async function run(tab) {
    if (state[tab].busy) return;

    const key = currentKey;
    if (!key) {
      setStatus(tab, "error", "Please sign in with Pollinations first.");
      updateButtons();
      return;
    }

    const prompt = $("prompt-" + tab).value.trim();
    if (!prompt) {
      setStatus(tab, "error", "Write a prompt first.");
      $("prompt-" + tab).focus();
      return;
    }

    if (tab === "i2i" && !state.i2i.file) {
      setStatus(tab, "error", "Choose a photo first.");
      return;
    }

    const model = state[tab].selectedId;
    if (!model) {
      setStatus(tab, "error", "Pick a model first.");
      return;
    }

    let options = null;
    if (tab === "t2i") {
      const seedRaw = $("seed-t2i").value.trim();
      let seed = null;
      if (seedRaw) {
        if (!/^\d+$/.test(seedRaw) || Number(seedRaw) > 2147483647) {
          setStatus(tab, "error", "Seed must be a whole number from 0 to 2147483647.");
          $("seed-t2i").focus();
          return;
        }
        seed = Number(seedRaw);
      }

      options = {
        size: $("size-t2i").value,
        guidance: Number($("guidance-t2i").value) || null,
        seed: seed,
      };
    }

    const startedAt = Date.now();
    setBusy(tab, true);
    startTimer(tab, tab === "i2i" ? "Editing your photo" : "Generating");

    try {
      const data =
        tab === "i2i"
          ? await requestEdit(key, model, prompt, state.i2i.file)
          : await requestGenerate(key, model, prompt, options);

      const item = data && data.data && data.data[0];
      const src = item && (item.b64_json ? "data:image/png;base64," + item.b64_json : item.url);
      if (!src) throw new Error("No image came back.");

      let blob = null;
      if (item.b64_json) {
        blob = b64ToBlob(item.b64_json);
      } else if (item.url) {
        try {
          blob = await (await fetch(item.url)).blob();
        } catch (error) {
          blob = null; // cross-origin results may not be readable; download still works
        }
      }

      showResult(tab, src, blob);
      const seconds = Math.max(0.1, (Date.now() - startedAt) / 1000);
      setStatus(tab, "ok", "Done in " + seconds.toFixed(1) + "s.");
    } catch (error) {
      console.error("Request failed:", error.message);
      setStatus(tab, "error", error.message || String(error));
    } finally {
      stopTimer(tab);
      setBusy(tab, false);
    }
  }

  function wireGenerate() {
    $("run-t2i").addEventListener("click", () => run("t2i"));
    $("run-i2i").addEventListener("click", () => run("i2i"));

    for (const tab of ["t2i", "i2i"]) {
      $("prompt-" + tab).addEventListener("keydown", (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          event.preventDefault();
          run(tab);
        }
      });
    }
  }

  /* ------------------------------------------------------- file upload */

  function describeFile(file) {
    const kb = file.size / 1024;
    const size = kb >= 1024 ? (kb / 1024).toFixed(1) + " MB" : Math.max(1, Math.round(kb)) + " KB";
    return file.name + " · " + size + " — click to change";
  }

  function setPhoto(file) {
    if (!file) return;
    if (!file.type || !file.type.startsWith("image/")) {
      setStatus("i2i", "error", "That file is not an image.");
      return;
    }

    if (state.i2i.previewUrl) URL.revokeObjectURL(state.i2i.previewUrl);
    state.i2i.file = file;
    state.i2i.previewUrl = URL.createObjectURL(file);

    $("previewImg").src = state.i2i.previewUrl;
    $("previewImg").hidden = false;
    $("uploadText").textContent = describeFile(file);
    $("uploadSub").hidden = true;
    $("uploadBox").classList.add("has-photo");
    $("clearPhoto").hidden = false;
  }

  function clearPhoto() {
    if (state.i2i.previewUrl) URL.revokeObjectURL(state.i2i.previewUrl);
    state.i2i.file = null;
    state.i2i.previewUrl = null;

    $("previewImg").hidden = true;
    $("previewImg").removeAttribute("src");
    $("fileInput").value = "";
    $("uploadText").textContent = "Click to choose a photo";
    $("uploadSub").hidden = false;
    $("uploadBox").classList.remove("has-photo");
    $("clearPhoto").hidden = true;
  }

  function useAsInput(blob) {
    const file = new File([blob], "pollinations-result.png", { type: blob.type || "image/png" });
    setPhoto(file);
    selectTab("i2i");
    $("prompt-i2i").focus();
  }

  function wireUpload() {
    const box = $("uploadBox");
    const input = $("fileInput");

    const open = () => input.click();
    box.addEventListener("click", open);
    box.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });

    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (file) setPhoto(file);
    });

    // Drag and drop.
    box.addEventListener("dragover", (event) => {
      event.preventDefault();
      box.classList.add("dragover");
    });
    box.addEventListener("dragleave", (event) => {
      if (!box.contains(event.relatedTarget)) box.classList.remove("dragover");
    });
    box.addEventListener("drop", (event) => {
      event.preventDefault();
      box.classList.remove("dragover");
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file) setPhoto(file);
    });

    // Paste an image while the Image to image tab is open.
    document.addEventListener("paste", (event) => {
      if (state.tab !== "i2i") return;
      const items = event.clipboardData && event.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            setPhoto(file);
          }
          return;
        }
      }
    });

    $("clearPhoto").addEventListener("click", clearPhoto);
  }

  /* ---------------------------------------------------------- disclaimer */

  function wireDialog() {
    const dialog = $("disclaimer");
    for (const trigger of document.querySelectorAll("[data-open='disclaimer']")) {
      trigger.addEventListener("click", (event) => {
        event.preventDefault();
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      });
    }

    $("closeDisclaimer").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  /* ---------------------------------------------------------------- boot */

  function showModelsError(message) {
    $("resultCount").textContent = message;
    for (const id of [
      "cards-t2i-official",
      "cards-t2i-community",
      "cards-i2i-official",
      "cards-i2i-community",
    ]) {
      const container = $(id);
      container.textContent = "";
      const note = document.createElement("p");
      note.className = "empty";
      note.textContent = message;
      container.appendChild(note);
    }
    for (const id of ["model-t2i", "model-i2i"]) {
      const select = $(id);
      select.textContent = "";
      const option = document.createElement("option");
      option.textContent = "Models unavailable";
      select.appendChild(option);
    }
  }

  async function init() {
    loadPrefs();
    fillControls();

    wireAuth();
    wireTabs();
    wireRates();
    wireGenerate();
    wireUpload();
    wireDialog();

    $("statusFilter").value = state.rates.status;
    $("sortBy").value = state.rates.sort;

    const hash = location.hash.replace("#", "");
    selectTab(TABS.includes(hash) ? hash : "t2i");

    try {
      state.models = await fetchModels();
      setupModels();
      renderRates();
    } catch (error) {
      showModelsError(error.message || "Could not load models.");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
