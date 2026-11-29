/* Pollinations data layer: catalogue fetch, normalisation, pricing.
   No DOM access here — app.js does the rendering. */

(function (global) {
  "use strict";

  const API = "https://gen.pollinations.ai";
  const MODEL_LIST = API + "/image/models";

  // Prices are shown in dollars. The API's currency is "pollen", which is 1:1 with USD.
  const PRICE_UNIT = "$";

  // Order matters: this is the row order in the UI.
  const TOKEN_ROWS = [
    ["promptTextTokens", "Text in"],
    ["promptCachedTokens", "Cached in"],
    ["promptCacheWriteTokens", "Cache write"],
    ["promptImageTokens", "Image in"],
    ["completionImageTokens", "Image out"],
  ];

  function toNumber(value) {
    const n = typeof value === "number" ? value : parseFloat(value);
    return Number.isFinite(n) ? n : null;
  }

  function formatNumber(n) {
    if (n === null || !Number.isFinite(n)) return "—";
    const abs = Math.abs(n);
    let s;
    if (abs >= 1) s = n.toFixed(2);
    else if (abs >= 0.0001) s = n.toPrecision(4);
    else s = n.toFixed(10);
    if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
    return s;
  }

  function money(n) {
    return PRICE_UNIT + formatNumber(n);
  }

  function perMillion(rate) {
    return money(rate * 1e6) + " /M tokens";
  }

  /* pricing_units tells us a price is per unit, not per token.
     `quantity` is how many tokens make one unit, so the per-unit price is
     value × quantity. When quantity is absent the value is already per unit.
     Docs: 0.00000002 with { unit:"megapixel", quantity:1000000 } is $0.02 per megapixel. */
  function unitInfo(units, key) {
    const u = units && units[key];
    if (!u) return null;
    const q = toNumber(u.quantity);
    const multiplier = q && q > 0 ? q : 1;
    const short = u.unit === "megapixel" ? "MP" : String(u.unit || "unit");
    return { multiplier, short };
  }

  function unitPrice(value, info) {
    return money(value * info.multiplier) + " /" + info.short;
  }

  /* One-line summary of a pricing object, used for variants. */
  function compactPrice(pricing, units, flatRate) {
    pricing = pricing || {};
    const out = toNumber(pricing.completionImageTokens);

    if (out !== null) {
      const info = unitInfo(units, "completionImageTokens");
      if (info) return unitPrice(out, info);
      if (flatRate) return money(out);
      return perMillion(out);
    }

    for (const [key] of TOKEN_ROWS) {
      const v = toNumber(pricing[key]);
      if (v === null) continue;
      const info = unitInfo(units, key);
      return info ? unitPrice(v, info) : perMillion(v);
    }

    return "—";
  }

  /* Rows for the price block under a model selector or inside a card.
     op: "generate" | "edit" — edit prefers the variant named "edit". */
  function priceRows(model, op) {
    const rows = [];
    const pricing = model.pricing || {};
    const units = model.pricingUnits || null;
    const flat = model.flatRate === true;

    for (const [key, label] of TOKEN_ROWS) {
      const value = toNumber(pricing[key]);
      if (value === null) continue;

      const info = unitInfo(units, key);

      if (info) {
        rows.push({ label, value: unitPrice(value, info) });
      } else if (key === "completionImageTokens" && flat) {
        rows.push({ label: "Per image", value: money(value) });
      } else {
        rows.push({ label, value: perMillion(value) });
      }
    }

    for (const adj of model.adjustments || []) {
      const price = toNumber(adj.price);
      if (price === null) continue;
      const suffix = adj.unit ? " /" + adj.unit : "";
      rows.push({
        label: adj.label || adj.name || "Fee",
        value: "+ " + money(price) + suffix,
      });
    }

    for (const variant of model.variants || []) {
      const isEdit = variant.name === "edit";
      if (op === "edit" ? !isEdit : isEdit) continue;
      rows.push({
        label: variant.label || variant.name || "Variant",
        value: compactPrice(variant.pricing, units, flat),
      });
    }

    return rows;
  }

  /* Numeric value used only for sorting. Never displayed.
     Token models are scaled by an assumed 1500 output tokens per image so they
     rank on the same scale as per-image prices. */
  function sortPrice(model) {
    const out = toNumber((model.pricing || {}).completionImageTokens);
    if (out === null) return Number.POSITIVE_INFINITY;

    const info = unitInfo(model.pricingUnits, "completionImageTokens");
    if (info) return out * info.multiplier;

    if (model.flatRate === true) return out;

    return out * 1500;
  }

  function normalise(raw) {
    return raw
      .filter((m) => m && m.category === "image")
      .map((m) => {
        const endpoints = m.supported_endpoints || [];
        return {
          id: m.name,
          title: m.title || m.name,
          publisher: m.publisher || "",
          description: m.description || "",
          community: m.community === true,
          paidOnly: m.paid_only === true,
          canGenerate: endpoints.includes("/v1/images/generations"),
          canEdit: endpoints.includes("/v1/images/edits"),
          health: m.health || null,
          rpm: typeof m.per_user_rpm === "number" ? m.per_user_rpm : null,
          addedDate: m.added_date || 0,
          flatRate: m.flat_rate === true,
          pricing: m.pricing || {},
          pricingUnits: m.pricing_units || null,
          variants: Array.isArray(m.pricing_variants) ? m.pricing_variants : [],
          adjustments: Array.isArray(m.pricing_adjustments) ? m.pricing_adjustments : [],
          aliases: Array.isArray(m.aliases) ? m.aliases : [],
        };
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  async function fetchModels() {
    // Deliberately unauthenticated: an authenticated list would include the
    // user's private models, which must not appear in a shared catalogue.
    const res = await fetch(MODEL_LIST, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("Could not load the model list (HTTP " + res.status + ").");
    const raw = await res.json();
    if (!Array.isArray(raw)) throw new Error("The model list came back in an unexpected format.");
    return normalise(raw);
  }

  global.Pollinations = {
    PRICE_UNIT,
    fetchModels,
    priceRows,
    sortPrice,
    money,
    compactPrice,
  };
})(window);
